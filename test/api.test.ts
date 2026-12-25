import { test } from "node:test";
import assert from "node:assert/strict";
import { Api, NotConnected, type SessionStore } from "../src/lib/api.js";
import type { Fetch, Session } from "../src/lib/oauth.js";

const session: Session = { server: "https://c.org", clientId: "cid", access: "at1", refresh: "rt1", expiresAt: 10_000_000 };

function memoryStore(initial: Session | undefined): SessionStore & { peek: () => Session | undefined } {
  let s = initial;
  return { load: async () => s, save: async (n) => void (s = n), clear: async () => void (s = undefined), peek: () => s };
}

type Call = { url: string; headers: Record<string, string>; body: RequestInit["body"] };

function fake(handler: (path: string, init: RequestInit) => [status: number, body?: unknown]) {
  const calls: Call[] = [];
  const fetchFn: Fetch = async (url, init = {}) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: init.body });
    const [status, body] = handler(new URL(url).pathname, init);
    return new Response(body === undefined ? "" : JSON.stringify(body), { status });
  };
  return { calls, fetchFn };
}

/** The i-th recorded call, which the test expects to exist. */
function at(calls: Call[], i: number): Call {
  const c = calls[i];
  if (!c) throw new Error(`there is no call ${i}`);
  return c;
}

const tokenOk: [number, unknown] = [200, { access_token: "at2", refresh_token: "rt2", expires_in: 3600 }];

test("calls send the access token", async () => {
  const birds = { tag: "birds", questions: 3, open_questions: 0, docs: 1, paused: false };
  const { calls, fetchFn } = fake(() => [200, [birds]]);
  const api = new Api({ store: memoryStore(session), fetchFn, now: () => 0 });
  assert.deepEqual(await api.tags(), [birds]);
  assert.equal(at(calls, 0).url, "https://c.org/api/v1/tags");
  assert.equal(at(calls, 0).headers.Authorization, "Bearer at1");
});

test("an expiring token is refreshed first and the new session saved", async () => {
  const store = memoryStore({ ...session, expiresAt: 30_000 });
  const { calls, fetchFn } = fake((path) => (path === "/oauth/token" ? tokenOk : [201, { id: 7 }]));
  const api = new Api({ store, fetchFn, now: () => 0 });
  assert.deepEqual(await api.createCard({ front: "f", back: "b", tags: ["birds"] }), { id: 7 });
  assert.equal(new URLSearchParams(String(at(calls, 0).body)).get("refresh_token"), "rt1");
  assert.equal(at(calls, 1).url, "https://c.org/api/v1/cards");
  assert.equal(at(calls, 1).headers.Authorization, "Bearer at2");
  assert.deepEqual(JSON.parse(String(at(calls, 1).body)), { front: "f", back: "b", tags: ["birds"] });
  assert.equal(store.peek()?.refresh, "rt2");
});

test("a 401 refreshes once and retries", async () => {
  let first = true;
  const { calls, fetchFn } = fake((path) => {
    if (path === "/oauth/token") return tokenOk;
    if (first) return (first = false), [401, { error: "missing or invalid token" }];
    return [200, []];
  });
  const api = new Api({ store: memoryStore(session), fetchFn, now: () => 0 });
  assert.deepEqual(await api.tags(), []);
  assert.equal(calls.length, 3);
});

test("a revoked connection clears the session", async () => {
  const store = memoryStore({ ...session, expiresAt: 0 });
  const { fetchFn } = fake(() => [400, { error: "invalid_grant" }]);
  const api = new Api({ store, fetchFn, now: () => 0 });
  await assert.rejects(api.tags(), (e) => e instanceof NotConnected && /ended/.test(e.message));
  assert.equal(store.peek(), undefined);
});

test("no session means not connected", async () => {
  const api = new Api({ store: memoryStore(undefined), fetchFn: fake(() => [200, []]).fetchFn });
  await assert.rejects(api.tags(), NotConnected);
});

test("API errors reach the user in words", async () => {
  const { fetchFn } = fake(() => [403, { error: "forbidden: this token can't write" }]);
  const api = new Api({ store: memoryStore(session), fetchFn, now: () => 0 });
  await assert.rejects(api.createCard({ front: "f", back: "" }), /Forbidden: this token can't write\. Connect again/);
  const down = new Api({ store: memoryStore(session), fetchFn: async () => new Response("<html>", { status: 502 }), now: () => 0 });
  await assert.rejects(down.tags(), /AiNKI answered 502/);
});

test("images go up as raw bytes with their type", async () => {
  const { calls, fetchFn } = fake(() => [201, { image_id: "img1" }]);
  const api = new Api({ store: memoryStore(session), fetchFn, now: () => 0 });
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });
  assert.deepEqual(await api.uploadImage(blob), { image_id: "img1" });
  assert.equal(at(calls, 0).url, "https://c.org/api/v1/images");
  assert.equal(at(calls, 0).headers["Content-Type"], "image/jpeg");
  assert.equal(at(calls, 0).body, blob);
});
