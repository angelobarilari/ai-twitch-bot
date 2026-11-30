import type { CommandHandler } from "../../types/commands.js";
import type { ChannelApi } from "../../integrations/helix/helix.js";
/**
 * Reports stream uptime while isolating optional API failures.
 * @param api Optional channel-bound Twitch API.
 * @returns Chat handler accepting no arguments.
 */
export const createUptimeCommand =
  (api?: ChannelApi): CommandHandler =>
  async ({ args, reply }) => {
    if (args.length) {
      await reply("Usage: !uptime");
      return;
    }
    if (!api) {
      await reply("Twitch API integration is disabled.");
      return;
    }
    let message: string;
    try {
      const seconds = await api.uptime();
      message =
        seconds === null
          ? "The channel is offline."
          : `Stream uptime: ${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${seconds % 60}s.`;
    } catch {
      message = "Stream uptime is temporarily unavailable.";
    }
    await reply(message);
  };
