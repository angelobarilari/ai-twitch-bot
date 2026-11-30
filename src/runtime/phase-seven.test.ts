import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../app/app.js";
import {
  createTestConfig,
  createFakeTwitch,
  createMemoryStore,
  createDeferred,
} from "../test-support/fakes/fakes.js";
import { createObservability } from "../observability/index.js";

test("an optional welcome stalled in transport does not block core commands", async () => {
  const config = createTestConfig();
  config.integrations = { ...config.integrations!, eventsEnabled: true };
  const twitch = createFakeTwitch();
  const welcome = createDeferred<void>();
  const app = createApp({
    config,
    client: {
      ...twitch.client,
      say: async (channel, text) => {
        if (text.startsWith("Welcome")) await welcome.promise;
        else await twitch.client.say(channel, text);
      },
    },
    language: createMemoryStore("auto"),
    aiState: createMemoryStore(true),
    telemetry: createObservability(() => {}),
  });
  try {
    await app.handleMessage("test_channel", { username: "viewer" }, "!ping", false);
    assert.match(twitch.replies[0]!, /Pong/);
  } finally {
    welcome.resolve();
    await app.shutdown();
  }
});

test("phase 7 integrations compose into chat with scoped events, safe outputs and no work after shutdown", async () => {
  const config = createTestConfig();
  config.integrations = {
    ...config.integrations!,
    provider: "openai",
    providerModel: "test",
    eventsEnabled: true,
    helix: { clientId: "client", token: "helixcredential" },
    dashboardToken: "dashboardcredential",
  };
  const twitch = createFakeTwitch();
  let answer = "A safe answer.";
  let requests = 0;
  let time = 100000;
  const app = createApp({
    config,
    client: twitch.client,
    language: createMemoryStore("dashboardcredential"),
    aiState: createMemoryStore(true),
    telemetry: createObservability(() => {}),
    now: () => time,
    integrationFetch: async (url) => {
      requests++;
      if (String(url).includes("/streams")) return Response.json({ data: [] });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: answer } }] });
    },
  });
  assert.equal(app.snapshot().language, "[redacted]");
  await app.start();
  await twitch.receive("other", { username: "viewer" }, "!uptime", false);
  assert.equal(twitch.replies.length, 0);
  await twitch.receive("test_channel", { username: "viewer" }, "!uptime", false);
  assert.deepEqual(twitch.replies, ["Welcome, viewer!", "The channel is offline."]);
  await twitch.receive("test_channel", { username: "viewer" }, "!question hello", false);
  assert.equal(twitch.replies.at(-1), "A safe answer.");
  time += 10;
  answer = "dashboardcredential";
  await twitch.receive("test_channel", { username: "viewer" }, "!question another", false);
  assert.match(twitch.replies.at(-1)!, /safe answer/);
  assert(!twitch.replies.includes(answer));
  const before = requests;
  time += 10;
  await twitch.receive("test_channel", { username: "viewer" }, "!question helixcredential", false);
  assert.equal(requests, before);
  twitch.channelEvent({ channel: "test_channel", type: "raid", username: "raider" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(twitch.replies.at(-1), "Thanks for the raid, raider!");
  await app.shutdown();
  const count = twitch.replies.length;
  twitch.channelEvent({ channel: "test_channel", type: "subscription", username: "someone" });
  await twitch.receive("test_channel", { username: "viewer" }, "!ping", false);
  assert.equal(twitch.replies.length, count);
});
