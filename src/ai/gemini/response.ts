import type { ToolCall, ModelContent } from "../../tools/types.js";
export type GeminiResponseOutcome =
  "success" | "empty_response" | "invalid_response" | "max_tokens";

/**
 * Validates a provider payload without exposing raw data in errors or telemetry.
 * @param data Unknown JSON value returned by Gemini.
 * @returns Safe response text or a categorized validation failure.
 */
export const parseGeminiTurn = (
  data: unknown,
): {
  answer: string | null;
  outcome: GeminiResponseOutcome;
  calls: ToolCall[];
  content?: ModelContent;
} => {
  let outcome: GeminiResponseOutcome = "invalid_response";
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    outcome = "invalid_response";
    return { answer: null, outcome, calls: [] };
  }

  const candidates = (data as { candidates?: unknown }).candidates;
  if (candidates === undefined || (Array.isArray(candidates) && candidates.length === 0)) {
    outcome = "empty_response";
    return { answer: null, outcome, calls: [] };
  }
  if (!Array.isArray(candidates)) {
    outcome = "invalid_response";
    return { answer: null, outcome, calls: [] };
  }

  const candidate = candidates[0];
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    outcome = "invalid_response";
    return { answer: null, outcome, calls: [] };
  }

  const result = candidate as { content?: unknown; finishReason?: unknown };
  if (result.finishReason !== undefined && typeof result.finishReason !== "string") {
    outcome = "invalid_response";
    return { answer: null, outcome, calls: [] };
  }

  if (result.finishReason === "MAX_TOKENS") {
    outcome = "max_tokens";
    return { answer: null, outcome, calls: [] };
  }

  if (result.finishReason !== undefined && result.finishReason !== "STOP")
    return { answer: null, outcome: "invalid_response", calls: [] };

  if (result.content === undefined) {
    outcome = "empty_response";
    return { answer: null, outcome, calls: [] };
  }
  if (
    typeof result.content !== "object" ||
    result.content === null ||
    Array.isArray(result.content)
  ) {
    outcome = "invalid_response";
    return { answer: null, outcome, calls: [] };
  }

  if ("role" in result.content && result.content.role !== "model")
    return { answer: null, outcome: "invalid_response", calls: [] };
  const parts = (result.content as { parts?: unknown }).parts;
  if (parts === undefined) {
    outcome = "empty_response";
    return { answer: null, outcome, calls: [] };
  }
  if (!Array.isArray(parts)) {
    outcome = "invalid_response";
    return { answer: null, outcome, calls: [] };
  }

  if (parts.length > 16 || JSON.stringify(parts).length > 65536)
    return { answer: null, outcome: "invalid_response", calls: [] };
  const calls: ToolCall[] = [];
  const texts: string[] = [];
  for (const part of parts) {
    if (typeof part !== "object" || part === null || Array.isArray(part)) {
      outcome = "invalid_response";
      return { answer: null, outcome, calls: [] };
    }

    const value = part as Record<string, unknown>;
    if (
      Object.keys(value).some(
        (key) => !["text", "thought", "thoughtSignature", "functionCall"].includes(key),
      ) ||
      (value.thought !== undefined && typeof value.thought !== "boolean") ||
      (value.thoughtSignature !== undefined &&
        (typeof value.thoughtSignature !== "string" || value.thoughtSignature.length > 16384))
    )
      return { answer: null, outcome: "invalid_response", calls: [] };
    const text = value.text;
    if (text !== undefined && typeof text !== "string")
      return { answer: null, outcome: "invalid_response", calls: [] };
    if (!value.thought) texts.push(text ?? "");
    const call = value.functionCall;
    if (call !== undefined) {
      if (
        value.thought ||
        typeof call !== "object" ||
        call === null ||
        Array.isArray(call) ||
        !("name" in call) ||
        typeof call.name !== "string" ||
        !/^[a-z][a-z0-9_]{0,63}$/.test(call.name) ||
        Object.keys(call).some((key) => !["name", "args", "id"].includes(key)) ||
        ("id" in call && (typeof call.id !== "string" || call.id.length > 128))
      )
        return { answer: null, outcome: "invalid_response", calls: [] };
      const args = "args" in call ? call.args : {};
      if (
        typeof args !== "object" ||
        args === null ||
        Array.isArray(args) ||
        JSON.stringify(args).length > 4096
      )
        return { answer: null, outcome: "invalid_response", calls: [] };
      calls.push({ name: call.name, args, ...("id" in call ? { id: call.id as string } : {}) });
      if (calls.length > 2) return { answer: null, outcome: "invalid_response", calls: [] };
    }
  }

  const answer = texts.join("").trim() || null;
  outcome = answer || calls.length ? "success" : "empty_response";
  return {
    answer,
    outcome,
    calls,
    ...(calls.length
      ? { content: { role: "model", parts: parts as ModelContent["parts"] } as ModelContent }
      : {}),
  };
};

/**
 * Preserves the text-only parser contract without exposing or executing function calls.
 * @param data Unknown provider JSON.
 * @returns Validated answer and outcome.
 */
export const parseGeminiResponse = (
  data: unknown,
): { answer: string | null; outcome: GeminiResponseOutcome } => {
  const result = parseGeminiTurn(data);
  return { answer: result.calls.length ? null : result.answer, outcome: result.outcome };
};
