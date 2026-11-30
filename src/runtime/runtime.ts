import { createApp } from "../app/app.js";
import type { AppConfig } from "../config/validate/validate.js";
import { configuredSecrets } from "../config/secrets/secrets.js";
import { loadPersona } from "../ai/profiles/profiles.js";
import { createTwitchClient } from "../twitch/client/client.js";
import { createObservability } from "../observability/index.js";
import { createAiStateStore } from "../stores/ai-state/ai-state.js";
import { createResponseLanguageStore } from "../stores/response-language/response-language.js";
import { createChannelMemoryStore } from "../stores/channel-memory/channel-memory.js";
import { createDashboard } from "../dashboard/server/server.js";
import { createEventSub } from "../integrations/eventsub/eventsub.js";
import { createObsStatus } from "../integrations/obs/obs.js";
import type { SocketFactory } from "../integrations/socket/socket.js";
import type { ChannelApi } from "../integrations/helix/helix.js";

/**
 * Preserves existing primary-channel state paths and isolates additional channels.
 * @param path Operator-configured primary state file.
 * @param channel Validated channel name.
 * @param primary Whether this is the original channel.
 * @returns Separate deterministic state-file path.
 */
export const channelStatePath = (path: string, channel: string, primary: boolean): string =>
  primary ? path : `${path}.${channel}.json`;

/**
 * Composes isolated channel applications and optional shared local integrations.
 * @param config Validated operator settings.
 * @param options Environment paths and optional network/application fakes.
 * @returns Idempotent startup/shutdown plus observable per-channel applications.
 */
export const createRuntime = (
  config: AppConfig,
  options: {
    environment?: NodeJS.ProcessEnv;
    createChannel?: (settings: AppConfig) => ReturnType<typeof createApp>;
    socket?: SocketFactory;
    fetch?: typeof fetch;
    dashboard?: typeof createDashboard;
  } = {},
) => {
  const environment = options.environment ?? {};
  const settings = config.integrations;
  const integrationState = {
    dashboard: "disabled",
    eventsub: "disabled",
    obs: settings?.obs ? "enabled" : "disabled",
  };
  const obsStatus = settings?.obs
    ? createObsStatus({ ...settings.obs, socket: options.socket })
    : undefined;
  const channels = new Map(
    (settings?.channels ?? [config.channel]).map((channel) => {
      const scoped = { ...config, channel };
      if (options.createChannel) return [channel, options.createChannel(scoped)] as const;
      const primary = channel === config.channel;
      const telemetry = createObservability();
      return [
        channel,
        createApp({
          config: scoped,
          client: createTwitchClient(scoped),
          telemetry,
          persona: loadPersona(config.personaFile, config.persona),
          aiState: createAiStateStore(
            primary
              ? undefined
              : channelStatePath(
                  environment.AI_STATE_FILE?.trim() || ".data/ai-state.json",
                  channel,
                  false,
                ),
            telemetry,
            environment,
          ),
          language: createResponseLanguageStore(
            primary
              ? undefined
              : channelStatePath(
                  environment.AI_LANGUAGE_FILE?.trim() || ".data/ai-language.json",
                  channel,
                  false,
                ),
            config.language,
            telemetry,
            environment,
          ),
          memoryStore: createChannelMemoryStore(
            channelStatePath(config.memoryFile, channel, primary),
            channel,
            configuredSecrets(config),
          ),
          integrationFetch: options.fetch,
          obsStatus,
        }),
      ] as const;
    }),
  );
  const apis = new Map<string, ChannelApi>();
  for (const [channel, app] of channels) if (app.channelApi) apis.set(channel, app.channelApi);
  const eventsub = settings?.eventsubEnabled
    ? createEventSub({
        channels: apis,
        socket: options.socket,
        onEvent: async (event) => {
          await channels.get(event.channel)?.channelEvents?.event(event);
        },
        state: (ready) => {
          integrationState.eventsub = ready ? "ready" : "degraded";
          for (const app of channels.values())
            app.telemetry.info("integration.state", {
              outcome: ready ? "success" : "error",
              reason: "eventsub",
            });
        },
      })
    : undefined;
  const dashboard =
    settings?.dashboardPort !== undefined
      ? (options.dashboard ?? createDashboard)({
          port: settings.dashboardPort,
          token: settings.dashboardToken!,
          actorId: settings.dashboardActorId!,
          obsStatus,
          channels: new Map(
            [...channels].map(([channel, app]) => [
              channel,
              {
                ...app,
                snapshot: () => ({ ...app.snapshot(), integrations: { ...integrationState } }),
              },
            ]),
          ),
        })
      : undefined;
  let startup: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  /**
   * Stops shared integrations and drains every channel, even if a disconnect fails.
   * @returns Shared completion promise.
   * @throws If any channel cannot shut down cleanly.
   */
  const shutdown = (): Promise<void> => {
    stopping ??= (async () => {
      if (startup) await startup.catch(() => {});
      eventsub?.stop();
      await dashboard?.stop();
      const results = await Promise.allSettled([...channels.values()].map((app) => app.shutdown()));
      if (results.some((result) => result.status === "rejected"))
        throw new Error("Could not stop all channels.");
    })();
    return stopping;
  };
  /**
   * Connects channels and starts optional integrations without propagating their failures.
   * @returns Shared startup completion.
   * @throws If a core chat transport fails or the runtime has stopped.
   */
  const start = (): Promise<void> => {
    if (stopping) return Promise.reject(new Error("Runtime already stopped."));
    startup ??= (async () => {
      const results = await Promise.allSettled([...channels.values()].map((app) => app.start()));
      if (results.some((result) => result.status === "rejected")) {
        await Promise.allSettled([...channels.values()].map((app) => app.shutdown()));
        throw new Error("Could not start all channels.");
      }
      if (eventsub) {
        await Promise.allSettled([...apis.values()].map((api) => api.userId()));
        eventsub.start();
      }
      if (dashboard) {
        try {
          await dashboard.start();
          integrationState.dashboard = "ready";
        } catch {
          integrationState.dashboard = "degraded";
          for (const app of channels.values())
            app.telemetry.warn("integration.state", { outcome: "error", reason: "dashboard" });
        }
      }
    })();
    return startup;
  };
  return { start, shutdown, channels, integrationState, dashboard };
};
