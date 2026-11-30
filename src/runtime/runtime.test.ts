import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, channelStatePath } from "./runtime.js";
import { createApp } from "../app/app.js";
import {
  createFakeTwitch,
  createFakeProvider,
  createMemoryStore,
  createTestConfig,
} from "../test-support/fakes/fakes.js";
import { createObservability } from "../observability/index.js";
import { createFakeSockets } from "../test-support/socket/socket.js";

test("runtime isolates channel state and starts/stops optional shared integrations once", async () => {
  const config = createTestConfig();
  config.integrations = {
    ...config.integrations!,
    channels: ["test_channel", "second"],
    eventsEnabled: true,
    eventsubEnabled: true,
    helix: { clientId: "client", token: "token" },
    dashboardPort: 3210,
    dashboardToken: "token",
    dashboardActorId: "123",
    obs: { port: 4455, password: "password" },
  };
  const sockets = createFakeSockets();
  const transports = new Map<string, ReturnType<typeof createFakeTwitch>>();
  let dashboardStarts = 0,
    dashboardStops = 0;
  const runtime = createRuntime(config, {
    socket: sockets.factory,
    createChannel: (scoped) => {
      const transport = createFakeTwitch();
      transports.set(scoped.channel, transport);
      return createApp({
        config: scoped,
        client: transport.client,
        aiState: createMemoryStore(true),
        language: createMemoryStore("auto"),
        provider: createFakeProvider().provider,
        telemetry: createObservability(() => {}),
        channelApi: {
          userId: async () => (scoped.channel === "second" ? "2" : "1"),
          subscribe: async () => {},
          uptime: async () => null,
          clips: async () => [],
        },
      });
    },
    dashboard: (options) => {
      assert.equal(options.channels.size, 2);
      assert.equal(options.channels.get("second")!.snapshot().channel, "second");
      return {
        start: async () => {
          dashboardStarts++;
        },
        stop: async () => {
          dashboardStops++;
        },
        address: () => null,
      };
    },
  });
  assert.equal(runtime.start(), runtime.start());
  await runtime.start();
  assert.equal(dashboardStarts, 1);
  assert.equal(sockets.sockets.length, 1);
  sockets.message(0, {
    metadata: { message_type: "session_welcome" },
    payload: { session: { id: "s", keepalive_timeout_seconds: 10 } },
  });
  await new Promise((resolve) => setImmediate(resolve));
  sockets.message(0, {
    metadata: {
      message_type: "notification",
      message_id: "one",
      message_timestamp: new Date().toISOString(),
    },
    payload: {
      subscription: { type: "stream.online", condition: { broadcaster_user_id: "2" } },
      event: { broadcaster_user_id: "2" },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(transports.get("second")!.replies, ["The channel is now live!"]);
  assert.deepEqual(transports.get("test_channel")!.replies, []);
  const first = runtime.channels.get("test_channel")!,
    second = runtime.channels.get("second")!;
  first.memory.change("test_channel", "123", "on");
  first.memory.change("test_channel", "123", "add", "topic", "First channel fact", 10);
  assert.equal(second.memory.enabled(), false);
  const admin = { username: "moderator", "user-id": "123", mod: true, badges: { moderator: "1" } };
  await first.handleMessage("test_channel", admin, "!ai off", false);
  await first.handleMessage("test_channel", admin, "!language Portuguese", false);
  assert.equal(first.snapshot().aiEnabled, false);
  assert.equal(second.snapshot().aiEnabled, true);
  assert.equal(second.snapshot().language, "auto");
  await first.handleMessage("second", admin, "!ai off", false);
  assert.equal(second.snapshot().aiEnabled, true);
  assert.equal(runtime.shutdown(), runtime.shutdown());
  await runtime.shutdown();
  assert.equal(dashboardStops, 1);
  await assert.rejects(runtime.start(), /stopped/);
  assert(sockets.sockets.every((socket) => socket.closed));
});

test("optional dashboard startup failure does not stop chat; core failures clean up every channel", async () => {
  for (const failure of ["dashboard", "connect", "disconnect"]) {
    const config = createTestConfig();
    config.integrations = {
      ...config.integrations!,
      dashboardPort: 3210,
      dashboardToken: "token",
      dashboardActorId: "123",
    };
    const transport = createFakeTwitch();
    if (failure === "connect") transport.failConnect();
    if (failure === "disconnect") transport.failDisconnect();
    const runtime = createRuntime(config, {
      createChannel: (scoped) =>
        createApp({
          config: scoped,
          client: transport.client,
          aiState: createMemoryStore(true),
          language: createMemoryStore("auto"),
          telemetry: createObservability(() => {}),
        }),
      dashboard: () => ({
        start: async () => {
          throw new Error("in use");
        },
        stop: async () => {},
        address: () => null,
      }),
    });
    if (failure === "connect") {
      await assert.rejects(runtime.start(), /start/);
      await runtime.shutdown();
    } else {
      await runtime.start();
      assert.equal(runtime.integrationState.dashboard, "degraded");
      await transport.receive("test_channel", { username: "viewer" }, "!ping", false);
      assert.match(transport.replies[0]!, /Pong/);
      if (failure === "disconnect") await assert.rejects(runtime.shutdown(), /stop/);
      else await runtime.shutdown();
    }
    assert.equal(transport.counts().disconnects, 1);
  }
});

test("default composition preserves primary paths and persists additional channels separately without connecting", async () => {
  const directory = mkdtempSync(join(tmpdir(), "phase-seven-"));
  const config = createTestConfig();
  config.memoryFile = join(directory, "memory.json");
  config.integrations = { ...config.integrations!, channels: ["test_channel", "second"] };
  try {
    const runtime = createRuntime(config, {
      environment: {
        AI_STATE_FILE: join(directory, "ai.json"),
        AI_LANGUAGE_FILE: join(directory, "language.json"),
      },
    });
    for (const [channel, app] of runtime.channels) {
      app.memory.change(channel, "123", "on");
      const primary = channel === "test_channel";
      assert.equal(
        JSON.parse(readFileSync(channelStatePath(config.memoryFile, channel, primary), "utf8"))
          .channel,
        channel,
      );
    }
    assert.equal(channelStatePath("file", "second", false), "file.second.json");
    await assert.rejects(runtime.shutdown(), /stop/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
