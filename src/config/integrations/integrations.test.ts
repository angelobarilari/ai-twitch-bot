import assert from "node:assert/strict";
import test from "node:test";
import { loadIntegrations } from "./integrations.js";
import { loadConfig } from "../validate/validate.js";
import { configuredSecrets } from "../secrets/secrets.js";

test("optional integrations default off and validate all opt-in boundaries", () => {
  const defaults = loadIntegrations({}, "primary");
  assert.deepEqual(defaults.channels, ["primary"]);
  assert.equal(defaults.provider, "gemini");
  assert.equal(defaults.helix, undefined);
  const env = {
    TWITCH_API_ENABLED: "true",
    TWITCH_CLIENT_ID: "client123",
    TWITCH_API_TOKEN: "token123",
    CHANNEL_EVENTS_ENABLED: "true",
    TWITCH_EVENTSUB_ENABLED: "true",
    OBS_ENABLED: "true",
    OBS_PASSWORD: "secret",
    DASHBOARD_ENABLED: "true",
    DASHBOARD_TOKEN: "a".repeat(32),
    DASHBOARD_ACTOR_ID: "123",
    TWITCH_CHANNELS: "#SECOND,primary,second",
    AI_PROVIDER: "openai",
  };
  const loaded = loadIntegrations(env, "primary");
  assert.deepEqual(loaded.channels, ["primary", "second"]);
  assert.equal(loaded.obs?.port, 4455);
  assert.equal(loaded.dashboardPort, 3210);
  assert.equal(loaded.providerModel, "gpt-4.1-mini");
  assert.equal(loadIntegrations({ AI_PROVIDER: "anthropic" }, "p").provider, "anthropic");
  for (const invalid of [
    { OBS_ENABLED: "yes" },
    { OBS_ENABLED: "true" },
    { OBS_ENABLED: "true", OBS_PASSWORD: "x", OBS_PORT: "65536" },
    { AI_PROVIDER: "unknown" },
    { AI_MODEL: "bad/model" },
    { TWITCH_CHANNELS: "" },
    { TWITCH_CHANNELS: "bad-name" },
    { TWITCH_CHANNELS: Array.from({ length: 11 }, (_, i) => `c${i}`).join(",") },
    { TWITCH_API_ENABLED: "true" },
    { TWITCH_EVENTSUB_ENABLED: "true" },
    { DASHBOARD_ENABLED: "true" },
    { ...env, TWITCH_CHANNELS: "a,b,c,d,e,f" },
    { ...env, DASHBOARD_ACTOR_ID: "0" },
    { ...env, DASHBOARD_PORT: "NaN" },
  ])
    assert.throws(() => loadIntegrations(invalid, "primary"));
  const base = {
    TWITCH_BOT_USERNAME: "bot",
    TWITCH_CHANNEL: "primary",
    TWITCH_OAUTH_TOKEN: "oauth:chat",
    AI_PROVIDER: "openai",
    OPENAI_API_KEY: "openai-secret",
  };
  assert.equal(loadConfig(base).apiKey, "openai-secret");
  assert.equal(
    loadConfig({ ...base, AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "anthropic-secret" }).apiKey,
    "anthropic-secret",
  );
  assert.throws(() => loadConfig({ ...base, OPENAI_API_KEY: "" }), /OPENAI_API_KEY/);
  assert.deepEqual(configuredSecrets({ apiKey: "key", token: "chat", integrations: loaded }), [
    "key",
    "chat",
    "token123",
    "a".repeat(32),
    "secret",
  ]);
});
