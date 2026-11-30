import assert from "node:assert/strict";
import test from "node:test";

const restoreEnv = (snapshot: Record<string, string | undefined>): void => {
  for (const key of Object.keys(process.env)) {
    const value = snapshot[key];
    if (typeof value === "undefined") delete process.env[key];
    else process.env[key] = value;
  }
};

test("loadConfig accepts valid environment values", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "#channel";
  process.env.GEMINI_API_KEY = "abc123";
  process.env.GEMINI_MODEL = "gemini-2.5-flash";
  process.env.GEMINI_LANGUAGE = "English";
  process.env.COMMAND_COOLDOWN_SECONDS = "15";
  process.env.USER_COOLDOWN_SECONDS = "30";
  process.env.MAX_QUESTION_LENGTH = "300";
  process.env.MAX_ANSWER_LENGTH = "420";
  process.env.MAX_PENDING_QUESTIONS = "7";

  try {
    const { loadConfig } = await import("./config.js");
    const config = loadConfig();
    assert.equal(config.channel, "channel");
    assert.equal(config.language, "English");
    assert.equal(config.commandCooldownMs, 15000);
    assert.equal(config.userCooldownMs, 30000);
    assert.equal(config.maxQuestionLength, 300);
    assert.equal(config.maxAnswerLength, 420);
    assert.equal(config.maxPendingQuestions, 7);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig rejects missing required environment variables", async () => {
  const snapshot = { ...process.env };
  delete process.env.TWITCH_BOT_USERNAME;

  try {
    const { loadConfig } = await import("./config.js");
    assert.throws(() => loadConfig(), /TWITCH_BOT_USERNAME/);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig defaults response language to auto-detect", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "#channel";
  process.env.GEMINI_API_KEY = "abc123";
  delete process.env.GEMINI_LANGUAGE;

  try {
    const { loadConfig } = await import("./config.js");
    assert.equal(loadConfig().language, "auto");
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig defaults the pending question limit", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "#channel";
  process.env.GEMINI_API_KEY = "abc123";
  delete process.env.MAX_PENDING_QUESTIONS;

  try {
    const { loadConfig } = await import("./config.js");
    assert.equal(loadConfig().maxPendingQuestions, 5);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig treats whitespace-only numeric values as unset", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "#channel";
  process.env.GEMINI_API_KEY = "abc123";
  process.env.COMMAND_COOLDOWN_SECONDS = "   ";
  process.env.USER_COOLDOWN_SECONDS = "\t";
  process.env.MAX_PENDING_QUESTIONS = "\n";

  try {
    const { loadConfig } = await import("./config.js");
    assert.equal(loadConfig().commandCooldownMs, 15000);
    assert.equal(loadConfig().userCooldownMs, 30000);
    assert.equal(loadConfig().maxPendingQuestions, 5);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig rejects invalid numeric values", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "#channel";
  process.env.GEMINI_API_KEY = "abc123";
  process.env.COMMAND_COOLDOWN_SECONDS = "bad";

  try {
    const { loadConfig } = await import("./config.js");
    assert.throws(() => loadConfig(), /COMMAND_COOLDOWN_SECONDS/);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig rejects a non-integer pending question limit", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "#channel";
  process.env.GEMINI_API_KEY = "abc123";
  process.env.MAX_PENDING_QUESTIONS = "1.5";

  try {
    const { loadConfig } = await import("./config.js");
    assert.throws(() => loadConfig(), /MAX_PENDING_QUESTIONS/);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig rejects operational question, answer, and queue limits above their maxima", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "channel";
  process.env.GEMINI_API_KEY = "abc123";

  try {
    const { loadConfig } = await import("./config.js");

    process.env.MAX_QUESTION_LENGTH = "501";
    assert.throws(() => loadConfig(), /MAX_QUESTION_LENGTH/);

    process.env.MAX_QUESTION_LENGTH = "500";
    process.env.MAX_ANSWER_LENGTH = "2001";
    assert.throws(() => loadConfig(), /MAX_ANSWER_LENGTH/);

    process.env.MAX_ANSWER_LENGTH = "2000";
    process.env.MAX_PENDING_QUESTIONS = "101";
    assert.throws(() => loadConfig(), /MAX_PENDING_QUESTIONS/);

    process.env.MAX_PENDING_QUESTIONS = "100";
    assert.equal(loadConfig().maxPendingQuestions, 100);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig rejects malformed credentials, model names, and response languages", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "invalid-name";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "channel";
  process.env.GEMINI_API_KEY = "abc123";

  try {
    const { loadConfig } = await import("./config.js");
    assert.throws(() => loadConfig(), /TWITCH_BOT_USERNAME/);

    process.env.TWITCH_BOT_USERNAME = "bot";
    process.env.TWITCH_OAUTH_TOKEN = "token";
    assert.throws(() => loadConfig(), /TWITCH_OAUTH_TOKEN/);

    process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
    process.env.GEMINI_MODEL = "models/gemini";
    assert.throws(() => loadConfig(), /GEMINI_MODEL/);

    process.env.GEMINI_MODEL = "gemini-2.5-flash";
    process.env.GEMINI_LANGUAGE = "English;drop";
    assert.throws(() => loadConfig(), /GEMINI_LANGUAGE/);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig rejects retry settings that exceed the question timeout", async () => {
  const snapshot = { ...process.env };
  process.env.TWITCH_BOT_USERNAME = "bot";
  process.env.TWITCH_OAUTH_TOKEN = "oauth:token";
  process.env.TWITCH_CHANNEL = "channel";
  process.env.GEMINI_API_KEY = "abc123";
  process.env.GEMINI_TIMEOUT_MS = "100";
  process.env.GEMINI_MAX_RETRIES = "2";
  process.env.GEMINI_RETRY_BASE_DELAY_MS = "10";
  process.env.QUESTION_TIMEOUT_MS = "500";

  try {
    const { loadConfig } = await import("./config.js");
    assert.throws(() => loadConfig(), /QUESTION_TIMEOUT_MS/);

    process.env.QUESTION_TIMEOUT_MS = "700";
    process.env.GEMINI_MAX_RETRIES = "0";
    assert.equal(loadConfig().geminiMaxRetries, 0);
  } finally {
    restoreEnv(snapshot);
  }
});

test("loadConfig validates question access and bounded abuse settings", async () => {
  const { withTestEnvironment } =
    await import("../test-support/with-test-environment/with-test-environment.js");
  await withTestEnvironment({}, async () => {
    const { loadConfig } = await import("./config.js");
    assert.equal(loadConfig().questionAccess, "everyone");
    const cases = {
      QUESTION_ACCESS: "admin",
      QUESTION_WINDOW_MS: "0",
      MAX_QUESTIONS_PER_WINDOW: "101",
      ABUSE_PENALTY_MS: "-1",
      ABUSE_BAN_MS: "Infinity",
      ABUSE_MAX_STRIKES: "21",
    };
    for (const [name, value] of Object.entries(cases)) {
      const previous = process.env[name];
      process.env[name] = value;
      try {
        assert.throws(() => loadConfig(), new RegExp(name));
      } finally {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
      }
    }
  });
});
