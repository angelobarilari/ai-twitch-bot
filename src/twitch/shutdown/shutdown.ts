import { observability } from "../../observability/index.js";
import type { TwitchClient } from "../types.js";
import type { QuestionQueue } from "../../queue/question-queue/question-queue.js";

export type ShutdownHandler = (signal: NodeJS.Signals) => Promise<void>;

/**
 * Creates an idempotent shutdown handler that drains question processing.
 *
 * @param client Twitch client to disconnect after processing stops.
 * @param questionCommand Queue lifecycle used to stop and drain new work.
 * @returns An asynchronous handler for a process termination signal.
 */
export const createShutdownHandler = (
  client: Pick<TwitchClient, "disconnect">,
  questionCommand: Pick<QuestionQueue, "stopAccepting" | "waitForIdle">,
): ShutdownHandler => {
  let shuttingDown = false;

  return async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    observability.log("info", "process.shutdown", { outcome: "cancelled" });

    try {
      questionCommand.stopAccepting();
      await questionCommand.waitForIdle();
      observability.log("debug", "process.shutdown", { outcome: "success" });
      await client.disconnect();
      observability.setHealth("twitch", "stopped");
    } catch (error) {
      observability.setHealth("twitch", "degraded");
      observability.log("error", "process.shutdown", { outcome: "error", category: "operational" });
      process.exitCode = 1;
    }
  };
};

/**
 * Registers the shutdown handler for both supported process termination signals.
 *
 * @param registerOnce Process-like function that registers a one-time signal listener.
 * @param shutdown Handler invoked for a termination signal.
 * @returns Nothing.
 */
export const registerShutdownHandlers = (
  registerOnce: (signal: NodeJS.Signals, listener: () => void) => void,
  shutdown: ShutdownHandler,
): void => {
  registerOnce("SIGINT", () => void shutdown("SIGINT"));
  registerOnce("SIGTERM", () => void shutdown("SIGTERM"));
};
