import assert from "node:assert/strict";
import test from "node:test";
import { createObsCommand } from "./index.js";

test("OBS command checks permissions, usage, opt-in and read failures", async () => {
  const replies: string[] = [];
  const context = {
    channel: "channel",
    tags: { username: "moderator", "user-id": "12", mod: true, badges: { moderator: "1" } },
    args: [] as string[],
    text: "",
    reply: async (message: string) => {
      replies.push(message);
    },
  };
  await createObsCommand()({ ...context, tags: {} });
  await createObsCommand()({ ...context, args: ["StartStream"] });
  await createObsCommand()(context);
  await createObsCommand(async () => true)(context);
  await createObsCommand(async () => false)(context);
  await createObsCommand(async () => {
    throw new Error("password");
  })(context);
  assert.deepEqual(replies, [
    "Only moderators and the broadcaster can use this command.",
    "Usage: !obs",
    "OBS integration is disabled.",
    "OBS is streaming.",
    "OBS is not streaming.",
    "OBS status is temporarily unavailable.",
  ]);
});
