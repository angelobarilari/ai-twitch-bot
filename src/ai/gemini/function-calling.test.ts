import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGeminiTurn } from "./response.js";
import { buildGeminiBody } from "./prompt.js";
import { createGeminiProvider } from "./index.js";
import { createToolProvider } from "../tool-provider/tool-provider.js";
import { createToolRegistry } from "../../tools/registry/registry.js";
import { createLocalTools } from "../../tools/local/local.js";
import { createObservability } from "../../observability/index.js";
import { createTestConfig } from "../../test-support/fakes/fakes.js";

const response = (parts: unknown[]) => ({
  candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }],
});

test("parser separates native calls and reasoning from visible answer text", () => {
  const raw = response([
    { text: "hidden reasoning", thought: true, thoughtSignature: "opaque" },
    {
      functionCall: { name: "current_time", args: {}, id: "a" },
      thoughtSignature: "opaque-function",
    },
  ]);
  const parsed = parseGeminiTurn(raw);
  assert.equal(parsed.outcome, "success");
  assert.equal(parsed.answer, null);
  assert.deepEqual(parsed.calls, [{ name: "current_time", args: {}, id: "a" }]);
  assert.deepEqual(parsed.content!.parts, raw.candidates[0]!.content.parts);
  assert.equal(
    parseGeminiTurn(response([{ text: "hidden", thought: true }, { text: "Visible" }])).answer,
    "Visible",
  );
  assert.deepEqual(
    parseGeminiTurn(response([{ functionCall: { name: "bot_status" } }])).calls[0]!.args,
    {},
  );
});

test("malformed native parts, excessive calls, and opaque metadata are rejected without execution", () => {
  assert.equal(
    parseGeminiTurn({
      candidates: [
        { content: { role: "user", parts: [{ functionCall: { name: "bot_status" } }] } },
      ],
    }).outcome,
    "invalid_response",
  );
  assert.equal(
    parseGeminiTurn({
      candidates: [
        { finishReason: "SAFETY", content: { parts: [{ functionCall: { name: "bot_status" } }] } },
      ],
    }).outcome,
    "invalid_response",
  );
  for (const parts of [
    Array(17).fill({ text: "a" }),
    [{ text: "a".repeat(65537) }],
    [{ text: 1 }],
    [{ fileData: { fileUri: "file:///private" } }],
    [{ thought: "true" }],
    [{ thoughtSignature: 1 }],
    [{ thoughtSignature: "a".repeat(16385) }],
    [{ functionCall: null }],
    [{ functionCall: [] }],
    [{ thought: true, functionCall: { name: "bot_status" } }],
    [{ functionCall: { name: "INVALID NAME" } }],
    [{ functionCall: { name: "bot_status", extra: true } }],
    [{ functionCall: { name: "bot_status", id: 1 } }],
    [{ functionCall: { name: "bot_status", id: "x".repeat(129) } }],
    [{ functionCall: { name: "bot_status", args: null } }],
    [{ functionCall: { name: "bot_status", args: [] } }],
    [{ functionCall: { name: "bot_status", args: { payload: "x".repeat(4097) } } }],
    Array(3).fill({ functionCall: { name: "bot_status", args: {} } }),
  ]) {
    assert.equal(parseGeminiTurn(response(parts)).outcome, "invalid_response");
  }
});

test("HTTP function-calling loop returns tool results and IDs while preserving thought signatures exactly", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const telemetry = createObservability(() => {});
  const rawParts = [
    {
      functionCall: { name: "current_time", args: { timezone: "UTC" }, id: "call-1" },
      thoughtSignature: "opaque-signature",
    },
  ];
  const base = createGeminiProvider(createTestConfig(), {
    telemetry,
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json(
        bodies.length === 1 ? response(rawParts) : response([{ text: "The time is twelve UTC." }]),
      );
    },
  });
  const registry = createToolRegistry(
    createLocalTools({
      now: () => Date.UTC(2026, 10, 30, 12),
      commands: () => ["help"],
      status: () => ({ ready: true }),
    }),
    telemetry,
  );
  assert.equal(await createToolProvider(base, registry).ask("time?"), "The time is twelve UTC.");
  const initial = bodies[0]!;
  const declarations = (
    initial.tools as Array<{ functionDeclarations: Array<{ name: string; parameters?: unknown }> }>
  )[0]!.functionDeclarations;
  assert.equal(
    declarations.find((declaration) => declaration.name === "bot_status")!.parameters,
    undefined,
  );
  const followup = bodies[1]!;
  assert.equal(
    (initial.toolConfig as { functionCallingConfig: { mode: string } }).functionCallingConfig.mode,
    "AUTO",
  );
  assert.equal(
    (followup.toolConfig as { functionCallingConfig: { mode: string } }).functionCallingConfig.mode,
    "NONE",
  );
  const contents = followup.contents as Array<{
    role: string;
    parts: Array<Record<string, unknown>>;
  }>;
  assert.deepEqual(contents.at(-2)!.parts, rawParts);
  const functionResponse = contents.at(-1)!.parts[0]!.functionResponse as {
    name: string;
    id: string;
    response: { data: { utc: string } };
  };
  assert.equal(functionResponse.id, "call-1");
  assert.equal(functionResponse.name, "current_time");
  assert.equal(functionResponse.response.data.utc, "2026-11-30T12:00:00.000Z");
  const body = buildGeminiBody("hello", "auto", 100, true, [], {
    toolExchanges: [
      {
        content: { role: "model", parts: [{ functionCall: { name: "bot_status", args: {} } }] },
        responses: [
          { call: { name: "bot_status", args: {} }, result: { ok: true, data: { ready: true } } },
        ],
      },
    ],
  });
  assert.equal(body.contents.at(-1)!.parts[0]!.functionResponse!.id, undefined);
});
