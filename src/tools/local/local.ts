import type { Tool, ToolData } from "../types.js";

/**
 * Creates fixed read-only local tools with no filesystem or shell capabilities.
 * @param options Narrow snapshots supplied by the application, plus an optional clock.
 * @returns Time, command-list, and operational-status tool implementations.
 */
export const createLocalTools = (options: {
  commands: () => readonly string[];
  status: () => ToolData;
  now?: () => number;
}): Tool[] => [
  {
    name: "current_time",
    description: "Read the current date and time in an approved timezone.",
    parameters: {
      type: "OBJECT",
      properties: {
        timezone: { type: "STRING", enum: ["UTC", "America/Sao_Paulo", "Europe/Lisbon"] },
      },
      required: [],
    },
    run: async (args) => {
      const date = new Date((options.now ?? Date.now)());
      const timezone = args.timezone ?? "UTC";
      return {
        utc: date.toISOString(),
        timezone,
        local: new Intl.DateTimeFormat("en-GB", {
          dateStyle: "short",
          timeStyle: "medium",
          timeZone: timezone,
        }).format(date),
      };
    },
  },
  {
    name: "bot_commands",
    description:
      "Read the bot's registered command names, not user messages or configuration. List names only, without administrative command syntax.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
    run: async () => ({ commands: [...options.commands()].sort() }),
  },
  {
    name: "bot_status",
    description:
      "Read AI availability, Twitch/Gemini/store health, queue counts, and uptime without credentials or chat content.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
    run: async () => options.status(),
  },
];
