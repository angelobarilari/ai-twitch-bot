# Controlled tools (Phase 6)

Tools are registered by trusted application code under fixed names; chat and model output cannot register implementations. The executor accepts only closed objects of enumerated string parameters. Unknown names, missing fields, unexpected keys, arrays, prototype objects, and coercions are rejected before execution. There is no shell, script evaluator, filesystem tool, or arbitrary URL fetcher.

## Budgets and privacy

Each question session permits two attempts total and at most one execution of each tool. All viewers share a per-tool fixed-window quota of ten executions per minute per bot instance. Every execution has a two-second timeout and propagates cancellation; implementations must honor the abort signal to terminate their underlying work. Even a noncooperative implementation cannot hold the caller past its deadline.

Results are copied and limited to 4 KiB of JSON containing strings, finite numbers, booleans, or string arrays. Nested values, unsafe content, links, and configured credentials are rejected. Operational `tool.completed` logs contain only fixed tool names, outcomes, and durations, never arguments, results, raw exceptions, URLs, or secrets. The allowlist is scoped to one application instance; quotas reset when it restarts.

## Local implementations

| Tool           | Parameters                                                          | Data                                                               |
| -------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `current_time` | Optional `timezone`: `UTC`, `America/Sao_Paulo`, or `Europe/Lisbon` | Current ISO UTC timestamp, selected timezone, localized date/time  |
| `bot_commands` | Empty object                                                        | Registered command names                                           |
| `bot_status`   | Empty object                                                        | Narrow runtime health, AI availability, queue activity, and uptime |

## Approved public API

`current_weather` uses only the [Open-Meteo Forecast API](https://open-meteo.com/en/docs). It is an optional public integration, not a general web search. Its required `city` parameter is exactly `sao_paulo`, `lisbon`, or `london`; coordinates, HTTPS hostname, path, and requested fields are fixed in application code. No user-supplied host, path, location coordinates, headers, API keys, or redirect is accepted.

The HTTP request is a credential-free GET with redirects rejected and no automatic retry. The JSON body is limited to 16 KiB, checked during streaming, cancelled with the execution signal, and validated for media type, numeric ranges, UTC observation time, and freshness (at most one hour old or fifteen minutes ahead). Only attributed modelled temperature, humidity, weather code, city, and observation timestamp reach the model. `tool.http` records status, outcome, and duration without URL, arguments, or raw provider content. Final chat output must still pass the answer safety and length checks.

`AI_TOOLS_ENABLED=true` enables the read-only tool capability (set `false` to disable it). External weather additionally requires explicit operator opt-in with `AI_WEATHER_ENABLED=true`; it defaults to `false`. Values must be `true` or `false`. Weather results name Open-Meteo as their source; consult the provider's documentation and usage terms when deploying the optional integration.

## AI integration

Use the existing `!question` command to ask for the current time, available commands, bot status, or (when enabled) current weather in an approved city. Tools are capabilities selected by the model, not new administrative commands. Ordinary admission, access policy, cooldowns, and the bounded question queue run before any model/tool work. `!status` and `!help` continue to work directly without AI.

The Gemini `generateContent` adapter reads native `functionCall` parts and returns structured `functionResponse` parts. It does not parse tool requests from answer text. Native model content is preserved for continuation, including call IDs and opaque thought signatures; reasoning text is never delivered as an answer. Oversized/malformed parts, more than two calls, executable/media parts, and non-success finish reasons are rejected. The protocol follows the provider's [function-calling documentation](https://ai.google.dev/gemini-api/docs/function-calling) and [API schema](https://ai.google.dev/api/caching#FunctionDeclaration).

There is exactly one tool round per queued question: one model request may propose up to two calls, followed by one model request to formulate the answer with further function calling disabled. Unknown tools, invalid arguments/results, duplicate calls, exhausted quotas, tool failures, and recursive calls fail closed to the standard safe fallback. A concise retry reuses the same request session and validated tool results; it cannot trigger another execution. Text-only injected providers retain their existing contract.

Planning output is capped at the larger of 512 tokens and the configured response token budget; final answers use the usual response-mode budget and content filters. At most three provider operations are needed when a tool answer requires a concise retry; each retains the existing HTTP retry policy. All model and tool work shares the original active-question deadline, which is not increased automatically. Cancellation stops the tool request and prevents follow-up; even noncooperative work cannot keep the queue active past that deadline.

Raw tool results and opaque model continuations live only within the current question session and are never logged or persisted. A safe delivered answer may enter the caller's bounded expiring conversation context under the existing Phase 5 rules. Tool data remains untrusted input; no tool can change AI settings, response language, queue, channel memory, credentials, files, or host processes. Operational failures include fixed sanitized reason codes in `tool.completed`; no raw error text is emitted.

The local status snapshot includes only AI availability, Twitch/Gemini/persistence health, queue activity/count, and bot-instance uptime. It never serializes the full configuration, the environment, another viewer's context, or channel facts. Tool quotas reset per bot instance; the external API remains disabled unless the operator explicitly enables it.
