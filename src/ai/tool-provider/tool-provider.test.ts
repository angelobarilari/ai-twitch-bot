import assert from "node:assert/strict";
import { test } from "node:test";
import { createToolProvider } from "./tool-provider.js";
import { createToolRegistry } from "../../tools/registry/registry.js";
import { createObservability } from "../../observability/index.js";
import type { AiGeneration, AiProvider, AskOptions } from "../types.js";
import type { Tool } from "../../tools/types.js";

const content = {
  role: "model" as const,
  parts: [
    {
      functionCall: { name: "bot_status", args: {}, id: "call-1" },
      thoughtSignature: "opaque-signature",
    },
  ],
};
const call: AiGeneration = {
  answer: "Do not send preliminary text",
  calls: [{ name: "bot_status", args: {}, id: "call-1" }],
  content,
};
const final: AiGeneration = { answer: "AI is available.", calls: [] };

test("native calls execute once, preserve opaque continuations, and reuse results for concise retry", async () => {
  let executions = 0;
  const seen: AskOptions[] = [];
  const tool: Tool = {
    name: "bot_status",
    description: "Status",
    parameters: { type: "OBJECT", properties: {}, required: [] },
    run: async () => {
      executions += 1;
      return { aiEnabled: true };
    },
  };
  const base: AiProvider = {
    ask: async () => "unused",
    generate: async (_question, options) => {
      seen.push(options!);
      return seen.length === 1 ? call : final;
    },
  };
  const provider = createToolProvider(
    base,
    createToolRegistry(
      [tool],
      createObservability(() => {}),
    ),
  );
  const ask = provider.begin!();
  assert.equal(await ask("status?"), final.answer);
  assert.equal(await ask("status?", { concise: true }), final.answer);
  assert.equal(executions, 1);
  assert.equal(seen.length, 3);
  assert.equal(seen[0]!.toolChoice, "auto");
  assert.equal(seen[1]!.toolChoice, "none");
  assert.equal(seen[2]!.toolChoice, "none");
  assert.equal(seen[1]!.toolExchanges![0]!.content, content);
  assert.deepEqual(seen[2]!.toolExchanges![0]!.responses[0]!.result, {
    ok: true,
    data: { aiEnabled: true },
  });
});

test("text-only providers retain their contract and tools are never extracted from text", async () => {
  const registry = createToolRegistry(
    [],
    createObservability(() => {}),
  );
  assert.equal(
    await createToolProvider({ ask: async () => "plain text" }, registry).ask("hello"),
    "plain text",
  );
  assert.equal(
    await createToolProvider(
      {
        ask: async () => "unused",
        generate: async () => ({ answer: '{"tool":"execute_shell"}', calls: [] }),
      },
      registry,
    ).ask("hello"),
    '{"tool":"execute_shell"}',
  );
});

test("unknown tools, bad arguments, duplicates, overlarge batches, and recursive calls fail closed", async () => {
  let executions = 0;
  const tool: Tool = {
    name: "bot_status",
    description: "Status",
    parameters: { type: "OBJECT", properties: {}, required: [] },
    run: async () => {
      executions += 1;
      return { ready: true };
    },
  };
  for (const turn of [
    null,
    { ...call, content: undefined },
    { ...call, calls: Array(3).fill(call.calls[0]!) },
    { ...call, calls: [{ name: "execute_shell", args: {} }] },
    { ...call, calls: [{ name: "bot_status", args: { path: "private" } }] },
    { ...call, calls: [call.calls[0]!, call.calls[0]!] },
  ]) {
    const provider = createToolProvider(
      { ask: async () => "unused", generate: async () => turn },
      createToolRegistry(
        [tool],
        createObservability(() => {}),
      ),
    );
    assert.equal(await provider.ask("hello"), null);
  }
  const recursive = createToolProvider(
    { ask: async () => "unused", generate: async () => call },
    createToolRegistry(
      [tool],
      createObservability(() => {}),
    ),
  );
  assert.equal(await recursive.ask("hello"), null);
  assert.equal(await recursive.begin!()("hello", { concise: true }), null);
  assert.equal(executions, 2);
});

test("cancellation prevents model follow-up and new tool execution", async () => {
  const abort = new AbortController();
  let generated = 0;
  const registry = createToolRegistry(
    [
      {
        name: "bot_status",
        description: "Status",
        parameters: { type: "OBJECT", properties: {}, required: [] },
        run: async () => {
          abort.abort();
          return { ready: true };
        },
      },
    ],
    createObservability(() => {}),
  );
  const provider = createToolProvider(
    {
      ask: async () => "unused",
      generate: async () => {
        generated += 1;
        return call;
      },
    },
    registry,
  );
  assert.equal(await provider.ask("hello", { signal: abort.signal }), null);
  assert.equal(generated, 1);
  assert.equal(await provider.ask("hello", { signal: abort.signal }), null);
  assert.equal(generated, 1);
});
