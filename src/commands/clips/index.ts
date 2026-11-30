import type { CommandHandler } from "../../types/commands.js";
import type { ChannelApi } from "../../integrations/helix/helix.js";
/**
 * Lists up to three existing clips from the configured channel.
 * @param api Optional channel-bound Twitch API.
 * @returns Read-only handler accepting no arguments.
 */
export const createClipsCommand =
  (api?: ChannelApi): CommandHandler =>
  async ({ args, reply }) => {
    if (args.length) {
      await reply("Usage: !clips");
      return;
    }
    if (!api) {
      await reply("Twitch API integration is disabled.");
      return;
    }
    let messages: string[];
    try {
      const clips = await api.clips();
      messages = clips.length ? clips : ["There are no clips for this channel."];
    } catch {
      messages = ["Channel clips are temporarily unavailable."];
    }
    for (const message of messages) await reply(message);
  };
