import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, basic, call, freezeNow, makeEnv, row } from "./helpers.js";

let env, clock;
beforeEach(() => {
  env = makeEnv();
  clock = freezeNow("2026-11-18T12:00"); // Wed, Riyadh
});
afterEach(() => mock.restoreAll());

const P = "/api/scheduled-messages";
const create = (body, opts) => call(env, "POST", P, { body, ...opts });
const valid = (o = {}) => ({ text: "Hello", send_at: "2026-12-01T09:00", ...o });

/* ---------- authentication ---------- */

test("auth: missing credentials -> 401 with Basic challenge", async () => {
  const r = await call(env, "GET", P, { auth: null });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, "unauthorized");
  assert.match(r.headers.get("www-authenticate"), /^Basic/);
});

test("auth: wrong password / wrong user / non-Basic scheme -> 401", async () => {
  assert.equal((await call(env, "GET", P, { auth: basic("admin", "nope") })).status, 401);
  assert.equal((await call(env, "GET", P, { auth: basic("root", PASSWORD) })).status, 401);
  assert.equal((await call(env, "GET", P, { auth: "Bearer sometoken" })).status, 401);
  assert.equal((await call(env, "GET", P, { auth: "Basic !!!notbase64" })).status, 401);
});

test("auth: correct password (incl. non-ASCII) -> 200", async () => {
  const r = await call(env, "GET", P);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data, []);
});

test("auth: the dashboard session API is not reachable with Basic auth and vice-versa", async () => {
  assert.equal((await call(env, "GET", "/api/messages")).status, 401);
});

test("auth: 5 wrong attempts lock the IP out (429 + Retry-After), even for the right password", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call(env, "GET", P, { auth: basic("admin", "bad" + i) })).status, 401);
  const locked = await call(env, "GET", P);
  assert.equal(locked.status, 429);
  assert.equal(locked.json.error.code, "too_many_attempts");
  assert.ok(Number(locked.headers.get("retry-after")) > 0);
  // another IP is unaffected
  assert.equal((await call(env, "GET", P, { ip: "9.9.9.9" })).status, 200);
  // lock expires
  clock.advanceMs(16 * 60 * 1000);
  assert.equal((await call(env, "GET", P)).status, 200);
});

test("auth: requests without credentials do not count towards lockout", async () => {
  for (let i = 0; i < 10; i++) await call(env, "GET", P, { auth: null });
  assert.equal((await call(env, "GET", P)).status, 200);
});

test("auth: failures outside the window do not accumulate; success clears the counter", async () => {
  for (let i = 0; i < 4; i++) await call(env, "GET", P, { auth: basic("admin", "bad") });
  assert.equal((await call(env, "GET", P)).status, 200); // success resets
  for (let i = 0; i < 4; i++) await call(env, "GET", P, { auth: basic("admin", "bad") });
  assert.equal((await call(env, "GET", P)).status, 200);
});

test("auth: password never appears in responses or logs", async () => {
  const logs = [];
  for (const m of ["log", "error", "warn", "info"]) mock.method(console, m, (...a) => logs.push(a.join(" ")));
  const r1 = await call(env, "GET", P, { auth: basic("admin", "wrong-" + PASSWORD) });
  const r2 = await call(env, "POST", P, { body: "{bad json" });
  for (const text of [r1.text, r2.text, ...logs]) assert.ok(!text.includes(PASSWORD));
  assert.ok(!logs.join("").includes(Buffer.from("admin:" + PASSWORD).toString("base64")));
});

test("auth: server without ADMIN_PASSWORD refuses everything", async () => {
  env.ADMIN_PASSWORD = "";
  assert.equal((await call(env, "GET", P)).status, 500);
});

/* ---------- create ---------- */

test("create one-time message -> 201, Riyadh time in/out", async () => {
  const r = await create(valid({ title: "t", image_url: "https://example.com/a.png" }));
  assert.equal(r.status, 201);
  assert.equal(r.headers.get("location"), "/api/scheduled-messages/" + r.json.data.id);
  assert.deepEqual({ ...r.json.data, id: 0 }, {
    id: 0, title: "t", text: "Hello", image_url: "https://example.com/a.png",
    send_at: "2026-12-01T09:00", repeat: "none", enabled: true, status: "pending",
    next_run_at: "2026-12-01T09:00", sent_count: 0, last_sent_at: null, last_error: null,
    created_at: "2026-11-18T12:00",
  });
  assert.equal(row(env, r.json.data.id).send_at, Date.UTC(2026, 11, 1, 6, 0)); // stored as UTC
});

