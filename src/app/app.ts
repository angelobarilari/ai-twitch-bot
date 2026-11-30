import { createToolProvider } from "../ai/tool-provider/tool-provider.js";
import { createAdditionalProvider } from "../ai/additional-provider/additional-provider.js";
import { configuredSecrets } from "../config/secrets/secrets.js";
import { createChannelApi, type ChannelApi } from "../integrations/helix/helix.js";
import { createChannelEvents } from "../integrations/channel-events/channel-events.js";
import { createUptimeCommand } from "../commands/uptime/index.js";
import { createClipsCommand } from "../commands/clips/index.js";
import { createObsCommand } from "../commands/obs/index.js";
import { createToolRegistry } from "../tools/registry/registry.js";
import { createLocalTools } from "../tools/local/local.js";
import { createWeatherTool } from "../tools/weather/weather.js";
import { createChannelMemory, type MemorySnapshot } from "../ai/channel-memory/channel-memory.js";
import { createMemoryCommand } from "../commands/memory/index.js";
import { createExplainCommand } from "../commands/explain/index.js";
import { createQuizCommand } from "../commands/quiz/index.js";
import { createDailyfactCommand } from "../commands/dailyfact/index.js";
import { createSummarizeCommand } from "../commands/summarize/index.js";
import { responseLimit, type Persona } from "../ai/profiles/profiles.js";
import { createModeCommand } from "../commands/mode/index.js";
import { createConversationContext, type ConversationContext } from "../ai/context/context.js";
import { createClearContextCommand } from "../commands/clearcontext/index.js";
import type { AppConfig } from "../config/validate/validate.js";
import type { AiProvider } from "../ai/types.js";
import type { StateStore } from "../stores/types.js";
import type { TwitchClient } from "../twitch/types.js";
import type { CommandHandler } from "../types/commands.js";
import {
  createObservability,
  startHealthReporting,
  type Observability,
} from "../observability/index.js";
import { createGeminiProvider } from "../ai/gemini/index.js";
import { createQuestionQueue, type QuestionQueue } from "../queue/question-queue/question-queue.js";
import { createQuestionHandler } from "../commands/question/handler.js";
import { createAiCommand } from "../commands/ai/handler.js";
import { createLanguageCommand } from "../commands/language/handler.js";
import { createQueueCommand } from "../commands/queue/handler.js";
import { createStatusCommand } from "../commands/status/handler.js";
import { createHelpCommand } from "../commands/help/handler.js";
import { aboutCommand } from "../commands/about/index.js";
import { pingCommand } from "../commands/ping/index.js";
import { createMessageHandler } from "../twitch/message-handler/message-handler.js";
import { createTwitchConnection } from "../twitch/connection/connection.js";

/**
 * Composes one isolated bot without connecting or registering process listeners.
 * @param options Explicit configuration, transport, stores, and optional provider/queue/telemetry.
 * @returns Start, idempotent shutdown, dispatcher, command registry, and observable dependencies.
 */
