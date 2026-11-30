import type { ChannelApi } from "../helix/helix.js";
import { IntegrationAuthError } from "../helix/helix.js";
import type { ChannelEvent } from "../channel-events/channel-events.js";
import { record } from "../http/http.js";
import {
  createIntegrationSocket,
  parseSocketMessage,
  type SocketFactory,
  type IntegrationSocket,
} from "../socket/socket.js";

/**
 * Creates one optional EventSub connection for all configured channels.
 * @param options Channel APIs, safe event callback, health callback, and transport seams.
 * @returns Idempotent start/stop with bounded retries, deduplication, and keepalive checks.
 */
export const createEventSub = (options: {
  channels: ReadonlyMap<string, ChannelApi>;
  onEvent: (event: ChannelEvent) => Promise<void>;
  state: (ready: boolean) => void;
  socket?: SocketFactory;
  now?: () => number;
  retryMs?: number;
  welcomeTimeoutMs?: number;
}) => {
  let stopped = true;
  let current: IntegrationSocket | undefined;
  let pending: IntegrationSocket | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  const ids = new Map<string, string>();
  const seen = new Map<string, number>();
  const now = options.now ?? Date.now;
  /**
   * Tears down unhealthy sockets and schedules a bounded reconnect.
   * @returns Nothing.
   */
  const fail = (): void => {
    clearTimeout(deadline);
    const sockets = [current, pending];
    current = pending = undefined;
    for (const socket of sockets) socket?.terminate();
    options.state(false);
    if (!stopped && !retry && attempts < 5) {
      attempts += 1;
      retry = setTimeout(
        () => {
          retry = undefined;
          open("wss://eventsub.wss.twitch.tv/ws", false);
        },
        (options.retryMs ?? 1000) * 2 ** (attempts - 1),
      );
    }
  };
  /**
   * Sets a deadline for the next keepalive, welcome, or event.
   * @param milliseconds Allowed silence interval.
   * @returns Nothing.
   */
  const arm = (milliseconds: number): void => {
    clearTimeout(deadline);
    deadline = setTimeout(fail, milliseconds);
  };
  /**
   * Opens an approved socket and handles Twitch's session protocol.
   * @param url Fixed endpoint or validated Twitch reconnect endpoint.
   * @param transfer Whether Twitch is transferring existing subscriptions.
   * @returns Nothing; failures update health and retry independently of chat.
   */
  const open = (url: string, transfer: boolean): void => {
    if (stopped) return;
    let socket: IntegrationSocket;
    try {
      socket = (options.socket ?? createIntegrationSocket)(url);
    } catch {
      fail();
      return;
    }
    if (transfer) pending = socket;
    else current = socket;
    let welcomed = false;
    let keepalive = 10000;
    arm(options.welcomeTimeoutMs ?? 10000);
    socket.on("error", () => {
      if (socket === current || socket === pending) fail();
    });
    socket.on("close", () => {
      if (socket === current || socket === pending) fail();
    });
    socket.on("message", (raw) => {
      void (async () => {
        if (stopped || (socket !== current && socket !== pending)) return;
        const message = parseSocketMessage(raw);
        const metadata = record(message.metadata);
        const payload = record(message.payload);
        if (metadata.message_type === "session_welcome" && !welcomed) {
          const session = record(payload.session);
          if (
            typeof session.id !== "string" ||
            !session.id ||
            session.id.length > 200 ||
            typeof session.keepalive_timeout_seconds !== "number" ||
            !Number.isInteger(session.keepalive_timeout_seconds) ||
            session.keepalive_timeout_seconds < 1 ||
            session.keepalive_timeout_seconds > 600
          )
            throw new Error("Invalid EventSub session.");
          welcomed = true;
          keepalive = session.keepalive_timeout_seconds * 1000 + 1000;
          if (transfer) {
            const old = current;
            current = socket;
            pending = undefined;
            old?.close();
          } else {
            await Promise.all(
              [...options.channels].map(async ([channel, api]) => {
                const id = await api.userId();
                if (!stopped && socket === current) {
                  ids.set(id, channel);
                  await api.subscribe(session.id as string);
                }
              }),
            );
          }
          if (stopped || socket !== current) return;
          options.state(true);
          arm(keepalive);
        } else if (metadata.message_type === "session_keepalive" && welcomed) {
          arm(keepalive);
        } else if (metadata.message_type === "session_reconnect" && welcomed && !pending) {
          const reconnect = record(payload.session).reconnect_url;
          if (typeof reconnect !== "string" || reconnect.length > 2048)
            throw new Error("Invalid EventSub reconnect URL.");
          const url = new URL(reconnect);
          if (
            url.protocol !== "wss:" ||
            url.hostname !== "eventsub.wss.twitch.tv" ||
            url.username ||
            url.password ||
            url.port ||
            url.hash ||
            !["/", "/ws"].includes(url.pathname)
          )
            throw new Error("Invalid EventSub reconnect.");
          open(reconnect, true);
        } else if (metadata.message_type === "notification" && welcomed) {
          arm(keepalive);
          const timestamp =
            typeof metadata.message_timestamp === "string"
              ? Date.parse(metadata.message_timestamp)
              : NaN;
          if (
            typeof metadata.message_id !== "string" ||
            !metadata.message_id ||
            metadata.message_id.length > 200 ||
            !Number.isFinite(timestamp) ||
            now() - timestamp > 600000 ||
            timestamp > now() + 30000
          )
            throw new Error("Invalid EventSub metadata.");
          for (const [id, expiry] of seen) if (expiry <= now()) seen.delete(id);
          if (seen.has(metadata.message_id)) return;
          if (seen.size >= 1000) seen.delete(seen.keys().next().value!);
          seen.set(metadata.message_id, now() + 600000);
          const subscription = record(payload.subscription);
          const event = record(payload.event);
          if (subscription.type !== "stream.online" && subscription.type !== "stream.offline")
            return;
          const channel = ids.get(String(event.broadcaster_user_id));
          if (
            channel &&
            record(subscription.condition).broadcaster_user_id === event.broadcaster_user_id
          )
            await options.onEvent({ channel, type: subscription.type });
        } else if (metadata.message_type === "revocation") {
          stopped = true;
          fail();
        } else throw new Error("Unexpected EventSub message.");
      })().catch((error: unknown) => {
        if (error instanceof IntegrationAuthError) stopped = true;
        if (socket === current || socket === pending) fail();
      });
    });
  };
  return {
    start: (): void => {
      if (!stopped) return;
      stopped = false;
      attempts = 0;
      open("wss://eventsub.wss.twitch.tv/ws", false);
    },
    stop: (): void => {
      stopped = true;
      clearTimeout(retry);
      retry = undefined;
      fail();
      seen.clear();
      ids.clear();
    },
  };
};
