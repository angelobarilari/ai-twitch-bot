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

This increment implements and tests the registry, local tools, and optional public API. The bounded provider function-calling integration is completed in the next increment on this branch.
