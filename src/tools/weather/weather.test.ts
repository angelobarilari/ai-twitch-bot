import assert from "node:assert/strict";
import { test } from "node:test";
import { createWeatherTool, parseWeather, readWeatherJson } from "./weather.js";
import { createToolRegistry } from "../registry/registry.js";
import { createObservability } from "../../observability/index.js";
import { loadConfig } from "../../config/validate/validate.js";

const now = Date.UTC(2026, 10, 30, 12);
const payload = {
  current: {
    time: "2026-11-30T12:00",
    temperature_2m: 22,
    relative_humidity_2m: 60,
    weather_code: 1,
  },
};

test("weather sends only approved city coordinates to a fixed HTTPS endpoint without credentials or redirects", async () => {
  const lines: string[] = [];
  const telemetry = createObservability((_level, line) => lines.push(line));
  let calls = 0;
  const tool = createWeatherTool({
    now: () => now,
    telemetry,
    fetch: async (input, init) => {
      calls += 1;
      const url = new URL(String(input));
      assert.equal(url.origin, "https://api.open-meteo.com");
      assert.equal(url.pathname, "/v1/forecast");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.credentials, "omit");
      assert.equal(init?.method, "GET");
      assert.deepEqual(init?.headers, { accept: "application/json" });
      assert.equal(url.searchParams.get("timezone"), "UTC");
      return Response.json(payload);
    },
  });
  const registry = createToolRegistry([tool], telemetry);
  for (const city of ["sao_paulo", "lisbon", "london"]) {
    const result = await registry.begin().execute("current_weather", { city });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.data.city, city);
      assert.equal(result.data.source, "Open-Meteo");
      assert.equal(result.data.temperatureC, 22);
    }
  }
  assert.deepEqual(
    await registry.begin().execute("current_weather", { city: "http://localhost" }),
    { ok: false, error: "invalid_arguments" },
  );
  assert.deepEqual(
    await registry.begin().execute("current_weather", { city: "london", url: "http://127.0.0.1" }),
    { ok: false, error: "invalid_arguments" },
  );
  assert.equal(calls, 3);
  assert.ok(!lines.join("").includes("api.open-meteo.com"));
  assert.ok(lines.some((line) => JSON.parse(line).status === 200));
});

test("public weather failures are sanitized and never retried automatically", async () => {
  for (const status of [302, 401, 429, 503]) {
    let calls = 0;
    const telemetry = createObservability(() => {});
    const tool = createWeatherTool({
      telemetry,
      fetch: async () => {
        calls += 1;
        return new Response("private body", { status });
      },
    });
    assert.deepEqual(
      await createToolRegistry([tool], telemetry)
        .begin()
        .execute("current_weather", { city: "london" }),
      { ok: false, error: "execution_failed" },
    );
    assert.equal(calls, 1);
  }
  const telemetry = createObservability(() => {});
  const failing = createWeatherTool({
    telemetry,
    fetch: async () => {
      throw new Error("private URL");
    },
  });
  assert.equal(
    (
      await createToolRegistry([failing], telemetry)
        .begin()
        .execute("current_weather", { city: "london" })
    ).ok,
    false,
  );
});

test("weather rejects malformed types, impossible values, invalid times, and stale data", () => {
  for (const value of [
    null,
    [],
    {},
    { current: null },
    { current: [] },
    { current: { ...payload.current, temperature_2m: NaN } },
    { current: { ...payload.current, temperature_2m: 71 } },
    { current: { ...payload.current, temperature_2m: -101 } },
    { current: { ...payload.current, relative_humidity_2m: -1 } },
    { current: { ...payload.current, relative_humidity_2m: 101 } },
    { current: { ...payload.current, weather_code: 100 } },
    { current: { ...payload.current, weather_code: 1.5 } },
    { current: { ...payload.current, time: "private text" } },
    { current: { ...payload.current, time: "2026-99-99T12:00" } },
  ])
    assert.throws(() => parseWeather(value, "london", now));
  assert.throws(() => parseWeather(payload, "london", now + 3_600_001));
  assert.throws(() => parseWeather(payload, "london", now - 900_001));
  assert.equal(parseWeather(payload, "london", now).humidityPercent, 60);
});

test("response decoding enforces byte limits, media type, JSON, and cancellation", async () => {
  const signal = new AbortController().signal;
  for (const response of [
    new Response("{}"),
    new Response(null, { headers: { "content-type": "application/json" } }),
    new Response("{}", {
      headers: { "content-type": "application/json", "content-length": "20000" },
    }),
    new Response("{}", {
      headers: { "content-type": "application/json", "content-length": "invalid" },
    }),
    new Response("x".repeat(16385), { headers: { "content-type": "application/json" } }),
    new Response("private-invalid-json", { headers: { "content-type": "application/json" } }),
  ])
    await assert.rejects(
      readWeatherJson(response, signal),
      (error: unknown) => error instanceof Error && !error.message.includes("private"),
    );
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(readWeatherJson(Response.json(payload), aborted.signal));
  const controller = new AbortController();
  let cancelled = false;
  const pending = readWeatherJson(
    new Response(
      new ReadableStream({
        cancel: () => {
          cancelled = true;
        },
      }),
      { headers: { "content-type": "application/json" } },
    ),
    controller.signal,
  );
  await Promise.resolve();
  controller.abort();
  await assert.rejects(pending);
  assert.equal(cancelled, true);
});

test("tool configuration accepts only explicit boolean switches", () => {
  assert.throws(() => loadConfig({ AI_TOOLS_ENABLED: "yes" }), /AI_TOOLS_ENABLED/);
  assert.throws(() => loadConfig({ AI_WEATHER_ENABLED: "1" }), /AI_WEATHER_ENABLED/);
  const config = loadConfig({
    TWITCH_BOT_USERNAME: "bot",
    TWITCH_OAUTH_TOKEN: "oauth:test",
    TWITCH_CHANNEL: "channel",
    GEMINI_API_KEY: "test",
    AI_TOOLS_ENABLED: "false",
    AI_WEATHER_ENABLED: "true",
  });
  assert.equal(config.toolsEnabled, false);
  assert.equal(config.weatherEnabled, true);
});
