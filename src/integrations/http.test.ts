import assert from "node:assert/strict";
import test from "node:test";
import { readIntegrationJson, record } from "./http.js";

test("integration JSON is bounded, cancellable and validated independently of the transport", async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(await readIntegrationJson(Response.json({ data: [] }), signal), { data: [] });
  assert.equal(record({ ok: true }).ok, true);
  for (const value of [null, [], "text", 1]) assert.throws(() => record(value));
  for (const response of [
    new Response(null, { status: 204 }),
    new Response("bad"),
    Response.json({}, { status: 401 }),
    new Response("{", { headers: { "content-type": "application/json" } }),
    Response.json("x".repeat(33000)),
  ])
    await assert.rejects(readIntegrationJson(response, signal));
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(readIntegrationJson(Response.json({}), aborted.signal));
  const controller = new AbortController();
  let pull = 0;
  const response = new Response(
    new ReadableStream({
      pull(stream) {
        if (++pull === 1) stream.enqueue(new TextEncoder().encode("{"));
        else controller.abort();
      },
    }),
    { headers: { "content-type": "application/json" } },
  );
  await assert.rejects(readIntegrationJson(response, controller.signal));
});
