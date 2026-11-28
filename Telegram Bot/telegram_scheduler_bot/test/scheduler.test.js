import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { call, createDb, freezeNow, makeEnv, row, runCron, stubTelegram, ts } from "./helpers.js";
import { formatLocal } from "../src/recurrence.js";

let env, clock, tg;
beforeEach(() => {
  env = makeEnv();
  clock = freezeNow("2026-11-18T12:00");
  tg = stubTelegram();
});
afterEach(() => mock.restoreAll());

const P = "/api/scheduled-messages";
const add = async (body) => (await call(env, "POST", P, { body: { text: "Hi", ...body } })).json.data;
const local = (id) => formatLocal(row(env, id).send_at);

test("nothing is sent before the due time", async () => {
  await add({ send_at: "2026-11-18T12:30", repeat: "monthly" });
  await runCron(env);
  assert.equal(tg.length, 0);
});

test("one-time message: sent once, then status=sent", async () => {
  const m = await add({ send_at: "2026-11-18T12:05" });
  clock.set("2026-11-18T12:06");
  await runCron(env);
  await runCron(env);
  assert.equal(tg.length, 1);
  assert.equal(tg[0].body.text, "Hi");
  assert.equal(row(env, m.id).status, "sent");
  assert.equal(row(env, m.id).sent_count, 1);
});

test("one-time failure keeps the legacy 'failed' behaviour", async () => {
  mock.restoreAll(); clock = freezeNow("2026-11-18T12:00"); tg = stubTelegram({ ok: false, description: "chat not found" });
  const m = await add({ send_at: "2026-11-18T12:05" });
  clock.set("2026-11-18T12:06");
  await runCron(env);
  assert.equal(row(env, m.id).status, "failed");
  assert.equal(row(env, m.id).last_error, "chat not found");
});

test("monthly: sends on time, schedules next month, and never duplicates", async () => {
  const m = await add({ send_at: "2026-11-30T09:00", repeat: "monthly" });
  clock.set("2026-11-30T09:00");
  await runCron(env);
  await runCron(env);
  clock.advanceMs(60000);
  await runCron(env);
  assert.equal(tg.length, 1);
  assert.equal(local(m.id), "2026-12-30T09:00");
  assert.equal(row(env, m.id).sent_count, 1);
  assert.equal(row(env, m.id).status, "pending");
});

test("monthly on the 31st: Feb 28, then back to Mar 31 (anchor is preserved)", async () => {
  const m = await add({ send_at: "2027-01-31T09:00", repeat: "monthly" });
  const seen = [];
  for (const t of ["2027-01-31T09:00", "2027-02-28T09:00", "2027-03-31T09:00", "2027-04-30T09:00"]) {
    clock.set(t);
    await runCron(env);
    seen.push(local(m.id));
  }
  assert.deepEqual(seen, ["2027-02-28T09:00", "2027-03-31T09:00", "2027-04-30T09:00", "2027-05-31T09:00"]);
  assert.equal(tg.length, 4);
});

test("yearly Feb 29: Feb 28 in non-leap years, Feb 29 again in a leap year", async () => {
  const m = await add({ send_at: "2028-02-29T09:00", repeat: "yearly" });
  const seen = [];
  for (const t of ["2028-02-29T09:00", "2029-02-28T09:00", "2030-02-28T09:00", "2031-02-28T09:00"]) {
    clock.set(t);
    await runCron(env);
    seen.push(local(m.id));
  }
  assert.deepEqual(seen, ["2029-02-28T09:00", "2030-02-28T09:00", "2031-02-28T09:00", "2032-02-29T09:00"]);
  assert.equal(tg.length, 4);
});

test("missed run inside the grace window is sent once, late", async () => {
  const m = await add({ send_at: "2026-11-30T09:00", repeat: "monthly" });
  clock.set("2026-11-30T14:00"); // bot was down for 5 hours
  await runCron(env);
  await runCron(env);
  assert.equal(tg.length, 1);
  assert.equal(local(m.id), "2026-12-30T09:00");
});

test("missed run beyond the grace window is skipped, not sent late, schedule moves on", async () => {
  const m = await add({ send_at: "2026-11-30T09:00", repeat: "monthly" });
  clock.set("2026-12-03T09:00"); // 3 days late
  await runCron(env);
  assert.equal(tg.length, 0);
  assert.equal(local(m.id), "2026-12-30T09:00");
  assert.match(row(env, m.id).last_error, /تخطي/);
  assert.equal(row(env, m.id).sent_count, 0);
});

