import type { ChatTransport } from "../../twitch/types.js";
import type { Observability } from "../../observability/index.js";
export type ChannelEvent = {
  channel: string;
  type: "raid" | "subscription" | "stream.online" | "stream.offline";
  username?: string;
};
/**
 * Creates bounded optional welcomes and fixed channel-event announcements.
 * @param options Channel scope, safe reply transport, telemetry, and clock.
 * @returns Welcome and event handlers that isolate transport failures.
 */
export const createChannelEvents = (options: {
  channel: string;
  client: ChatTransport;
  telemetry: Observability;
  now?: () => number;
}) => {
  const seen = new Map<string, number>();
  const now = options.now ?? Date.now;
  let windowAt = now();
  let sent = 0;
  /**
   * Sends a fixed announcement under a per-channel flood limit.
   * @param message Internally constructed chat message.
   * @returns Delivery completion; failures are recorded without payloads.
   */
  const announce = async (message: string): Promise<void> => {
    if (now() - windowAt >= 60000) {
      windowAt = now();
      sent = 0;
    }
    if (sent >= 5) return;
    sent += 1;
    try {
      await options.client.say(options.channel, message);
    } catch {
      options.telemetry.warn("integration.state", { outcome: "error", reason: "channel_events" });
    }
  };
  return {
    welcome: async (username: string): Promise<void> => {
      if (!/^[a-z0-9_]{1,25}$/i.test(username)) return;
      const key = username.toLowerCase();
      if ((seen.get(key) ?? -Infinity) + 86400000 > now()) return;
      if (seen.size >= 1000) seen.delete(seen.keys().next().value!);
      seen.set(key, now());
      await announce(`Welcome, ${key}!`);
    },
    event: async (event: ChannelEvent): Promise<void> => {
      if (event.channel.replace(/^#/, "").toLowerCase() !== options.channel) return;
      if (event.type === "stream.online") await announce("The channel is now live!");
      else if (event.type === "stream.offline")
        await announce("The stream has ended. Thanks for watching!");
      else if (event.username && /^[a-z0-9_]{1,25}$/i.test(event.username))
        await announce(
          event.type === "raid"
            ? `Thanks for the raid, ${event.username.toLowerCase()}!`
            : `Thanks for subscribing, ${event.username.toLowerCase()}!`,
        );
    },
  };
};
