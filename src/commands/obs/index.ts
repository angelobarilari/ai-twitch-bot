import type { CommandHandler } from "../../types/commands.js";
import { isModerator } from "../../safety/permissions/permissions.js";
/**
 * Exposes only OBS stream status to authorized channel operators.
 * @param status Optional read-only OBS integration.
 * @returns Moderator command with no arbitrary request parameters.
 */
export const createObsCommand =
  (status?: () => Promise<boolean>): CommandHandler =>
  async ({ args, tags, channel, reply }) => {
    if (!isModerator(tags, channel)) {
      await reply("Only moderators and the broadcaster can use this command.");
      return;
    }
    if (args.length) {
      await reply("Usage: !obs");
      return;
    }
    if (!status) {
      await reply("OBS integration is disabled.");
      return;
    }
    let message: string;
    try {
      message = (await status()) ? "OBS is streaming." : "OBS is not streaming.";
    } catch {
      message = "OBS status is temporarily unavailable.";
    }
    await reply(message);
  };
