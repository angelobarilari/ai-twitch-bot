import assert from "node:assert/strict";
import { test } from "node:test";
import { createToolRegistry, validateToolArguments } from "./registry.js";
import { createLocalTools } from "../local/local.js";
import { createObservability } from "../../observability/index.js";
import type { Tool, ToolData } from "../types.js";

const example: Tool = {
  name: "current_weather",
  description: "Test fixture",
  parameters: {
    type: "OBJECT",
    properties: { city: { type: "STRING", enum: ["london"] } },
    required: ["city"],
  },
  run: async () => ({ temperatureC: 12 }),
};

test("local tools return only approved time, commands, and status snapshots", async () => {
  const tools = createLocalTools({
    commands: () => ["question", "help"],
    status: () => ({ aiEnabled: true, queueWaiting: 2 }),
    now: () => Date.UTC(2026, 10, 30, 12),
  });
  const registry = createToolRegistry(
    tools,
    createObservability(() => {}),
  );
  for (const timezone of [undefined, "America/Sao_Paulo", "Europe/Lisbon"]) {
    const result = await registry.begin().execute("current_time", timezone ? { timezone } : {});
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.data.utc, "2026-11-30T12:00:00.000Z");
      assert.equal(result.data.timezone, timezone ?? "UTC");
    }
  }
  assert.deepEqual(await registry.begin().execute("bot_commands", {}), {
    ok: true,
    data: { commands: ["help", "question"] },
  });
  assert.deepEqual(await registry.begin().execute("bot_status", {}), {
    ok: true,
    data: { aiEnabled: true, queueWaiting: 2 },
  });
  assert.equal((await tools[0]!.run({}, new AbortController().signal)).timezone, "UTC");
  const declarations = registry.definitions();
  declarations[0]!.parameters.properties.timezone!.enum = ["injected"];
  assert.deepEqual(await registry.begin().execute("current_time", { timezone: "injected" }), {
    ok: false,
    error: "invalid_arguments",
  });
});

test("argument validation rejects coercion, paths, extra keys, prototypes, and missing required fields", () => {
  for (const args of [
    null,
    [],
    1,
    "london",
    {},
    { city: 12 },
    { city: "other" },
    { city: "london", url: "file:///private" },
    Object.create({ city: "london" }),
    JSON.parse('{"__proto__":"bad","city":"london"}'),
  ])
    assert.equal(validateToolArguments(example, args), null);
  assert.deepEqual(validateToolArguments(example, { city: "london" }), { city: "london" });
  assert.deepEqual(
    validateToolArguments(example, Object.assign(Object.create(null), { city: "london" })),
    { city: "london" },
  );
});

test("sessions cap attempts and per-tool calls; rate limits are shared and expire", async () => {
  let time = 0;
  let calls = 0;
  const tool = {
    ...example,
    run: async () => {
      calls += 1;
      return { value: 1 };
    },
  };
  const registry = createToolRegistry(
    [tool],
    createObservability(() => {}),
    { now: () => time, windowMs: 10, maxCallsPerWindow: 1 },
  );
  const session = registry.begin();
  assert.equal((await session.execute("current_weather", { city: "london" })).ok, true);
  assert.deepEqual(await session.execute("current_weather", { city: "london" }), {
    ok: false,
    error: "budget_exceeded",
  });
  assert.deepEqual(await session.execute("execute_shell", {}), {
    ok: false,
    error: "budget_exceeded",
  });
  assert.deepEqual(await registry.begin().execute("execute_shell", {}), {
    ok: false,
    error: "not_allowed",
  });
  assert.deepEqual(await registry.begin().execute("current_weather", { city: "london" }), {
    ok: false,
    error: "rate_limited",
  });
  time = 10;
  assert.equal((await registry.begin().execute("current_weather", { city: "london" })).ok, true);
  assert.equal(calls, 2);
  for (const timeoutMs of [0, -1, NaN, 2 ** 32])
    assert.throws(() =>
      createToolRegistry(
        [],
        createObservability(() => {}),
        { timeoutMs },
      ),
    );
  assert.throws(() =>
    createToolRegistry(
      [tool, tool],
      createObservability(() => {}),
    ),
  );
  assert.throws(() =>
    createToolRegistry(
      [{ ...tool, name: "shell" } as unknown as Tool],
      createObservability(() => {}),
    ),
  );
});

test("deadlines and cancellation release callers even when a tool ignores abort", async () => {
  const telemetry = createObservability(() => {});
  let signal: AbortSignal | undefined;
  let calls = 0;
  const registry = createToolRegistry(
    [
      {
        ...example,
        run: async (_args, current) => {
          calls += 1;
          signal = current;
          return new Promise(() => {});
        },
      },
    ],
    telemetry,
    { timeoutMs: 5 },
  );
  assert.deepEqual(await registry.begin().execute("current_weather", { city: "london" }), {
    ok: false,
    error: "timeout",
  });
  assert.equal(signal?.aborted, true);
  const abort = new AbortController();
  const pending = registry.begin().execute("current_weather", { city: "london" }, abort.signal);
  await Promise.resolve();
  abort.abort();
  assert.deepEqual(await pending, { ok: false, error: "cancelled" });
  const before = calls;
  assert.deepEqual(
    await registry.begin().execute("current_weather", { city: "london" }, abort.signal),
    { ok: false, error: "cancelled" },
  );
  assert.equal(calls, before);
});

test("output validation and error events never expose credentials, tool arguments, or raw exceptions", async () => {
  const lines: string[] = [];
  const telemetry = createObservability((_level, line) => lines.push(line));
  for (const data of [
    { secret: "private-key" },
    { value: NaN },
    { nested: { private: "text" } },
    { value: "x".repeat(4097) },
    { value: "https://private.example" },
    ["array"],
    null,
  ]) {
    const registry = createToolRegistry(
      [{ ...example, run: async () => data as unknown as ToolData }],
      telemetry,
      { secrets: ["private-key"] },
    );
    assert.deepEqual(await registry.begin().execute("current_weather", { city: "london" }), {
      ok: false,
      error: "invalid_result",
    });
  }
  const broken = createToolRegistry(
    [
      {
        ...example,
        run: async () => {
          throw new Error("private-key");
        },
      },
    ],
    telemetry,
  );
  assert.deepEqual(await broken.begin().execute("current_weather", { city: "london" }), {
    ok: false,
    error: "execution_failed",
  });
  assert.ok(!lines.join("").includes("private-key"));
  assert.ok(!lines.join("").includes("london"));
  assert.ok(lines.every((line) => JSON.parse(line).event === "tool.completed"));
});
