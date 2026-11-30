import assert from "node:assert/strict";
import test from "node:test";
import { createUptimeCommand } from "./index.js";
import type { ChannelApi } from "../../integrations/helix/helix.js";

test("uptime validates usage, disabled integration, live/offline streams and API failure", async () => {
  let value: number | null = 3661;
  let fail = false;
  const api: ChannelApi = {
    userId: async () => "1",
    subscribe: async () => {},
    clips: async () => [],
    uptime: async () => {
      if (fail) throw new Error("secret");
      return value;
    },
  };
  const replies: string[] = [];
  const context = {
    channel: "channel",
    tags: {},
    args: [] as string[],
    text: "",
    reply: async (message: string) => {
      replies.push(message);
    },
  };
  await createUptimeCommand()(context);
  await createUptimeCommand(api)({ ...context, args: ["bad"] });
  await createUptimeCommand(api)(context);
  value = null;
  await createUptimeCommand(api)(context);
  fail = true;
  await createUptimeCommand(api)(context);
  assert.deepEqual(replies, [
    "Twitch API integration is disabled.",
    "Usage: !uptime",
    "Stream uptime: 1h 1m 1s.",
    "The channel is offline.",
    "Stream uptime is temporarily unavailable.",
  ]);
});
