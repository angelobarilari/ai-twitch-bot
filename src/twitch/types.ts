import type { MessageHandler } from "../types/commands.js";
import type { ChannelEvent } from "../integrations/channel-events/channel-events.js";

export type ChatTransport = {
  say: (channel: string, message: string) => Promise<unknown>;
};

export type TwitchClient = ChatTransport & {
  onChannelEvent?: (listener: (event: ChannelEvent) => void) => void;
  connect: () => Promise<unknown>;
  disconnect: () => Promise<unknown>;
  onConnected: (listener: () => void) => void;
  onReconnect: (listener: () => void) => void;
  onDisconnected: (listener: () => void) => void;
  onMessage: (listener: MessageHandler) => void;
};
