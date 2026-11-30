import { createServer, type IncomingMessage } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { dashboardHtml, dashboardCss, dashboardJs } from "../view/view.js";
import { record } from "../../integrations/http/http.js";
import type { createApp } from "../../app/app.js";

export type DashboardChannel = Pick<
  ReturnType<typeof createApp>,
  "snapshot" | "memory" | "context" | "queue" | "telemetry"
>;
/**
 * Reads a small local mutation body without allowing arbitrary paths or payload sizes.
 * @param request Incoming HTTP request.
 * @returns Parsed JSON record.
 * @throws If the body is malformed, oversized, or not JSON.
 */
const readBody = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  if (request.headers["content-type"] !== "application/json") throw new Error("JSON required.");
  let body = "";
  for await (const chunk of request) {
    body += chunk.toString();
    if (Buffer.byteLength(body) > 4096) throw new Error("Body too large.");
  }
  return record(JSON.parse(body));
};
/**
 * Creates an authenticated loopback dashboard with explicit state projections and mutations.
 * @param options Configured port/token/actor, channel-scoped operations, and optional OBS read.
 * @returns Start, stop, and address operations; importing never opens a listener.
 */
export const createDashboard = (options: {
  port: number;
  token: string;
  actorId: string;
  channels: ReadonlyMap<string, DashboardChannel>;
  obsStatus?: () => Promise<boolean>;
}) => {
  let count = 0;
  let windowAt = Date.now();
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    response.setHeader("Referrer-Policy", "no-referrer");
    void (async () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : options.port;
      const host = `127.0.0.1:${port}`;
      if (
        request.headers.host !== host ||
        (request.headers.origin && request.headers.origin !== `http://${host}`)
      ) {
        response.writeHead(403).end();
        return;
      }
      const path = request.url;
      const assets: Record<string, [string, string]> = {
        "/": ["text/html", dashboardHtml],
        "/app.js": ["text/javascript", dashboardJs],
        "/style.css": ["text/css", dashboardCss],
      };
      if (request.method === "GET" && path && assets[path]) {
        const [type, body] = assets[path];
        response.writeHead(200, { "Content-Type": `${type}; charset=utf-8` }).end(body);
        return;
      }
      if (Date.now() - windowAt >= 60000) {
        windowAt = Date.now();
        count = 0;
      }
      if (++count > 120) {
        response.writeHead(429).end();
        return;
      }
      const expected = Buffer.from(`Bearer ${options.token}`);
      const actual = Buffer.from(request.headers.authorization ?? "");
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        response.writeHead(401).end();
        return;
      }
      response.setHeader("Content-Type", "application/json");
      if (request.method === "GET" && path === "/api/state") {
        response.end(
          JSON.stringify([...options.channels.values()].map((channel) => channel.snapshot())),
        );
        return;
      }
      if (request.method === "GET" && path === "/api/obs") {
        if (!options.obsStatus) {
          response.writeHead(503).end("{}");
          return;
        }
        response.end(JSON.stringify({ active: await options.obsStatus() }));
        return;
      }
      if (request.method !== "POST" || !["/api/memory", "/api/queue/clear"].includes(path ?? "")) {
        response.writeHead(404).end("{}");
        return;
      }
      if (request.headers.origin !== `http://${host}`) {
        response.writeHead(403).end("{}");
        return;
      }
      const body = await readBody(request);
      const channel =
        typeof body.channel === "string" ? options.channels.get(body.channel) : undefined;
      if (!channel) throw new Error("Unknown channel.");
      if (path === "/api/queue/clear") {
        if (Object.keys(body).length !== 1) throw new Error("Unexpected fields.");
        response.end(JSON.stringify({ count: await channel.queue.clear() }));
        return;
      }
      const action = body.action;
      const keys = Object.keys(body);
      if (action === "on" || action === "off") {
        if (keys.length !== 2) throw new Error("Unexpected fields.");
      } else if (action === "remove") {
        if (keys.length !== 3 || typeof body.id !== "string") throw new Error("Invalid key.");
      } else if (action === "add" || action === "edit") {
        if (
          keys.length !== 5 ||
          typeof body.id !== "string" ||
          typeof body.text !== "string" ||
          typeof body.ttlMinutes !== "number"
        )
          throw new Error("Invalid fact.");
      } else throw new Error("Invalid memory action.");
      channel.memory.change(
        body.channel as string,
        options.actorId,
        action,
        body.id as string | undefined,
        body.text as string | undefined,
        body.ttlMinutes as number | undefined,
      );
      channel.context.clearAll();
      channel.telemetry.info("memory.changed", {
        outcome: "success",
        actorId: options.actorId,
        action,
      });
      response.end("{}");
    })().catch(() => {
      if (!response.headersSent) response.writeHead(400, { "Content-Type": "application/json" });
      response.end("{}");
    });
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.timeout = 5000;
  server.maxHeadersCount = 30;
  return {
    start: (): Promise<void> =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(options.port, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve();
        });
      }),
    stop: (): Promise<void> =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
    address: () => server.address(),
  };
};
