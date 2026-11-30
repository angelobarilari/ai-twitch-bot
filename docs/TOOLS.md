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

This increment implements and tests the registry and local tools. The provider integration and approved external API are completed in subsequent increments on the same branch.
