# Phase 7: integrations and local interface

All integrations are optional. The default remains one channel, Gemini, and no HTTP listener, channel announcements, EventSub or OBS connection. Keep credentials in the local `.env`; never put them in chat, the URL or source control.

## Channel commands and Twitch API

`!uptime` reports the **stream's** duration, or offline status. `!clips` lists up to three existing channel clips in Twitch's default view-count ordering. It does not create clips. Both accept no arguments and return a short unavailable message on API failure. They share the ordinary command rate limits.

Enable queries with:

```dotenv
TWITCH_API_ENABLED=true
TWITCH_CLIENT_ID=your_registered_application_client_id
TWITCH_API_TOKEN=your_bare_access_token
```

The token must belong to the same application as the client ID. Queries accept app or user tokens; **EventSub WebSocket requires a user access token**. This credential is separate from the `oauth:`-prefixed IRC token. Credentials are supplied by the operator; refresh and OAuth login screens are outside this phase. Restart with a renewed token when authorization expires.

HTTP calls use fixed Twitch endpoints, a five-second deadline, bounded JSON, response validation and no redirects. Broadcaster identity is resolved from the configured channel and cached. External responses cannot select another broadcaster, arbitrary links or request paths.

## Welcomes and channel events

Set `CHANNEL_EVENTS_ENABLED=true` to greet each viewer on their first observed chat message, once per 24 hours while the process runs. This is a first-message welcome, not a join notification. A bounded in-memory cache holds at most 1,000 viewer logins per channel; eviction or restarting may allow an earlier repeat. No viewer welcome list is persisted. Announcements are limited to five per channel per minute, including welcomes and events. Messages above that limit are dropped.

IRC raid, subscription and resubscription notifications get fixed thank-you messages. Sender names are validated; raw event messages and subscriber text are not forwarded to chat or logs.

To additionally announce stream online/offline transitions:

```dotenv
CHANNEL_EVENTS_ENABLED=true
TWITCH_API_ENABLED=true
TWITCH_EVENTSUB_ENABLED=true
```

One EventSub WebSocket serves all configured channels. It subscribes to `stream.online` and `stream.offline`, validates broadcaster IDs, rejects stale notifications, and deduplicates recent message IDs in a bounded cache. It monitors silence, transfers existing subscriptions on a validated Twitch reconnect URL, and resubscribes after unexpected disconnects. Retry delays are 1, 2, 4, 8 and 16 seconds, with at most five retries per runtime start. Authorization failure or revocation stops retries immediately. Restart after correcting credentials or after retry exhaustion. Events lost during disconnection are not replayed.

EventSub mode permits up to five channels, reserving at most ten subscription cost units for its two subscriptions per channel. API failures, subscription limits and unavailable EventSub leave chat commands running. Integration health appears in dashboard state; no raw remote error text is logged.

## Local dashboard and memory moderation

```dotenv
DASHBOARD_ENABLED=true
DASHBOARD_PORT=3210
DASHBOARD_TOKEN=replace_with_at_least_32_random_characters
DASHBOARD_ACTOR_ID=your_numeric_twitch_user_id
```

Use a random token containing 32–200 letters, digits, underscores or hyphens. Generate one locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. `DASHBOARD_ACTOR_ID` is the operator's numeric Twitch ID used for memory audit attribution; possession of the dashboard token grants local operator access, independently of Twitch chat roles.

Start the bot normally and open **http://127.0.0.1:3210**. Enter the token in the access form. It stays in the page's memory and is sent in the Authorization header, never in URLs or browser storage. The dashboard listens only on IPv4 loopback, checks Host and Origin, rejects cross-origin mutations, applies a restrictive CSP and serves no secrets in HTML or API state. Use the exact `127.0.0.1` address, rather than `localhost`.

Select a channel to inspect AI state, language, mode, provider, queue counts and component health. State refreshes every five seconds. Questions and answers are never returned. The legacy health key `gemini` denotes the active AI provider for compatibility. The operator may clear waiting questions without cancelling the active one, read OBS status, enable memory, or add/edit/remove facts. Disabling memory erases its facts and requires confirmation in the UI.

