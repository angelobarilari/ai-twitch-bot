import type { AiProvider } from "../types.js";
import type { AppConfig } from "../../config/validate/validate.js";
import type { Observability } from "../../observability/index.js";
import { buildGeminiBody } from "../gemini/prompt.js";
import { readIntegrationJson, record } from "../../integrations/http/http.js";

/**
 * Adapts OpenAI and Anthropic text generation to the common safety and queue pipeline.
 * @param config Selected provider, model, credential, timeout, and response limits.
 * @param options Explicit language store, telemetry, and optional HTTP fake.
 * @returns Text provider; native tools remain available through Gemini only.
 */
export const createAdditionalProvider = (
  config: AppConfig,
  options: { getLanguage: () => string; telemetry: Observability; fetch?: typeof fetch },
): AiProvider => ({
  ask: async (question, settings = {}) => {
    const anthropic = config.integrations?.provider === "anthropic";
    const signal = settings.signal
      ? AbortSignal.any([settings.signal, AbortSignal.timeout(config.geminiTimeoutMs)])
      : AbortSignal.timeout(config.geminiTimeoutMs);
    const prompt = buildGeminiBody(
      question,
      options.getLanguage(),
      settings.maxAnswerLength ?? config.maxAnswerLength,
      settings.concise,
      settings.history,
      settings,
    );
    const messages = prompt.contents.map((item) => ({
      role: item.role === "model" ? "assistant" : "user",
      content: item.parts.map((part) => ("text" in part ? part.text : "")).join("\n"),
    }));
    const system = prompt.systemInstruction.parts[0]!.text;
    options.telemetry.setHealth("gemini", "degraded");
    const started = performance.now();
    let status: number | undefined;
    let success = false;
    try {
      const response = await (options.fetch ?? fetch)(
        anthropic
          ? "https://api.anthropic.com/v1/messages"
          : "https://api.openai.com/v1/chat/completions",
        {
          method: "POST",
          redirect: "error",
          signal,
          headers: anthropic
            ? {
                "content-type": "application/json",
                "x-api-key": config.apiKey,
                "anthropic-version": "2026-10-21",
              }
            : { "content-type": "application/json", Authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({
            model: config.integrations!.providerModel,
            ...(anthropic
              ? { system, messages, max_tokens: 1024 }
              : {
                  messages: [{ role: "system", content: system }, ...messages],
                  max_completion_tokens: 1024,
                }),
          }),
        },
      );
      status = response.status;
      const payload = record(await readIntegrationJson(response, signal));
      let answer: unknown;
      if (anthropic) {
        if (payload.stop_reason !== "end_turn" || !Array.isArray(payload.content)) return null;
        answer = payload.content
          .map((part) => {
            const block = record(part);
            return block.type === "text" && typeof block.text === "string" ? block.text : "";
          })
          .join("");
      } else {
        if (!Array.isArray(payload.choices) || payload.choices.length !== 1) return null;
        const choice = record(payload.choices[0]);
        if (choice.finish_reason !== "stop") return null;
        answer = record(choice.message).content;
      }
      if (typeof answer !== "string" || !answer.trim()) return null;
      options.telemetry.setHealth("gemini", "ready");
      success = true;
      return answer;
    } catch {
      options.telemetry.setHealth("gemini", "degraded");
      return null;
    } finally {
      options.telemetry.log(success ? "info" : "warn", "integration.http", {
        reason: "ai_provider",
        outcome: success ? "success" : "error",
        status,
        durationMs: performance.now() - started,
      });
    }
  },
});