export const createApp = (options: {
  config: AppConfig;
  client: TwitchClient;
  aiState: StateStore<boolean>;
  language: StateStore<string>;
  provider?: AiProvider;
  queue?: QuestionQueue;
  telemetry?: Observability;
  now?: () => number;
  reportHealth?: typeof startHealthReporting;
  context?: ConversationContext;
  persona?: Persona;
  memoryStore?: StateStore<MemorySnapshot>;
  weatherFetch?: typeof fetch;
  integrationFetch?: typeof fetch;
  channelApi?: ChannelApi;
  obsStatus?: () => Promise<boolean>;
}) => {
  const { config, client, aiState, language } = options;
  const telemetry = options.telemetry ?? createObservability();
  const baseProvider =
    options.provider ??
    (config.integrations && config.integrations.provider !== "gemini"
      ? createAdditionalProvider(config, {
          getLanguage: language.get,
          telemetry,
          fetch: options.integrationFetch,
        })
      : createGeminiProvider(config, { getLanguage: language.get, telemetry }));
  const channelApi =
    options.channelApi ??
    (config.integrations?.helix
      ? createChannelApi({
          ...config.integrations.helix,
          channel: config.channel,
          fetch: options.integrationFetch,
          now: options.now,
          telemetry,
        })
      : undefined);
  const events = config.integrations?.eventsEnabled
    ? createChannelEvents({ channel: config.channel, client, telemetry, now: options.now })
    : undefined;
  let acceptsMessages = true;
  const queue =
    options.queue ??
    createQuestionQueue({
      capacity: config.maxPendingQuestions,
      activeTimeoutMs: config.questionTimeoutMs,
      waitingTimeoutMs: config.questionQueueTimeoutMs,
      now: options.now,
      telemetry,
    });
  let mode = config.responseMode;
  const modeStore = {
    get: () => mode,
    set: (value: typeof mode): void => {
      mode = value;
    },
  };
  const memory = createChannelMemory(
    config.channel,
    options.memoryStore,
    options.now,
    configuredSecrets(config),
  );
  const context = options.context ?? createConversationContext({ now: options.now });
  const startedAt = (options.now ?? Date.now)();
  const tools = createToolRegistry(
    [
      ...createLocalTools({
        now: options.now,
        commands: () => [...commands.keys()],
        status: () => {
          const { health } = telemetry.snapshot();
          const status = queue.status();
          return {
            aiEnabled: aiState.get(),
            twitch: health.twitch,
            gemini: health.gemini,
            aiState: health.aiState,
            language: health.language,
            queueActive: status.active,
            queueWaiting: status.waiting,
            uptimeSeconds: Math.max(
              0,
              Math.floor(((options.now ?? Date.now)() - startedAt) / 1000),
            ),
          };
        },
      }),
      ...(config.weatherEnabled
        ? [createWeatherTool({ fetch: options.weatherFetch, now: options.now, telemetry })]
        : []),
    ],
    telemetry,
    { now: options.now, secrets: configuredSecrets(config) },
  );
  const provider = config.toolsEnabled ? createToolProvider(baseProvider, tools) : baseProvider;
  const question = createQuestionHandler({
    context,
    generation: (channel) => {
      const facts = memory.list(channel);
      return {
        facts: facts.map((fact) => fact.text),
        contextExpiresAt: facts.length
          ? Math.min(...facts.map((fact) => fact.expiresAt))
          : undefined,
        mode,
        persona: options.persona ?? config.persona,
        maxAnswerLength: responseLimit(mode, config.maxAnswerLength),
      };
    },
    config,
    provider,
    state: aiState,
    telemetry,
    queue,
    now: options.now,
  });
  const commands = new Map<string, CommandHandler>([
    ["uptime", createUptimeCommand(channelApi)],
    ["clips", createClipsCommand(channelApi)],
    ["obs", createObsCommand(options.obsStatus)],
    ["memory", createMemoryCommand(memory, telemetry, context.clearAll)],
    ["mode", createModeCommand(modeStore, telemetry)],
    ["clearcontext", createClearContextCommand(context)],
    ["ai", createAiCommand(aiState, telemetry)],
    ["language", createLanguageCommand(language, telemetry)],
    ["queue", createQueueCommand(queue)],
    ["status", createStatusCommand(aiState, queue, telemetry)],
    ["question", question],
    ["explain", createExplainCommand(question)],
    ["quiz", createQuizCommand(question)],
    ["dailyfact", createDailyfactCommand(question)],
    ["summarize", createSummarizeCommand(question)],
    [
      "help",
      createHelpCommand(
        config,
        "Also: !uptime; !clips; !obs (moderators). !explain <term>; !quiz; !dailyfact; !summarize [text]; !clearcontext. !mode [concise|detailed|educational] (changes: moderators). !memory list [page]; !memory on|off|add|edit|remove (changes: moderators).",
      ),
    ],
    ["about", aboutCommand],
    ["ping", pingCommand],
  ]);
  const dispatch = createMessageHandler(client, commands, options.now, telemetry);
  /**
   * Rejects foreign or stopped channel traffic before welcomes and command dispatch.
   * @param channel Originating IRC channel.
   * @param tags Server-supplied sender metadata.
   * @param message Incoming chat text.
   * @param self Whether this bot sent the message.
   * @returns Completion of command handling; optional welcomes run independently.
   */
  const handleMessage: typeof dispatch = async (channel, tags, message, self) => {
    if (!acceptsMessages) return;
    if (channel.replace(/^#/, "").toLowerCase() !== config.channel) return;
    if (events && !self && tags.username) void events.welcome(tags.username);
    await dispatch(channel, tags, message, self);
  };
  client.onChannelEvent?.((event) => {
    if (acceptsMessages) void events?.event(event);
  });
  const connection = createTwitchConnection(client, handleMessage, telemetry);
  let startup: Promise<void> | undefined;
  let shutdownTask: Promise<void> | undefined;
  let stopHealthReporting: (() => void) | undefined;
  /**
   * Connects once and starts periodic reporting after successful startup.
   * @returns Startup completion, shared by repeated calls.
   * @throws If the transport cannot connect.
   */

  const start = (): Promise<void> => {
    if (shutdownTask) return Promise.reject(new Error("The application has already stopped."));
    startup ??= (async () => {
      telemetry.info("process.startup", {
        maxPendingQuestions: config.maxPendingQuestions,
        questionTimeoutMs: config.questionTimeoutMs,
        questionQueueTimeoutMs: config.questionQueueTimeoutMs,
        geminiTimeoutMs: config.geminiTimeoutMs,
        maxRetries: config.geminiMaxRetries,
        maxQuestionLength: config.maxQuestionLength,
        maxAnswerLength: config.maxAnswerLength,
        enabled: aiState.get(),
      });
      try {
        await connection.connect();
        if (!shutdownTask)
          stopHealthReporting = (options.reportHealth ?? startHealthReporting)(
            queue.status,
            aiState.get,
            60_000,
            telemetry,
          );
      } catch (error) {
        acceptsMessages = false;
        queue.stopAccepting();
        throw error;
      }
    })();
    return startup;
  };

  /**
   * Stops admission, drains accepted work, and disconnects exactly once.
   * @returns Shared shutdown completion.
   * @throws If the transport fails to disconnect.
   */
  const shutdown = (): Promise<void> => {
    shutdownTask ??= (async () => {
      acceptsMessages = false;
      telemetry.info("process.shutdown", { outcome: "cancelled" });
      stopHealthReporting?.();
      queue.stopAccepting();
      if (startup) await startup.catch(() => {});
      await queue.waitForIdle();
      context.clearAll();
      try {
        await connection.disconnect();
        telemetry.info("process.shutdown", { outcome: "success" });
      } catch (error) {
        telemetry.error("process.shutdown", { outcome: "error", category: "operational" });
        throw error;
      }
    })();
    return shutdownTask;
  };
  return {
    start,
    shutdown,
    handleMessage,
    commands,
    queue,
    provider,
    telemetry,
    memory,
    context,
    channelApi,
    channelEvents: events,
    snapshot: () => ({
      channel: config.channel,
      aiEnabled: aiState.get(),
      language: configuredSecrets(config).some((secret) => language.get().includes(secret))
        ? "[redacted]"
        : language.get(),
      mode,
      provider: config.integrations?.provider ?? "gemini",
      queue: queue.status(),
      health: telemetry.snapshot().health,
      memoryEnabled: memory.enabled(),
      facts: memory
        .list(config.channel)
        .map(({ id, text, expiresAt }) => ({ id, text, expiresAt })),
    }),
  };
};
