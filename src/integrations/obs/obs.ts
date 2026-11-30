import { createHash } from "node:crypto";
import {
  createIntegrationSocket,
  parseSocketMessage,
  type SocketFactory,
} from "../socket/socket.js";
import { record } from "../http/http.js";

/**
 * Reads OBS streaming state through the sole allowlisted request, GetStreamStatus.
 * @param options Loopback port, operator password, socket fake, and deadline.
 * @returns Bounded streaming status; never exposes arbitrary OBS requests.
 */
export const createObsStatus =
  (options: { port: number; password: string; socket?: SocketFactory; timeoutMs?: number }) =>
  (): Promise<boolean> =>
    new Promise((resolve, reject) => {
      const socket = (options.socket ?? createIntegrationSocket)(`ws://127.0.0.1:${options.port}`);
      let settled = false;
      let identified = false;
      let requested = false;
      /**
       * Settles one OBS transaction and closes its socket.
       * @param value Validated stream state or undefined on failure.
       * @returns Nothing.
       */
      const finish = (value?: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.terminate();
        if (value === undefined) reject(new Error("OBS status unavailable."));
        else resolve(value);
      };
      const timer = setTimeout(() => finish(), options.timeoutMs ?? 5000);
      socket.on("error", () => finish());
      socket.on("close", () => finish());
      socket.on("message", (raw) => {
        try {
          const message = parseSocketMessage(raw);
          const data = record(message.d);
          if (message.op === 0 && !identified) {
            identified = true;
            let authentication: string | undefined;
            if (data.authentication !== undefined) {
              const auth = record(data.authentication);
              if (
                typeof auth.salt !== "string" ||
                typeof auth.challenge !== "string" ||
                auth.salt.length > 200 ||
                auth.challenge.length > 200
              )
                throw new Error("Invalid OBS challenge.");
              const secret = createHash("sha256")
                .update(options.password + auth.salt)
                .digest("base64");
              authentication = createHash("sha256")
                .update(secret + auth.challenge)
                .digest("base64");
            }
            socket.send(
              JSON.stringify({
                op: 1,
                d: {
                  rpcVersion: 1,
                  eventSubscriptions: 0,
                  ...(authentication ? { authentication } : {}),
                },
              }),
            );
          } else if (message.op === 2 && identified && !requested) {
            requested = true;
            socket.send(
              JSON.stringify({ op: 6, d: { requestType: "GetStreamStatus", requestId: "status" } }),
            );
          } else if (message.op === 7 && requested) {
            if (
              data.requestId !== "status" ||
              data.requestType !== "GetStreamStatus" ||
              record(data.requestStatus).result !== true
            )
              throw new Error("OBS request failed.");
            const active = record(data.responseData).outputActive;
            if (typeof active !== "boolean") throw new Error("Invalid OBS state.");
            finish(active);
          } else throw new Error("Unexpected OBS message.");
        } catch {
          finish();
        }
      });
    });