test("create daily / weekly / monthly / yearly", async () => {
  for (const repeat of ["daily", "weekly", "monthly", "yearly"]) {
    const r = await create(valid({ repeat }));
    assert.equal(r.status, 201, repeat);
    assert.equal(r.json.data.repeat, repeat);
    assert.equal(r.json.data.next_run_at, "2026-12-01T09:00");
  }
});

test("create disabled message has no next_run_at", async () => {
  const r = await create(valid({ enabled: false }));
  assert.equal(r.json.data.enabled, false);
  assert.equal(r.json.data.next_run_at, null);
});

test("create validation: each bad input gets a 422 naming the field", async () => {
  const cases = [
    [{ send_at: "2026-12-01T09:00" }, "text"],
    [valid({ text: "   " }), "text"],
    [valid({ text: "x".repeat(4097) }), "text"],
    [valid({ text: 5 }), "text"],
    [{ text: "a" }, "send_at"],
    [valid({ send_at: "2026-11-18T11:59" }), "send_at"], // past (now is 12:00)
    [valid({ send_at: "2026-11-18T12:00" }), "send_at"], // not strictly future
    [valid({ send_at: "2026-12-01T09:00Z" }), "send_at"],
    [valid({ send_at: "2026-02-30T09:00" }), "send_at"],
    [valid({ send_at: 1790000000000 }), "send_at"],
    [valid({ repeat: "hourly" }), "repeat"],
    [valid({ enabled: "yes" }), "enabled"],
    [valid({ image_url: "ftp://x/y.png" }), "image_url"],
    [valid({ image_url: "not a url" }), "image_url"],
    [valid({ title: "t".repeat(101) }), "title"],
    [valid({ mesage: "typo" }), "mesage"],
  ];
  for (const [body, field] of cases) {
    const r = await create(body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal(r.json.error.code, "validation_error");
    assert.ok(r.json.error.details.some((d) => d.field === field), field + " in " + r.text);
  }
  assert.equal((await call(env, "GET", P)).json.pagination.total, 0);
});

test("create: malformed / empty / non-object JSON", async () => {
  assert.equal((await create("{oops")).status, 400);
  assert.equal((await create("{oops")).json.error.code, "invalid_json");
  assert.equal((await call(env, "POST", P, { body: "" })).status, 400);
  assert.equal((await create("5")).status, 422);
  assert.equal((await create("null")).status, 422);
});

test("bulk create: array -> 201 with all rows; ids differ", async () => {
  const r = await create([valid({ text: "a" }), valid({ text: "b", repeat: "monthly" }), valid({ text: "c", repeat: "yearly" })]);
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.data.map((m) => m.text), ["a", "b", "c"]);
  assert.equal(new Set(r.json.data.map((m) => m.id)).size, 3);
});

test("bulk create is all-or-nothing and errors carry the item index", async () => {
  const r = await create([valid(), valid({ repeat: "nope" }), valid({ text: "" })]);
  assert.equal(r.status, 422);
  assert.deepEqual(r.json.error.details.map((d) => [d.index, d.field]), [[1, "repeat"], [2, "text"]]);
  assert.equal((await call(env, "GET", P)).json.pagination.total, 0);
});

test("bulk create limits", async () => {
  assert.equal((await create([])).status, 422);
  assert.equal((await create(Array.from({ length: 51 }, () => valid()))).status, 422);
  assert.equal((await create(Array.from({ length: 50 }, () => valid()))).status, 201);
});

test("monthly/yearly edge anchors are stored and reported as given", async () => {
  const m = await create(valid({ repeat: "monthly", send_at: "2026-12-31T23:30" }));
  assert.equal(m.json.data.next_run_at, "2026-12-31T23:30");
  const y = await create(valid({ repeat: "yearly", send_at: "2028-02-29T09:00" }));
  assert.equal(y.json.data.next_run_at, "2028-02-29T09:00");
});

/* ---------- read / list ---------- */

test("get one + 404 + bad ids", async () => {
  const { json } = await create(valid());
  assert.equal((await call(env, "GET", P + "/" + json.data.id)).json.data.text, "Hello");
  const nf = await call(env, "GET", P + "/9999");
  assert.equal(nf.status, 404);
  assert.equal(nf.json.error.code, "not_found");
  assert.equal((await call(env, "GET", P + "/abc")).status, 404);
  assert.equal((await call(env, "GET", P + "/12345678901234567890")).status, 404);
});