All memory mutations use the same validation, transactional persistence, secret filters, capacity and TTL limits as `!memory`; successful changes invalidate that channel's conversation snapshots. Audit events contain actor ID and action, without fact text. Fact keys and TTLs follow [FEATURES.md](./FEATURES.md). API bodies are limited to 4 KiB, remote JSON to 32 KiB, requests have timeouts, and dashboard API traffic is limited to 120 requests per minute. A bind failure marks the dashboard degraded while chat continues. Keep this dashboard local; no hosted deployment is needed.

## OBS

```dotenv
OBS_ENABLED=true
OBS_PORT=4455
OBS_PASSWORD=your_obs_websocket_password
```

Enable OBS Studio's WebSocket server and configure the same password. The integration connects only to `ws://127.0.0.1:<port>`, performs the v5 challenge authentication when requested, and allows **only `GetStreamStatus`**. It cannot start/stop streaming, change scenes, execute scripts, open files or control the computer. Each status transaction has a five-second deadline and closes its socket on success or failure.

Moderators and the broadcaster can use `!obs` with no arguments. The dashboard operator can read the same streaming state. OBS is contacted on demand; an unavailable OBS does not prevent bot startup or later chat work.

## Multiple channels

`TWITCH_CHANNEL` retains the original primary channel. Optionally add a comma-separated list:

```dotenv
TWITCH_CHANNEL=primary_channel
TWITCH_CHANNELS=second_channel,third_channel
```

Names are normalized and deduplicated, with at most ten channels total (five with EventSub enabled). Each channel gets its own IRC client, provider instance, queue, command cooldowns, abuse limits, conversation context, memory, response mode, AI switch, language and telemetry. A channel application rejects messages addressed to another channel. Credentials, static defaults, the local dashboard, read-only OBS integration and EventSub transport are shared intentionally. Provider spending can grow with channel count; global multi-channel quotas remain phase 8 work.

Existing primary state paths and migration behavior are preserved. Secondary channels append `.<channel>.json` to each configured state path. For example, `.data/channel-memory.json` becomes `.data/channel-memory.json.second_channel.json`. Do not reuse one of those secondary files as the primary file of another process. Concurrent processes writing the same channel are outside this phase's persistence guarantees.

## Additional AI providers

Gemini remains the default, with its existing native tool calling and bounded retry policy. For text responses, choose one of:

```dotenv
AI_PROVIDER=openai
AI_MODEL=gpt-4.1-mini
OPENAI_API_KEY=your_key
```

```dotenv
AI_PROVIDER=anthropic
AI_MODEL=claude-sonnet-5-5
ANTHROPIC_API_KEY=your_key
```

The selected provider's key is required; `GEMINI_API_KEY` is unnecessary when another provider is selected. `AI_MODEL` selects the additional provider model; `GEMINI_MODEL` still selects the Gemini model. Model availability depends on the provider account; override defaults when necessary.

OpenAI uses Chat Completions; Anthropic uses Messages. Both preserve language, trusted instructions, persona, mode, educational task, curated facts and bounded conversation history. They use fixed HTTPS endpoints, deadline/cancellation, bounded JSON, fail-closed response validation and no automatic HTTP retries. The existing queue, concise retry, secret/content checks and Twitch message limits apply to all providers. Native AI tools remain Gemini-only; extra providers expose text generation without interpreting model text as tool requests.

## Verification and protocol references

`npm test` uses injectable HTTP/WebSocket fakes and a loopback HTTP server. Tests exercise authentication, Host/Origin restrictions, memory mutations, secret guards, channel isolation, optional startup failure, EventSub transfer/deduplication/retry exhaustion/revocation and OBS authentication/errors/deadlines. `npm run test:coverage` retains the global 90% floor in all four metrics. Live provider/Twitch/OBS credentials are not used by the suite.

Protocol contracts: [Twitch streams](https://dev.twitch.tv/docs/api/reference/streams), [Twitch clips](https://dev.twitch.tv/docs/api/reference/clips), [EventSub WebSocket handling](https://dev.twitch.tv/docs/eventsub/handling-websocket-events/), [OBS v5 protocol](https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md), [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat), [Anthropic Messages](https://platform.claude.com/docs/en/api/messages).
