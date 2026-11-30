import { readIntegrationJson, record } from "../http/http.js";
import type { Observability } from "../../observability/index.js";

export type ChannelApi = ReturnType<typeof createChannelApi>;
export class IntegrationAuthError extends Error {}
/**
 * Creates read-only channel queries and narrowly scoped EventSub subscriptions.
 * @param options Validated credentials, configured channel, and injected HTTP/clock.
 * @returns Deadline-bound uptime, clips, identity, and subscription operations.
 */
export const createChannelApi = (options: {
  channel: string;
  clientId: string;
  token: string;
  fetch?: typeof fetch;
  now?: () => number;
  telemetry?: Observability;
}) => {
  let identity: string | undefined;
  /**
   * Calls only fixed Twitch Helix endpoints without following redirects.
   * @param path Approved path and encoded query.
   * @param body Optional internally built subscription.
   * @returns Validated data array.
   * @throws If Twitch is unavailable or its payload is malformed.
   */
  const request = async (path: string, body?: object): Promise<unknown[]> => {
    const started = performance.now();
    let status: number | undefined;
    let success = false;
    try {
      const signal = AbortSignal.timeout(5000);
      const response = await (options.fetch ?? fetch)(`https://api.twitch.tv/helix/${path}`, {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal,
        headers: {
          "Client-Id": options.clientId,
          Authorization: `Bearer ${options.token}`,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      status = response.status;
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => {});
        throw new IntegrationAuthError("Twitch integration authorization failed.");
      }
      const payload = record(await readIntegrationJson(response, signal));
      if (!Array.isArray(payload.data) || payload.data.length > 10)
        throw new Error("Invalid Twitch data.");
      success = true;
      return payload.data;
    } finally {
      options.telemetry?.log(success ? "info" : "warn", "integration.http", {
        reason: "helix",
        outcome: success ? "success" : "error",
        status,
        durationMs: performance.now() - started,
      });
    }
  };
  /**
   * Resolves the configured broadcaster only and caches its immutable identifier.
   * @returns Numeric Twitch user ID.
   * @throws If Twitch cannot identify the configured channel.
   */
  const userId = async (): Promise<string> => {
    if (identity) return identity;
    const data = await request(`users?login=${encodeURIComponent(options.channel)}`);
    if (data.length !== 1) throw new Error("Invalid broadcaster count.");
    const user = record(data[0]);
    if (
      typeof user.id !== "string" ||
      !/^[1-9]\d{0,19}$/.test(user.id) ||
      user.login !== options.channel
    )
      throw new Error("Invalid broadcaster identity.");
    identity = user.id;
    return identity;
  };
  return {
    userId,
    uptime: async (): Promise<number | null> => {
      const data = await request(
        `streams?user_login=${encodeURIComponent(options.channel)}&first=1`,
      );
      if (!data.length) return null;
      if (data.length !== 1) throw new Error("Invalid stream count.");
      const stream = record(data[0]);
      const start = typeof stream.started_at === "string" ? Date.parse(stream.started_at) : NaN;
      const now = (options.now ?? Date.now)();
      if (stream.user_login !== options.channel || !Number.isFinite(start) || start > now)
        throw new Error("Invalid stream start.");
      return Math.floor((now - start) / 1000);
    },
    clips: async (): Promise<string[]> => {
      const id = await userId();
      const data = await request(`clips?broadcaster_id=${id}&first=3`);
      if (data.length > 3) throw new Error("Invalid clip count.");
      return data.map((item) => {
        const clip = record(item);
        if (
          clip.broadcaster_id !== id ||
          typeof clip.id !== "string" ||
          !/^[a-zA-Z0-9_-]{1,100}$/.test(clip.id)
        )
          throw new Error("Invalid Twitch clip.");
        return `https://clips.twitch.tv/${clip.id}`;
      });
    },
    subscribe: async (sessionId: string): Promise<void> => {
      const id = await userId();
      await Promise.all(
        ["stream.online", "stream.offline"].map((type) =>
          request("eventsub/subscriptions", {
            type,
            version: "1",
            condition: { broadcaster_user_id: id },
            transport: { method: "websocket", session_id: sessionId },
          }),
        ),
      );
    },
  };
};
