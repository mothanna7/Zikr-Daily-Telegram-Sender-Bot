// Test helpers: an in-memory D1 stand-in on top of node:sqlite, request
// helpers and a Telegram stub. No external dependencies.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import worker from "../src/index.js";

export const PASSWORD = "p@ss-ورد-123";
export const ts = (s) => Date.UTC(...s.split(/[-T:]/).map((n, i) => (i === 1 ? Number(n) - 1 : Number(n)))) - 3 * 3600000; // Riyadh "YYYY-MM-DDTHH:mm" -> epoch

export function createDb(sql) {
  const db = new DatabaseSync(":memory:");
  db.exec(sql ?? readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const prepare = (q) => {
    const stmt = db.prepare(q);
    let params = [];
    const o = {
      bind(...p) { params = p.map((x) => (x === undefined ? null : x)); return o; },
      async run() {
        const r = stmt.run(...params);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
      async first() { return stmt.get(...params) ?? null; },
      async all() { return { success: true, results: stmt.all(...params).map((r) => ({ ...r })) }; },
    };
    return o;
  };
  return {
    prepare,
    raw: db,
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

export function makeEnv(extra = {}) {
  return { DB: createDb(), ADMIN_PASSWORD: PASSWORD, BOT_TOKEN: "test-token", CHANNEL_ID: "@test_channel", ...extra };
}

export const basic = (user = "admin", pass = PASSWORD) =>
  "Basic " + Buffer.from(user + ":" + pass, "utf8").toString("base64");

export function freezeNow(localRiyadh) {
  const state = { now: ts(localRiyadh) };
  mock.method(Date, "now", () => state.now);
  return {
    set(local) { state.now = ts(local); },
    advanceMs(ms) { state.now += ms; },
    get now() { return state.now; },
  };
}

export async function call(env, method, path, { body, auth = basic(), ip = "1.1.1.1", headers = {} } = {}) {
  const h = { ...headers };
  if (auth) h.Authorization = auth;
  if (ip) h["CF-Connecting-IP"] = ip;
  let payload;
  if (body !== undefined) {
    payload = typeof body === "string" ? body : JSON.stringify(body);
    h["Content-Type"] = "application/json";
  }
  const res = await worker.fetch(new Request("https://bot.example.com" + path, { method, headers: h, body: payload }), env);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, text };
}

export async function runCron(env) {
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
}

// Stub Telegram; returns the list of calls made.
export function stubTelegram({ ok = true, description = "boom" } = {}) {
  const calls = [];
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return { json: async () => (ok ? { ok: true } : { ok: false, description }) };
  });
  return calls;
}

export const row = (env, id) => env.DB.raw.prepare("SELECT * FROM messages WHERE id=?").get(id);
