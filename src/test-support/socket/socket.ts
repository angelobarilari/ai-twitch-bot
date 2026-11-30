import { EventEmitter } from "node:events";
import type { IntegrationSocket, SocketFactory } from "../../integrations/socket/socket.js";
/**
 * Creates controllable protocol sockets without any network connections.
 * @returns Socket factory and captured protocol messages and lifecycle events.
 */
export const createFakeSockets = () => {
  const sockets: Array<{
    socket: IntegrationSocket;
    events: EventEmitter;
    sent: Record<string, unknown>[];
    url: string;
    closed: boolean;
  }> = [];
  const factory: SocketFactory = (url) => {
    const events = new EventEmitter();
    const sent: Record<string, unknown>[] = [];
    const item = { socket: {} as IntegrationSocket, events, sent, url, closed: false };
    item.socket = {
      on: (event, callback) => events.on(event, callback),
      send: (data) => sent.push(JSON.parse(data)),
      close: () => {
        item.closed = true;
        events.emit("close");
      },
      terminate: () => {
        item.closed = true;
        events.emit("close");
      },
    };
    sockets.push(item);
    return item.socket;
  };
  return {
    factory,
    sockets,
    message: (index: number, value: object) =>
      sockets[index]!.events.emit("message", JSON.stringify(value)),
  };
};
