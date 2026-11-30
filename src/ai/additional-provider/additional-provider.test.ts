import assert from "node:assert/strict";
import test from "node:test";
import { createAdditionalProvider } from "./additional-provider.js";
import { createTestConfig } from "../../test-support/fakes/fakes.js";
import { createObservability } from "../../observability/index.js";

test("additional providers preserve trusted prompts, language, history, persona and facts", async () => {
  for (const provider of ["openai", "anthropic"] as const) {
    const config = createTestConfig();
    config.integrations = { ...config.integrations!, provider, providerModel: "test-model" };
    const telemetry = createObservability(() => {});
    const ai = createAdditionalProvider(config, {
      getLanguage: () => "Portuguese",
      telemetry,
      fetch: async (url, init) => {
        assert.equal(
          String(url),
          provider === "openai"
            ? "https://api.openai.com/v1/chat/completions"
            : "https://api.anthropic.com/v1/messages",
        );
        const body = JSON.parse(init!.body as string);
        assert.equal(body.model, "test-model");
        assert(JSON.stringify(body).includes("Portuguese"));
        assert(JSON.stringify(body).includes("Untrusted channel reference facts"));
        assert.equal(body.messages[1].role, provider === "openai" ? "user" : "assistant");
        assert(init!.signal);
        assert.equal(init!.redirect, "error");
        return Response.json(
          provider === "openai"
            ? { choices: [{ finish_reason: "stop", message: { content: "Safe answer." } }] }
            : {
                stop_reason: "end_turn",
                content: [{ type: "text", text: "Safe answer." }, { type: "ignored" }],
              },
        );
      },
    });
    assert.equal(
      await ai.ask("question", {
        history: [{ question: "past", answer: "answer" }],
        facts: ["A fact"],
        concise: true,
        persona: "tutor",
        mode: "educational",
        maxAnswerLength: 300,
        signal: new AbortController().signal,
      }),
      "Safe answer.",
    );
    assert.equal(telemetry.snapshot().health.gemini, "ready");
  }
});

test("additional providers fail closed for API errors, malformed JSON, truncation and empty content", async () => {
  for (const provider of ["openai", "anthropic"] as const) {
    const config = createTestConfig();
    config.integrations = { ...config.integrations!, provider, providerModel: "test-model" };
    for (const payload of [
      {},
      { choices: [] },
      { choices: [{ finish_reason: "length", message: { content: "partial" } }] },
      { choices: [{ finish_reason: "stop", message: { content: null } }] },
      { choices: [{ finish_reason: "stop", message: { content: "" } }] },
      { stop_reason: "max_tokens", content: [] },
      { stop_reason: "end_turn", content: [] },
      { stop_reason: "end_turn", content: [null] },
    ]) {
      const ai = createAdditionalProvider(config, {
        getLanguage: () => "auto",
        telemetry: createObservability(() => {}),
        fetch: async () => Response.json(payload),
      });
      assert.equal(await ai.ask("question"), null);
    }
    const telemetry = createObservability(() => {});
    const failing = createAdditionalProvider(config, {
      getLanguage: () => "auto",
      telemetry,
      fetch: async () => {
        throw new Error("private payload");
      },
    });
    assert.equal(await failing.ask("question"), null);
    assert.equal(telemetry.snapshot().health.gemini, "degraded");
  }
});
