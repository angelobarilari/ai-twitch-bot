import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createEventSub } from "./eventsub.js";
import { IntegrationAuthError } from "../helix/helix.js";
import type { ChannelApi } from "../helix/helix.js";
import { createFakeSockets } from "../../test-support/socket/socket.js";
import type { ChannelEvent } from "../channel-events/channel-events.js";

test("EventSub subscribes all channels once, deduplicates notifications and transfers sessions", async () => {
  const fake = createFakeSockets();
  const events: ChannelEvent[] = [];
  const sessions: string[] = [];
  const api: ChannelApi = {
    userId: async () => "123",
    subscribe: async (id) => {
      sessions.push(id);
    },
    uptime: async () => null,
    clips: async () => [],
  };
  const health: boolean[] = [];
  const client = createEventSub({
    channels: new Map([["channel", api]]),
    onEvent: async (event) => {
      events.push(event);
    },
    state: (ready) => health.push(ready),
    socket: fake.factory,
    now: () => Date.parse("2026-01-01T00:00:00Z"),
  });
  client.start();
  client.start();
  assert.equal(fake.sockets.length, 1);
  fake.message(0, {
    metadata: { message_type: "session_welcome" },
    payload: { session: { id: "first", keepalive_timeout_seconds: 10 } },
  });
  await delay(0);
  assert.deepEqual(sessions, ["first"]);
  assert.equal(health.at(-1), true);
  fake.message(0, { metadata: { message_type: "session_keepalive" }, payload: {} });
  const notification = {
    metadata: {
      message_type: "notification",
      message_id: "event1",
      message_timestamp: "2026-01-01T00:00:00Z",
    },
    payload: {
      subscription: { type: "stream.online", condition: { broadcaster_user_id: "123" } },
      event: { broadcaster_user_id: "123" },
    },
  };
  fake.message(0, notification);
  fake.message(0, notification);
  fake.message(0, {
    ...notification,
    metadata: { ...notification.metadata, message_id: "unknown" },
    payload: { ...notification.payload, event: { broadcaster_user_id: "999" } },
  });
  fake.message(0, {
    ...notification,
    metadata: { ...notification.metadata, message_id: "ignored" },
    payload: { ...notification.payload, subscription: { type: "not.allowed" } },
  });
  await delay(0);
  assert.deepEqual(events, [{ channel: "channel", type: "stream.online" }]);
  fake.message(0, {
    metadata: { message_type: "session_reconnect" },
    payload: { session: { reconnect_url: "wss://eventsub.wss.twitch.tv?reconnect=abc" } },
  });
  assert.equal(fake.sockets.length, 2);
  assert.equal(fake.sockets[0]!.closed, false);
  fake.message(1, {
    metadata: { message_type: "session_welcome" },
    payload: { session: { id: "transfer", keepalive_timeout_seconds: 10 } },
  });
  await delay(0);
  assert.equal(fake.sockets[0]!.closed, true);
  assert.deepEqual(sessions, ["first"]);
  fake.message(0, notification);
  client.stop();
  client.stop();
  assert(fake.sockets.every((socket) => socket.closed));
});

test("EventSub bounds retries and isolates malformed data, revocation and hostile reconnect URLs", async () => {
  for (const mode of [
    "error",
    "close",
    "json",
    "session",
    "timestamp",
    "reconnect",
    "revocation",
    "subscribe",
  ] as const) {
    const fake = createFakeSockets();
    const states: boolean[] = [];
    const api: ChannelApi = {
      userId: async () => "123",
      subscribe: async () => {
        if (mode === "subscribe") throw new Error("secret");
      },
      uptime: async () => null,
      clips: async () => [],
    };
    const client = createEventSub({
      channels: new Map([["channel", api]]),
      socket: fake.factory,
      retryMs: 1,
      state: (ready) => states.push(ready),
      onEvent: async () => {},
    });
    client.start();
    if (mode === "error" || mode === "close") fake.sockets[0]!.events.emit(mode);
    else if (mode === "json") fake.sockets[0]!.events.emit("message", "{");
    else if (mode === "session")
      fake.message(0, { metadata: { message_type: "session_welcome" }, payload: { session: {} } });
    else {
      fake.message(0, {
        metadata: { message_type: "session_welcome" },
        payload: { session: { id: "id", keepalive_timeout_seconds: 10 } },
      });
      await delay(0);
      if (mode === "timestamp")
        fake.message(0, {
          metadata: {
            message_type: "notification",
            message_id: "id",
            message_timestamp: "2000-01-01",
          },
          payload: {},
        });
      if (mode === "reconnect")
        fake.message(0, {
          metadata: { message_type: "session_reconnect" },
          payload: { session: { reconnect_url: "wss://attacker.test/ws" } },
        });
      if (mode === "revocation")
        fake.message(0, { metadata: { message_type: "revocation" }, payload: {} });
    }
    await delay(5);
    assert(states.includes(false), mode);
    for (let attempt = 0; attempt < 6; attempt++) {
      fake.sockets.at(-1)!.events.emit("error");
      await delay(35);
    }
    assert(fake.sockets.length <= 6);
    client.stop();
  }
  const throwing = createEventSub({
    channels: new Map(),
    socket: () => {
      throw new Error("network");
    },
    retryMs: 1,
    state: () => {},
    onEvent: async () => {},
  });
  throwing.start();
  throwing.stop();
});

test("EventSub times out silent sessions and stops retries after authorization failure", async () => {
  const fake = createFakeSockets();
  const client = createEventSub({
    channels: new Map(),
    socket: fake.factory,
    welcomeTimeoutMs: 2,
    retryMs: 1,
    state: () => {},
    onEvent: async () => {},
  });
  client.start();
  for (let attempt = 0; attempt < 20 && fake.sockets.length < 2; attempt++) await delay(2);
  assert(fake.sockets.length >= 2);
  client.stop();
  const auth = createFakeSockets();
  const api: ChannelApi = {
    userId: async () => "1",
    uptime: async () => null,
    clips: async () => [],
    subscribe: async () => {
      throw new IntegrationAuthError("Denied");
    },
  };
  const denied = createEventSub({
    channels: new Map([["channel", api]]),
    socket: auth.factory,
    retryMs: 1,
    state: () => {},
    onEvent: async () => {},
  });
  denied.start();
  auth.message(0, {
    metadata: { message_type: "session_welcome" },
    payload: { session: { id: "s", keepalive_timeout_seconds: 10 } },
  });
  await delay(10);
  assert.equal(auth.sockets.length, 1);
  assert.equal(auth.sockets[0]!.closed, true);
  denied.stop();
});
