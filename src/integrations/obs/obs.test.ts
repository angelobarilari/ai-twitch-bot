import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createObsStatus } from "./obs.js";
import { parseSocketMessage } from "../socket/socket.js";
import { createFakeSockets } from "../../test-support/socket/socket.js";

test("OBS authenticates and exposes GetStreamStatus only, terminating every transaction", async () => {
  for (const authenticate of [true, false]) {
    const fake = createFakeSockets();
    const read = createObsStatus({ port: 4455, password: "password", socket: fake.factory });
    const result = read();
    fake.message(0, {
      op: 0,
      d: { ...(authenticate ? { authentication: { salt: "salt", challenge: "challenge" } } : {}) },
    });
    const identify = fake.sockets[0]!.sent[0]!;
    assert.equal(identify.op, 1);
    if (authenticate) {
      const secret = createHash("sha256").update("passwordsalt").digest("base64");
      assert.equal(
        (identify.d as { authentication: string }).authentication,
        createHash("sha256")
          .update(secret + "challenge")
          .digest("base64"),
      );
    }
    fake.message(0, { op: 2, d: {} });
    assert.deepEqual(fake.sockets[0]!.sent[1], {
      op: 6,
      d: { requestType: "GetStreamStatus", requestId: "status" },
    });
    fake.message(0, {
      op: 7,
      d: {
        requestId: "status",
        requestType: "GetStreamStatus",
        requestStatus: { result: true },
        responseData: { outputActive: authenticate },
      },
    });
    assert.equal(await result, authenticate);
    assert.equal(fake.sockets[0]!.closed, true);
  }
  assert.deepEqual(parseSocketMessage(Buffer.from('{"op":0}')), { op: 0 });
  for (const raw of [null, [], "{", "x".repeat(33000)])
    assert.throws(() => parseSocketMessage(raw));
});

test("OBS isolates malformed handshakes, rejected requests, close, network and timeout failures", async () => {
  for (const mode of [
    "error",
    "close",
    "timeout",
    "bad-json",
    "bad-auth",
    "unexpected",
    "failed",
    "bad-active",
  ]) {
    const fake = createFakeSockets();
    const result = createObsStatus({
      port: 4455,
      password: "secret",
      socket: fake.factory,
      timeoutMs: 5,
    })();
    const rejected = assert.rejects(result, /unavailable/);
    if (mode === "error" || mode === "close") fake.sockets[0]!.events.emit(mode);
    else if (mode === "bad-json") fake.sockets[0]!.events.emit("message", "{");
    else if (mode === "bad-auth") fake.message(0, { op: 0, d: { authentication: { salt: 1 } } });
    else if (mode !== "timeout") {
      fake.message(0, { op: 0, d: {} });
      fake.message(0, { op: 2, d: {} });
      if (mode === "unexpected") fake.message(0, { op: 99, d: {} });
      else
        fake.message(0, {
          op: 7,
          d: {
            requestId: "status",
            requestType: "GetStreamStatus",
            requestStatus: { result: mode !== "failed" },
            responseData: { outputActive: "yes" },
          },
        });
    }
    await rejected;
  }
});