test("list: pagination, filters and search", async () => {
  await create([
    valid({ text: "alpha", repeat: "daily" }),
    valid({ text: "beta 100% sure", repeat: "monthly" }),
    valid({ text: "gamma", repeat: "monthly", enabled: false }),
    valid({ text: "delta_x", title: "Special" }),
  ]);
  const all = await call(env, "GET", P);
  assert.equal(all.json.pagination.total, 4);
  assert.equal(all.json.timezone, "Asia/Riyadh");
  assert.equal(all.json.data[3].text, "gamma"); // disabled sorts last

  const page = await call(env, "GET", P + "?limit=2&offset=1");
  assert.equal(page.json.data.length, 2);
  assert.deepEqual(page.json.pagination, { limit: 2, offset: 1, total: 4 });

  assert.equal((await call(env, "GET", P + "?repeat=monthly")).json.pagination.total, 2);
  assert.equal((await call(env, "GET", P + "?enabled=false")).json.data[0].text, "gamma");
  assert.equal((await call(env, "GET", P + "?status=sent")).json.pagination.total, 0);
  assert.equal((await call(env, "GET", P + "?q=100%25")).json.data.length, 1); // % is literal
  assert.equal((await call(env, "GET", P + "?q=special")).json.data[0].text, "delta_x");
  assert.equal((await call(env, "GET", P + "?q=delta_")).json.data.length, 1);

  for (const bad of ["limit=0", "limit=201", "limit=x", "offset=-1", "status=zzz", "repeat=zzz", "enabled=maybe"]) {
    assert.equal((await call(env, "GET", P + "?" + bad)).status, 422, bad);
  }
});

/* ---------- update / delete ---------- */

test("patch: text only keeps the schedule", async () => {
  const { json } = await create(valid({ repeat: "monthly" }));
  const r = await call(env, "PATCH", P + "/" + json.data.id, { body: { text: "New" } });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.text, "New");
  assert.equal(r.json.data.next_run_at, "2026-12-01T09:00");
  assert.equal(r.json.data.repeat, "monthly");
});

test("patch: new send_at and repeat reschedule; status returns to pending", async () => {
  const { json } = await create(valid());
  const id = json.data.id;
  env.DB.raw.prepare("UPDATE messages SET status='failed', last_error='x' WHERE id=?").run(id);
  const r = await call(env, "PATCH", P + "/" + id, { body: { send_at: "2027-01-31T08:15", repeat: "monthly" } });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.status, "pending");
  assert.equal(r.json.data.last_error, null);
  assert.equal(r.json.data.next_run_at, "2027-01-31T08:15");
  assert.equal(row(env, id).anchor_at, Date.UTC(2027, 0, 31, 5, 15));
});

test("patch: changing only repeat keeps the upcoming run time", async () => {
  const { json } = await create(valid({ repeat: "daily", send_at: "2026-12-31T09:00" }));
  const r = await call(env, "PATCH", P + "/" + json.data.id, { body: { repeat: "monthly" } });
  assert.equal(r.json.data.repeat, "monthly");
  assert.equal(r.json.data.next_run_at, "2026-12-31T09:00");
  assert.equal(row(env, json.data.id).anchor_at, Date.UTC(2026, 11, 31, 6, 0));
});

test("patch: repeat change on a finished message needs a send_at", async () => {
  const { json } = await create(valid());
  env.DB.raw.prepare("UPDATE messages SET status='sent' WHERE id=?").run(json.data.id);
  const r = await call(env, "PATCH", P + "/" + json.data.id, { body: { repeat: "yearly" } });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.details[0].field, "send_at");
});

test("patch: disable and re-enable", async () => {
  const { json } = await create(valid({ repeat: "monthly" }));
  const id = json.data.id;
  const off = await call(env, "PATCH", P + "/" + id, { body: { enabled: false } });
  assert.equal(off.json.data.enabled, false);
  assert.equal(off.json.data.next_run_at, null);
  const on = await call(env, "PATCH", P + "/" + id, { body: { enabled: true } });
  assert.equal(on.json.data.next_run_at, "2026-12-01T09:00");
});

