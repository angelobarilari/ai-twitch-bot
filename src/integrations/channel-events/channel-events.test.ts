import assert from "node:assert/strict";
import test from "node:test";
import { createChannelEvents } from "./channel-events.js";
import { createObservability } from "../../observability/index.js";

test("welcomes and events are opt-in, deduplicated, bounded, scoped, and failure-isolated", async () => {
  const messages: string[] = [];
  let now = 0;
  let fail = false;
  const events = createChannelEvents({
    channel: "channel",
    telemetry: createObservability(() => {}),
    now: () => now,
    client: {
      say: async (_channel, message) => {
        if (fail) throw new Error("secret");
        messages.push(message);
      },
    },
  });
  await events.welcome("Viewer");
  await events.welcome("VIEWER");
  await events.welcome("@bad");
  assert.deepEqual(messages, ["Welcome, viewer!"]);
  await events.event({ channel: "other", type: "stream.online" });
  await events.event({ channel: "#channel", type: "stream.online" });
  await events.event({ channel: "channel", type: "stream.offline" });
  await events.event({ channel: "channel", type: "raid", username: "raider" });
  await events.event({ channel: "channel", type: "subscription", username: "subscriber" });
  await events.event({ channel: "channel", type: "subscription", username: "@bad" });
  await events.welcome("limited");
  assert.equal(messages.length, 5);
  now = 86400001;
  await events.welcome("Viewer");
  assert.equal(messages.length, 6);
  fail = true;
  await events.welcome("new_viewer");
  for (let i = 0; i < 1005; i++) await events.welcome(`user${i}`);
});
