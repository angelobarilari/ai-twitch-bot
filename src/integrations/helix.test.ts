import assert from "node:assert/strict";
import test from "node:test";
import { createChannelApi } from "./helix.js";

test("Helix queries are channel-bound, read-only, deadline-limited and validate Twitch responses", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let data: unknown = [];
  let status = 200;
  const api = createChannelApi({
    channel: "channel",
    clientId: "client",
    token: "secret",
    now: () => Date.parse("2026-01-01T01:01:01Z"),
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json({ data }, { status });
    },
  });
  assert.equal(await api.uptime(), null);
  data = [{ user_login: "channel", started_at: "2026-01-01T00:00:00Z" }];
  assert.equal(await api.uptime(), 3661);
  for (const invalid of [
    [{ user_login: "other", started_at: "2026-01-01" }],
    [{ user_login: "channel", started_at: "2027-01-01" }],
    [{ user_login: "channel" }],
    null,
    Array(11).fill({}),
  ]) {
    data = invalid;
    await assert.rejects(api.uptime());
  }
  data = [{ id: "123", login: "channel" }];
  assert.equal(await api.userId(), "123");
  assert.equal(await api.userId(), "123");
  data = [{ broadcaster_id: "123", id: "safeClip" }];
  assert.deepEqual(await api.clips(), ["https://clips.twitch.tv/safeClip"]);
  data = [{ broadcaster_id: "999", id: "bad/url" }];
  await assert.rejects(api.clips());
  data = [];
  assert.deepEqual(await api.clips(), []);
  await api.subscribe("session");
  const subscriptions = calls.filter((call) => call.init?.method === "POST");
  assert.equal(subscriptions.length, 2);
  assert.equal(
    JSON.parse(subscriptions[0]!.init!.body as string).condition.broadcaster_user_id,
    "123",
  );
  assert(
    calls.every(
      (call) =>
        call.url.startsWith("https://api.twitch.tv/helix/") &&
        call.init?.redirect === "error" &&
        call.init.signal,
    ),
  );
  status = 401;
  await assert.rejects(api.uptime(), /authorization/);
  const badIdentity = createChannelApi({
    channel: "channel",
    clientId: "client",
    token: "secret",
    fetch: async () => Response.json({ data: [{ id: "abc", login: "other" }] }),
  });
  await assert.rejects(badIdentity.userId());
  await assert.rejects(
    createChannelApi({
      channel: "channel",
      clientId: "client",
      token: "secret",
      fetch: async () => {
        throw new Error("network");
      },
    }).uptime(),
  );
});