test("grace window is configurable via MISSED_RUN_GRACE_HOURS", async () => {
  env.MISSED_RUN_GRACE_HOURS = "100";
  await add({ send_at: "2026-11-30T09:00", repeat: "yearly" });
  clock.set("2026-12-03T09:00");
  await runCron(env);
  assert.equal(tg.length, 1);
});

test("several months missed -> at most one send, next occurrence is in the future", async () => {
  env.MISSED_RUN_GRACE_HOURS = "100000";
  const m = await add({ send_at: "2026-11-30T09:00", repeat: "monthly" });
  clock.set("2027-03-10T09:00");
  await runCron(env);
  assert.equal(tg.length, 1);
  assert.equal(local(m.id), "2027-03-30T09:00");
});

test("concurrent cron invocations send a run only once", async () => {
  await add({ send_at: "2026-11-30T09:00", repeat: "monthly" });
  clock.set("2026-11-30T09:00");
  await Promise.all([runCron(env), runCron(env), runCron(env)]);
  assert.equal(tg.length, 1);
});

test("daily/weekly keep their historical behaviour (one send, then next future slot)", async () => {
  const d = await add({ send_at: "2026-11-19T09:00", repeat: "daily" });
  const w = await add({ send_at: "2026-11-19T10:00", repeat: "weekly" });
  clock.set("2026-11-22T09:30"); // 3 days late: sent once (no grace window for daily/weekly)
  await runCron(env);
  assert.equal(tg.length, 2);
  assert.equal(local(d.id), "2026-11-23T09:00");
  assert.equal(local(w.id), "2026-11-26T10:00");
});

test("legacy row (no anchor_at) still works and migrates cleanly", async () => {
  const legacy = readFileSync(new URL("../schema.sql", import.meta.url), "utf8")
    .replace(/,\n  anchor_at INTEGER,\n  enabled INTEGER NOT NULL DEFAULT 1/, "")
    .replace(/CREATE TABLE IF NOT EXISTS auth_failures[\s\S]*$/, "");
  assert.ok(!/anchor_at|enabled|auth_failures/.test(legacy));
  const db = createDb(legacy);
  const due = ts("2026-11-19T09:00");
  db.raw.prepare("INSERT INTO messages (text, send_at, repeat, created_at) VALUES ('old', ?, 'daily', 1)").run(due);
  db.raw.prepare("INSERT INTO messages (text, send_at, repeat, created_at) VALUES ('once', ?, 'none', 1)").run(due);

  db.raw.exec(readFileSync(new URL("../migrations/0001_monthly_yearly_and_api.sql", import.meta.url), "utf8"));
  const rows = db.raw.prepare("SELECT * FROM messages ORDER BY id").all();
  assert.deepEqual(rows.map((r) => [r.anchor_at, r.enabled]), [[due, 1], [due, 1]]);

  const legacyEnv = makeEnv({ DB: db });
  clock.set("2026-11-19T09:01");
  await runCron(legacyEnv);
  assert.equal(tg.length, 2);
  const after = db.raw.prepare("SELECT * FROM messages ORDER BY id").all();
  assert.equal(after[0].send_at, ts("2026-11-20T09:00"));
  assert.equal(after[1].status, "sent");
});

test("disabled messages are not sent; they resume once enabled", async () => {
  const m = await add({ send_at: "2026-11-30T09:00", repeat: "monthly", enabled: false });
  clock.set("2026-11-30T09:01");
  await runCron(env);
  assert.equal(tg.length, 0);
  await call(env, "PATCH", P + "/" + m.id, { body: { enabled: true } });
  assert.equal(local(m.id), "2026-12-30T09:00"); // stale run skipped on re-enable
  await runCron(env);
  assert.equal(tg.length, 0);
});

test("API changes take effect in the live scheduler immediately (no restart)", async () => {
  const m = await add({ send_at: "2026-11-18T13:00", repeat: "monthly" });
  await call(env, "PATCH", P + "/" + m.id, { body: { send_at: "2026-11-18T12:30" } });
  clock.set("2026-11-18T12:30");
  await runCron(env);
  assert.equal(tg.length, 1);

  const gone = await add({ send_at: "2026-11-18T13:00" });
  await call(env, "DELETE", P + "/" + gone.id);
  clock.set("2026-11-18T13:01");
  await runCron(env);
  assert.equal(tg.length, 1);
});
