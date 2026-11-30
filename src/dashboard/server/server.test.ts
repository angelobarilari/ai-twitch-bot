import assert from "node:assert/strict";
import test from "node:test";
import { request as httpRequest } from "node:http";
import { createDashboard } from "./server.js";
import { createApp } from "../../app/app.js";
import {
  createFakeTwitch,
  createFakeProvider,
  createMemoryStore,
  createTestConfig,
} from "../../test-support/fakes/fakes.js";
import { createObservability } from "../../observability/index.js";

test("local dashboard authenticates, projects safe state, and moderates only the selected channel", async () => {
  const token = "a".repeat(32);
  const config = createTestConfig();
  const telemetry = createObservability(() => {});
  const first = createApp({
    config,
    client: createFakeTwitch().client,
    aiState: createMemoryStore(true),
    language: createMemoryStore("auto"),
    provider: createFakeProvider().provider,
    telemetry,
  });
  const second = createApp({
    config: { ...config, channel: "second" },
    client: createFakeTwitch().client,
    aiState: createMemoryStore(false),
    language: createMemoryStore("English"),
    telemetry,
  });
  const dashboard = createDashboard({
    port: 0,
    token,
    actorId: "123",
    channels: new Map([
      ["test_channel", first],
      ["second", second],
    ]),
    obsStatus: async () => true,
  });
  await dashboard.start();
  const address = dashboard.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const request = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json", origin: base }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    for (const path of ["/", "/app.js", "/style.css"]) {
      const response = await request(path);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
      assert(!(await response.text()).includes(token));
    }
    assert.equal((await request("/api/state", undefined, { authorization: "" })).status, 401);
    assert.equal(
      (await request("/api/state", undefined, { origin: "https://evil.example" })).status,
      403,
    );
    const hostileHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const outgoing = httpRequest(
        base + "/api/state",
        { headers: { host: "evil.example", authorization: `Bearer ${token}` } },
        (incoming) => {
          incoming.resume();
          resolve(incoming.statusCode);
        },
      );
      outgoing.on("error", reject);
      outgoing.end();
    });
    assert.equal(hostileHostStatus, 403);
    const state = await (await request("/api/state")).text();
    for (const secret of [config.apiKey, config.token, token, "question text"])
      assert(!state.includes(secret));
    assert.equal(JSON.parse(state).length, 2);
    assert.deepEqual(await (await request("/api/obs")).json(), { active: true });
    const change = (body: object) => request("/api/memory", { channel: "test_channel", ...body });
    assert.equal((await change({ action: "on" })).status, 200);
    assert.equal(
      (await change({ action: "add", id: "topic", text: "Stream starts Monday", ttlMinutes: 60 }))
        .status,
      200,
    );
    assert.equal(first.memory.list("test_channel")[0]!.createdBy, "123");
    assert.equal(second.memory.enabled(), false);
    assert.equal(
      (await change({ action: "edit", id: "topic", text: "Stream starts Tuesday", ttlMinutes: 30 }))
        .status,
      200,
    );
    assert.equal(first.memory.list("test_channel")[0]!.text, "Stream starts Tuesday");
    assert.equal((await change({ action: "remove", id: "topic" })).status, 200);
    assert.equal((await change({ action: "off" })).status, 200);
    assert.equal((await request("/api/queue/clear", { channel: "test_channel" })).status, 200);
    assert.equal(
      (await request("/api/queue/clear", { channel: "test_channel", extra: true })).status,
      400,
    );
    assert.equal((await request("/api/memory", { channel: "other", action: "on" })).status, 400);
    for (const body of [
      { action: "unknown" },
      { action: "on", extra: true },
      { action: "remove" },
      { action: "add", id: "key", text: 1, ttlMinutes: 10 },
      { action: "on", id: "extra" },
    ])
      assert.equal((await change(body)).status, 400);
    assert.equal(
      (await request("/api/memory", { channel: "test_channel", action: "on" }, { origin: "" }))
        .status,
      403,
    );
    assert.equal(
      (
        await request(
          "/api/memory",
          { channel: "test_channel", action: "on" },
          { "content-type": "text/plain" },
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await request("/api/memory", {
          channel: "test_channel",
          action: "on",
          text: "x".repeat(5000),
        })
      ).status,
      400,
    );
    assert.equal((await request("/unknown")).status, 404);
    assert.equal((await request("/api/state", {})).status, 404);
    for (let i = 0; i < 125; i++) await request("/api/state");
    assert.equal((await request("/api/state")).status, 429);
  } finally {
    await dashboard.stop();
    await first.shutdown();
    await second.shutdown();
  }
});

test("dashboard isolates unavailable OBS and failed persistence", async () => {
  for (const obsStatus of [
    undefined,
    async (): Promise<boolean> => {
      throw new Error("password");
    },
  ]) {
    const dashboard = createDashboard({
      port: 0,
      token: "secret",
      actorId: "123",
      channels: new Map(),
      obsStatus,
    });
    await dashboard.start();
    const address = dashboard.address();
    assert(address && typeof address === "object");
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/obs`, {
        headers: { authorization: "Bearer secret" },
      });
      assert.equal(response.status, obsStatus ? 400 : 503);
      assert.equal(await response.text(), "{}");
    } finally {
      await dashboard.stop();
    }
  }
});