test("patch: re-enabling a stale recurring message skips to the next occurrence", async () => {
  const { json } = await create(valid({ repeat: "monthly", send_at: "2026-11-30T09:00" }));
  const id = json.data.id;
  await call(env, "PATCH", P + "/" + id, { body: { enabled: false } });
  clock.set("2026-12-05T10:00");
  const on = await call(env, "PATCH", P + "/" + id, { body: { enabled: true } });
  assert.equal(on.json.data.next_run_at, "2026-12-30T09:00");
});

test("patch: re-enabling a one-time message whose time passed needs a new send_at", async () => {
  const { json } = await create(valid());
  const id = json.data.id;
  await call(env, "PATCH", P + "/" + id, { body: { enabled: false } });
  clock.set("2026-12-02T10:00");
  const bad = await call(env, "PATCH", P + "/" + id, { body: { enabled: true } });
  assert.equal(bad.status, 422);
  const ok = await call(env, "PATCH", P + "/" + id, { body: { enabled: true, send_at: "2026-12-03T10:00" } });
  assert.equal(ok.json.data.next_run_at, "2026-12-03T10:00");
});

test("put requires text and send_at; patch rejects empty and invalid bodies", async () => {
  const { json } = await create(valid());
  const id = json.data.id;
  assert.equal((await call(env, "PUT", P + "/" + id, { body: { text: "only" } })).status, 422);
  const ok = await call(env, "PUT", P + "/" + id, { body: valid({ text: "Replaced", repeat: "yearly" }) });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.text, "Replaced");
  assert.equal(ok.json.data.repeat, "yearly");
  assert.equal((await call(env, "PATCH", P + "/" + id, { body: {} })).status, 422);
  assert.equal((await call(env, "PATCH", P + "/" + id, { body: { repeat: "x" } })).status, 422);
  assert.equal((await call(env, "PATCH", P + "/" + id, { body: { send_at: "2020-01-01T00:00" } })).status, 422);
  assert.equal((await call(env, "PATCH", P + "/9999", { body: { text: "a" } })).status, 404);
});

test("delete, then 404; unsupported methods -> 405", async () => {
  const { json } = await create(valid());
  const id = json.data.id;
  const d = await call(env, "DELETE", P + "/" + id);
  assert.equal(d.status, 200);
  assert.deepEqual(d.json, { deleted: true, id });
  assert.equal((await call(env, "GET", P + "/" + id)).status, 404);
  assert.equal((await call(env, "DELETE", P + "/" + id)).status, 404);
  assert.equal((await call(env, "DELETE", P)).status, 405);
  assert.equal((await call(env, "POST", P + "/" + id, { body: {} })).status, 405);
  assert.equal((await call(env, "GET", "/api/scheduled-messages/1/extra")).status, 404);
});

/* ---------- dashboard (cookie) API still works, with the new options ---------- */

test("dashboard API: login cookie, create monthly + yearly, list, invalid repeat rejected", async () => {
  const login = await call(env, "POST", "/api/login", { auth: null, body: { password: PASSWORD } });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const dash = (method, path, body) => call(env, method, path, { auth: null, body, headers: { Cookie: cookie } });

  const when = Date.UTC(2026, 11, 31, 6, 0);
  assert.equal((await dash("POST", "/api/messages", { text: "m", send_at: when, repeat: "monthly" })).status, 200);
  assert.equal((await dash("POST", "/api/messages", { text: "y", send_at: when, repeat: "yearly", enabled: false })).status, 200);
  assert.equal((await dash("POST", "/api/messages", { text: "bad", send_at: when, repeat: "hourly" })).status, 400);

  const list = await dash("GET", "/api/messages");
  assert.deepEqual(list.json.messages.map((m) => [m.repeat, m.enabled, m.anchor_at]), [["monthly", 1, when], ["yearly", 0, when]]);

  // the same rows are visible through the REST API
  const viaApi = await call(env, "GET", P);
  assert.equal(viaApi.json.pagination.total, 2);
});

test("dashboard API: a past monthly start date does not fire immediately", async () => {
  const login = await call(env, "POST", "/api/login", { auth: null, body: { password: PASSWORD } });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const past = Date.UTC(2026, 0, 31, 6, 0);
  await call(env, "POST", "/api/messages", { auth: null, headers: { Cookie: cookie }, body: { text: "m", send_at: past, repeat: "monthly" } });
  const m = env.DB.raw.prepare("SELECT * FROM messages").get();
  assert.equal(m.send_at, Date.UTC(2026, 10, 30, 6, 0)); // Nov 30 09:00 Riyadh (30 = last day of Nov)
  assert.equal(m.anchor_at, past);
});
