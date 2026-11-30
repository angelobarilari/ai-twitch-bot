import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { dashboardJs } from "./view.js";
import { createDeferred } from "../../test-support/fakes/fakes.js";

test("dashboard UI connects, renders untrusted facts as text, moderates and prevents late responses after logout", async () => {
  class Element {
    value = "";
    textContent = "";
    hidden = false;
    className = "";
    type = "";
    children: Element[] = [];
    onclick?: () => void;
    onchange?: () => void;
    onsubmit?: (event: { preventDefault: () => void }) => void;
    append = (...children: Element[]) => {
      this.children.push(...children);
      if (!this.value && children[0]?.value) this.value = children[0].value;
    };
    replaceChildren = () => {
      this.children = [];
      this.value = "";
    };
  }
  const elements = new Map<string, Element>();
  const get = (id: string): Element => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id)!;
  };
  get("workspace").hidden = true;
  get("token").value = "operator-token";
  get("action").value = "add";
  get("key").value = "topic";
  get("ttl").value = "10";
  get("text").value = "A safe fact";
  const states = [
    {
      channel: "channel",
      aiEnabled: true,
      provider: "gemini",
      mode: "concise",
      language: "auto",
      queue: { active: false, waiting: 2 },
      health: { twitch: "ready", gemini: "ready" },
      memoryEnabled: true,
      facts: [{ id: "topic", text: "<img src=x onerror=alert(1)>", expiresAt: 9999999999999 }],
    },
  ];
  const requests: Array<{ path: string; body?: string }> = [];
  let interval: (() => void) | undefined;
  let delayed: ReturnType<typeof createDeferred<unknown>> | undefined;
  const document = { hidden: false, getElementById: get, createElement: () => new Element() };
  runInNewContext(dashboardJs, {
    document,
    AbortSignal,
    Date,
    confirm: () => true,
    setInterval: (callback: () => void) => {
      interval = callback;
    },
    fetch: async (path: string, init: { body?: string; headers: { Authorization: string } }) => {
      assert.equal(init.headers.Authorization, "Bearer operator-token");
      requests.push({ path, body: init.body });
      if (delayed) return delayed.promise;
      return {
        ok: true,
        json: async () =>
          path === "/api/state" ? states : path === "/api/obs" ? { active: true } : { count: 2 },
      };
    },
  });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  get("login").onsubmit!({ preventDefault: () => {} });
  await flush();
  assert.equal(get("workspace").hidden, false);
  assert.equal(get("login").hidden, true);
  assert.equal(get("facts").children[0]!.children[1]!.textContent, states[0]!.facts[0]!.text);
  get("memory-form").onsubmit!({ preventDefault: () => {} });
  await flush();
  assert.equal(
    JSON.parse(requests.find((request) => request.path === "/api/memory")!.body!).ttlMinutes,
    10,
  );
  get("facts").children[0]!.children[4]!.onclick!();
  await flush();
  for (const id of ["enable", "disable", "clear", "obs"]) {
    get(id).onclick!();
    await flush();
  }
  assert.equal(get("feedback").textContent, "OBS is streaming.");
  get("channel").onchange!();
  interval!();
  await flush();
  states[0]!.queue.active = true;
  states[0]!.aiEnabled = false;
  states[0]!.memoryEnabled = false;
  get("refresh").onclick!();
  await flush();
  assert.equal(get("ai").textContent, "Disabled");
  delayed = createDeferred();
  get("refresh").onclick!();
  get("logout").onclick!();
  delayed.resolve({ ok: true, json: async () => states });
  await flush();
  assert.equal(get("workspace").hidden, true);
  assert.equal(get("facts").children.length, 0);
});
