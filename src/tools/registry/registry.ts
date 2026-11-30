import { isSafeChatText } from "../../safety/is-safe-chat-text/index.js";
import type { Observability } from "../../observability/index.js";
import {
  toolNames,
  type Tool,
  type ToolData,
  type ToolResult,
  type ToolSession,
} from "../types.js";

/**
 * Validates a closed object of enumerated string arguments without coercion.
 * @param definition Trusted tool declaration.
 * @param value Untrusted model-generated arguments.
 * @returns Copied valid arguments, or null on any unsupported field/value.
 */
export const validateToolArguments = (
  definition: Tool,
  value: unknown,
): Record<string, string> | null => {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    return null;
  const keys = Object.keys(value);
  if (
    keys.some((key) => !Object.hasOwn(definition.parameters.properties, key)) ||
    definition.parameters.required.some((key) => !Object.hasOwn(value, key))
  )
    return null;
  const result: Record<string, string> = {};
  for (const key of keys) {
    const field: unknown = Reflect.get(value, key);
    if (typeof field !== "string" || !definition.parameters.properties[key]!.enum.includes(field))
      return null;
    result[key] = field;
  }
  return result;
};

/**
 * Creates a read-only allowlist executor with request, per-tool, and shared rate budgets.
 * @param tools Trusted implementations registered by application code only.
 * @param telemetry Sanitized operational events and aggregate counters.
 * @param options Deadlines, fixed-window rate policy, clock, and prohibited output secrets.
 * @returns Immutable declarations and isolated two-call request sessions.
 * @throws If declarations are duplicate/unknown or limits are invalid.
 */
export const createToolRegistry = (
  tools: readonly Tool[],
  telemetry: Observability,
  options: {
    timeoutMs?: number;
    maxCallsPerWindow?: number;
    windowMs?: number;
    now?: () => number;
    secrets?: readonly string[];
  } = {},
) => {
  const {
    timeoutMs = 2000,
    maxCallsPerWindow = 10,
    windowMs = 60_000,
    now = Date.now,
    secrets = [],
  } = options;
  for (const limit of [timeoutMs, maxCallsPerWindow, windowMs])
    if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 2_147_483_647)
      throw new RangeError("Tool limits must be positive supported integers.");
  const registered = new Map(tools.map((tool) => [tool.name, tool]));
  if (registered.size !== tools.length || tools.some((tool) => !toolNames.includes(tool.name)))
    throw new Error("Tool names must be unique and explicitly allowlisted.");
  const windows = new Map<string, { start: number; count: number }>();
  return {
    definitions: () =>
      tools.map(({ name, description, parameters }) => ({
        name,
        description,
        parameters: structuredClone(parameters),
      })),
    begin: (): ToolSession => {
      let attempts = 0;
      const used = new Set<string>();
      return {
        execute: async (name, args, signal) => {
          const started = performance.now();
          const tool = registered.get(name as Tool["name"]);
          let result: ToolResult = { ok: false, error: "execution_failed" };
          let timer: NodeJS.Timeout | undefined;
          const controller = new AbortController();
          let abortListener: (() => void) | undefined;
          try {
            attempts += 1;
            if (signal?.aborted) result = { ok: false, error: "cancelled" };
            else if (attempts > 2 || used.has(name))
              result = { ok: false, error: "budget_exceeded" };
            else if (!tool) result = { ok: false, error: "not_allowed" };
            else {
              const parsed = validateToolArguments(tool, args);
              if (!parsed) result = { ok: false, error: "invalid_arguments" };
              else {
                let window = windows.get(name);
                if (!window || now() >= window.start + windowMs) {
                  window = { start: now(), count: 0 };
                  windows.set(name, window);
                }
                if (window.count >= maxCallsPerWindow)
                  result = { ok: false, error: "rate_limited" };
                else {
                  window.count += 1;
                  used.add(name);
                  result = await Promise.race([
                    Promise.resolve()
                      .then(async (): Promise<ToolResult> => {
                        if (controller.signal.aborted) return { ok: false, error: "cancelled" };
                        const data: ToolData = await tool.run(parsed, controller.signal);
                        const serialized = JSON.stringify(data);
                        if (
                          !data ||
                          typeof data !== "object" ||
                          Array.isArray(data) ||
                          Object.values(data).some(
                            (value) =>
                              !(
                                typeof value === "string" ||
                                typeof value === "boolean" ||
                                (typeof value === "number" && Number.isFinite(value)) ||
                                (Array.isArray(value) &&
                                  value.every((item) => typeof item === "string"))
                              ),
                          ) ||
                          Buffer.byteLength(serialized) > 4096 ||
                          !isSafeChatText(serialized, secrets)
                        )
                          return { ok: false, error: "invalid_result" };
                        return { ok: true, data: JSON.parse(serialized) as ToolData };
                      })
                      .catch((): ToolResult => ({
                        ok: false,
                        error: signal?.aborted
                          ? "cancelled"
                          : controller.signal.aborted
                            ? "timeout"
                            : "execution_failed",
                      })),
                    new Promise<ToolResult>((resolve) => {
                      timer = setTimeout(() => {
                        controller.abort();
                        resolve({ ok: false, error: "timeout" });
                      }, timeoutMs);
                      abortListener = () => {
                        controller.abort();
                        resolve({ ok: false, error: "cancelled" });
                      };
                      signal?.addEventListener("abort", abortListener, { once: true });
                      if (signal?.aborted) abortListener();
                    }),
                  ]);
                }
              }
            }
            return result;
          } finally {
            if (timer) clearTimeout(timer);
            if (abortListener) signal?.removeEventListener("abort", abortListener);
            const outcome = result.ok
              ? "success"
              : result.error === "timeout"
                ? "timeout"
                : result.error === "cancelled"
                  ? "cancelled"
                  : "rejected";
            telemetry.increment(`tools.${tool ? name : "unknown"}.${outcome}`);
            telemetry.observe("tools.durationMs", performance.now() - started);
            telemetry.log(result.ok ? "info" : "warn", "tool.completed", {
              tool: tool?.name,
              reason: result.ok ? undefined : result.error,
              outcome,
              durationMs: performance.now() - started,
            });
          }
        },
      };
    },
  };
};

export type ToolRegistry = ReturnType<typeof createToolRegistry>;
