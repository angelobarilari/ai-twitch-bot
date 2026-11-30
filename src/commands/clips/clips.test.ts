import assert from "node:assert/strict";
import test from "node:test";
import { createClipsCommand } from "./index.js";
import type { ChannelApi } from "../../integrations/helix/helix.js";

test("clips lists existing safe links and isolates invalid usage, empty results and failure", async () => {
  let value = ["https://clips.twitch.tv/One", "https://clips.twitch.tv/Two"];
  let fail = false;
  const api: ChannelApi = {
    userId: async () => "1",
    subscribe: async () => {},
    uptime: async () => null,
    clips: async () => {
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
  await createClipsCommand()(context);
  await createClipsCommand(api)({ ...context, args: ["bad"] });
  await createClipsCommand(api)(context);
  value = [];
  await createClipsCommand(api)(context);
  fail = true;
  await createClipsCommand(api)(context);
  assert.deepEqual(replies, [
    "Twitch API integration is disabled.",
    "Usage: !clips",
    "https://clips.twitch.tv/One",
    "https://clips.twitch.tv/Two",
    "There are no clips for this channel.",
    "Channel clips are temporarily unavailable.",
  ]);
});
