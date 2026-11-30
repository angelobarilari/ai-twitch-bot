import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../../app/app.js";
import { createObservability } from "../../observability/index.js";
import {
  createFakeTwitch,
  createMemoryStore,
  createTestConfig,
} from "../../test-support/fakes/fakes.js";
import type { AiGeneration, AiProvider, AskOptions } from "../../ai/types.js";

const request = (name: string, args: unknown = {}): AiGeneration => ({
  answer: null,
  calls: [{ name, args }],
  content: { role: "model", parts: [{ functionCall: { name, args } }] },
});

test("queued AI questions can read real local snapshots without seeing secrets or command execution", async () => {
  let time = Date.UTC(2026, 10, 30, 12);
  const transport = createFakeTwitch();
  const seen: AskOptions[] = [];
  const provider: AiProvider = {
    ask: async () => "unused",
    generate: async (question, options) => {
      seen.push(options!);
      if (options?.toolChoice === "auto")
        return request(
          question === "time"
            ? "current_time"
            : question === "commands"
              ? "bot_commands"
              : "bot_status",
        );
      const result = options!.toolExchanges![0]!.responses[0]!.result;
      assert.equal(result.ok, true);
      if (!result.ok) return null;
      assert.ok(!JSON.stringify(result.data).includes("test-api-key"));
      assert.ok(!JSON.stringify(result.data).includes("oauth:"));
      if (question === "time") assert.equal(result.data.utc, "2026-11-30T12:00:00.000Z");
      if (question === "commands") assert.ok((result.data.commands as string[]).includes("memory"));
      if (question === "status") {
        assert.equal(result.data.aiEnabled, true);
        assert.equal(result.data.queueActive, true);
        assert.equal(result.data.twitch, "ready");
      }
      return { answer: "A verified local result.", calls: [] };
    },
  };
  const app = createApp({
    config: createTestConfig(),
    client: transport.client,
    aiState: createMemoryStore(true),
    language: createMemoryStore("auto"),
    provider,
    now: () => time,
    telemetry: createObservability(() => {}),
  });
  await app.start();
  for (const question of ["time", "commands", "status"]) {
    await app.handleMessage("test_channel", { username: "viewer" }, `!question ${question}`, false);
    time += 10;
  }
  assert.equal(seen.length, 6);
  assert.equal(transport.replies.length, 3);
  await app.shutdown();
});

test("global disable retains text-only behavior and disabled weather cannot cause network requests", async () => {
  let generated = 0;
  let fetched = 0;
  const transport = createFakeTwitch();
  const telemetry = createObservability(() => {});
  const disabled = createApp({
    config: { ...createTestConfig(), toolsEnabled: false, weatherEnabled: true },
    client: transport.client,
    aiState: createMemoryStore(true),
    language: createMemoryStore("auto"),
    provider: {
      ask: async () => "Tools disabled.",
      generate: async () => {
        generated += 1;
        return null;
      },
    },
    weatherFetch: async () => {
      fetched += 1;
      throw new Error("Unexpected network");
    },
    telemetry,
  });
  await disabled.handleMessage("test_channel", { username: "viewer" }, "!question hello", false);
  assert.equal(generated, 0);
  assert.equal(fetched, 0);
  await disabled.shutdown();
  const weatherOff = createApp({
    config: createTestConfig(),
    client: createFakeTwitch().client,
    aiState: createMemoryStore(true),
    language: createMemoryStore("auto"),
    provider: {
      ask: async () => "unused",
      generate: async () => request("current_weather", { city: "london" }),
    },
    weatherFetch: async () => {
      fetched += 1;
      throw new Error("Unexpected network");
    },
    telemetry,
  });
  await weatherOff.handleMessage(
    "test_channel",
    { username: "viewer" },
    "!question weather",
    false,
  );
  assert.equal(fetched, 0);
  assert.equal(telemetry.snapshot().counters["tools.unknown.rejected"], 1);
  await weatherOff.shutdown();
});

test("approved weather requires opt-in, stays inside queue admission, and final output is filtered", async () => {
  const transport = createFakeTwitch();
  let fetched = 0;
  let time = Date.UTC(2026, 10, 30, 12);
  let unsafe = false;
  const seen: AskOptions[] = [];
  const app = createApp({
    config: { ...createTestConfig(), weatherEnabled: true },
    client: transport.client,
    aiState: createMemoryStore(true),
    language: createMemoryStore("auto"),
    now: () => time,
    telemetry: createObservability(() => {}),
    weatherFetch: async () => {
      fetched += 1;
      return Response.json({
        current: {
          time: "2026-11-30T12:00",
          temperature_2m: 12,
          relative_humidity_2m: 60,
          weather_code: 1,
        },
      });
    },
    provider: {
      ask: async () => "unused",
      generate: async (_question, options) => {
        seen.push(options!);
        return options!.toolChoice === "auto"
          ? request("current_weather", { city: "london" })
          : {
              answer: unsafe ? "test-api-key" : "Open-Meteo reports twelve degrees in London.",
              calls: [],
            };
      },
    },
  });
  await app.handleMessage("test_channel", { username: "viewer" }, "!question weather", false);
  assert.equal(fetched, 1);
  await app.handleMessage("test_channel", { username: "other" }, "!question weather", false);
  assert.equal(fetched, 1);
  time += 10;
  unsafe = true;
  await app.handleMessage("test_channel", { username: "viewer" }, "!question weather", false);
  assert.ok(!transport.replies.join("").includes("test-api-key"));
  assert.match(transport.replies.at(-1)!, /safe answer/);
  time += 10;
  unsafe = false;
  await app.handleMessage("test_channel", { username: "viewer" }, "!question weather", false);
  assert.equal(seen.at(-1)!.history!.length, 1);
  await app.shutdown();
});

test("question timeout cancels a tool request, prevents follow-up, and leaves the queue reusable", async () => {
  const transport = createFakeTwitch();
  let time = Date.UTC(2026, 10, 30, 12);
  let aborted = false;
  let generated = 0;
  const app = createApp({
    config: { ...createTestConfig(), weatherEnabled: true, questionTimeoutMs: 20 },
    client: transport.client,
    aiState: createMemoryStore(true),
    language: createMemoryStore("auto"),
    now: () => time,
    telemetry: createObservability(() => {}),
    weatherFetch: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init!.signal!.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new Error("Cancelled private request"));
          },
          { once: true },
        );
      }),
    provider: {
      ask: async () => "unused",
      generate: async (question) => {
        generated += 1;
        return question === "weather"
          ? request("current_weather", { city: "london" })
          : { answer: "The queue still works.", calls: [] };
      },
    },
  });
  await app.handleMessage("test_channel", { username: "viewer" }, "!question weather", false);
  await app.queue.waitForIdle();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(aborted, true);
  assert.equal(generated, 1);
  assert.match(transport.replies.at(-1)!, /timed out/);
  time += 10;
  await app.handleMessage("test_channel", { username: "viewer" }, "!question hello", false);
  assert.equal(transport.replies.at(-1), "The queue still works.");
  await app.shutdown();
});
