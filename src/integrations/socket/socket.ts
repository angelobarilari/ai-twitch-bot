import WebSocket from "ws";
import { record } from "../http/http.js";
export type IntegrationSocket = {
  on: (event: string, listener: (data: unknown) => void) => unknown;
  send: (data: string) => void;
  close: () => void;
  terminate: () => void;
};
export type SocketFactory = (url: string) => IntegrationSocket;
/**
 * Creates a bounded WebSocket without logging URLs, payloads, or credentials.
 * @param url Internally selected integration endpoint.
 * @returns Socket with bounded handshake and incoming payloads.
 */
export const createIntegrationSocket: SocketFactory = (url) =>
  new WebSocket(url, { maxPayload: 32768, handshakeTimeout: 5000 });
/**
 * Parses one bounded external protocol message.
 * @param data Text or buffer from WebSocket.
 * @returns Validated protocol record.
 * @throws If encoding, size, JSON, or shape is invalid.
 */
export const parseSocketMessage = (data: unknown): Record<string, unknown> => {
  if (!(typeof data === "string" || Buffer.isBuffer(data)) || Buffer.byteLength(data) > 32768)
    throw new Error("Invalid socket message.");
  return record(JSON.parse(data.toString()));
};
