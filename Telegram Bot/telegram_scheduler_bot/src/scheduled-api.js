// REST API for scheduled messages: /api/scheduled-messages[/{id}]
// Auth: HTTP Basic (username "admin", password = ADMIN_PASSWORD) on EVERY
// request. Stateless: no login, no token, no session, no cookie.
// All times in and out are Asia/Riyadh local time ("YYYY-MM-DDTHH:mm").

import { REPEATS, TZ, computeNext, formatLocal, initialDue, isCalendarRepeat, parseLocal } from "./recurrence.js";

const enc = new TextEncoder();

const MAX_BULK = 50;
const MAX_BODY_CHARS = 256 * 1024;
const MAX_TEXT = 4096;
const MAX_TITLE = 100;
const FAIL_LIMIT = 5; // wrong-password attempts allowed per window
const WINDOW_MS = 15 * 60 * 1000; // counting window
const LOCK_MS = 15 * 60 * 1000; // lockout duration once the limit is hit
const STATUSES = ["pending", "sent", "failed"];
const FIELDS = ["title", "text", "image_url", "send_at", "repeat", "enabled"];

/* ---------- responses ---------- */

const jsonResponse = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

const errorResponse = (status, code, message, extra = {}, headers = {}) =>
  jsonResponse({ error: { code, message, ...extra } }, status, headers);

const validationError = (details) =>
  errorResponse(422, "validation_error", "One or more fields are invalid", { details });

/* ---------- authentication (password only, HTTP Basic) ---------- */

async function sha256(s) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}

// Constant-time comparison. Both sides are hashed first so the comparison
// time depends neither on content nor on length.
async function secretEqual(a, b) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function parseBasic(request) {
  const header = request.headers.get("Authorization");
  if (!header) return null;
  const m = /^Basic\s+([A-Za-z0-9+/=_-]+)\s*$/i.exec(header);
  if (!m) return { malformed: true, user: "", pass: "" };
  try {
    const bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const i = decoded.indexOf(":");
    if (i < 0) return { malformed: true, user: "", pass: "" };
    return { user: decoded.slice(0, i), pass: decoded.slice(i + 1) };
  } catch {
    return { malformed: true, user: "", pass: "" };
  }
}

const unauthorized = (message) =>
  errorResponse(401, "unauthorized", message, {}, {
    "WWW-Authenticate": 'Basic realm="scheduled-messages", charset="UTF-8"',
  });

const tooManyAttempts = (seconds) =>
  errorResponse(429, "too_many_attempts",
    "Too many failed authentication attempts. Try again in " + seconds + " seconds.",
    { retry_after_seconds: seconds }, { "Retry-After": String(seconds) });

async function recordFailure(env, ip, row, now) {
  const stale = !row || now - row.first_fail_at > WINDOW_MS || (row.locked_until > 0 && row.locked_until <= now);
  const fails = stale ? 1 : row.fails + 1;
  const first = stale ? now : row.first_fail_at;
  const lockedUntil = fails >= FAIL_LIMIT ? now + LOCK_MS : 0;
  await env.DB.prepare(
    `INSERT INTO auth_failures (ip, fails, first_fail_at, locked_until) VALUES (?,?,?,?)
     ON CONFLICT(ip) DO UPDATE SET fails=excluded.fails, first_fail_at=excluded.first_fail_at, locked_until=excluded.locked_until`
  ).bind(ip, fails, first, lockedUntil).run();
  // opportunistic cleanup of old, unlocked rows
  await env.DB.prepare("DELETE FROM auth_failures WHERE locked_until < ? AND first_fail_at < ?")
    .bind(now, now - 24 * 3600000).run();
}

// Returns { response } when the request must be rejected, or { ok: true }.
async function authenticate(request, env, now) {
  if (!env.ADMIN_PASSWORD) {
    return { response: errorResponse(500, "server_misconfigured", "The server has no admin password configured") };
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const row = await env.DB.prepare("SELECT * FROM auth_failures WHERE ip=?").bind(ip).first();
  if (row && row.locked_until > now) {
    return { response: tooManyAttempts(Math.ceil((row.locked_until - now) / 1000)) };
  }

  const creds = parseBasic(request);
  if (!creds) {
    // No credentials offered: just challenge, do not count as an attack.
    return { response: unauthorized("Authentication required: HTTP Basic with username 'admin' and the admin password") };
  }

  const [userOk, passOk] = await Promise.all([
    secretEqual(creds.user, "admin"),
    secretEqual(creds.pass, env.ADMIN_PASSWORD),
  ]);
  if (creds.malformed || !userOk || !passOk) {
    await recordFailure(env, ip, row, now);
    return { response: unauthorized("Invalid credentials") };
  }

  if (row) await env.DB.prepare("DELETE FROM auth_failures WHERE ip=?").bind(ip).run();
  return { ok: true };
}

/* ---------- representation ---------- */

function present(row) {
  const active = row.status === "pending" && !!row.enabled;
  return {
    id: row.id,
    title: row.title || "",
    text: row.text,
    image_url: row.image_url || "",
    send_at: formatLocal(row.anchor_at ?? row.send_at), // first scheduled time (the recurrence anchor)
    repeat: row.repeat,
    enabled: !!row.enabled,
    status: row.status,
    next_run_at: active ? formatLocal(row.send_at) : null,
    sent_count: row.sent_count,
    last_sent_at: formatLocal(row.last_sent_at),
    last_error: row.last_error || null,
    created_at: formatLocal(row.created_at),
  };
}

/* ---------- validation ---------- */

// Validates the fields that are present. Returns { errors, value } where value
// holds only supplied fields, already normalised (send_at as epoch ms).
function checkFields(obj, now) {
  const errors = [];
  const value = {};
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
    return { errors: [{ field: null, message: "must be a JSON object" }], value };
  }
  for (const k of Object.keys(obj)) {
    if (!FIELDS.includes(k)) errors.push({ field: k, message: "unknown field (allowed: " + FIELDS.join(", ") + ")" });
  }

  if (obj.title !== undefined) {
    if (typeof obj.title !== "string") errors.push({ field: "title", message: "must be a string" });
    else if (obj.title.trim().length > MAX_TITLE) errors.push({ field: "title", message: "must be at most " + MAX_TITLE + " characters" });
    else value.title = obj.title.trim();
  }

  if (obj.text !== undefined) {
    if (typeof obj.text !== "string") errors.push({ field: "text", message: "must be a string" });
    else if (!obj.text.trim()) errors.push({ field: "text", message: "must not be empty" });
    else if (obj.text.trim().length > MAX_TEXT) errors.push({ field: "text", message: "must be at most " + MAX_TEXT + " characters" });
    else value.text = obj.text.trim();
  }

  if (obj.image_url !== undefined) {
    if (typeof obj.image_url !== "string") errors.push({ field: "image_url", message: "must be a string" });
    else {
      const u = obj.image_url.trim();
      let ok = u === "";
      if (!ok && u.length <= 2048) {
        try { ok = ["http:", "https:"].includes(new URL(u).protocol); } catch { ok = false; }
      }
      if (ok) value.image_url = u;
      else errors.push({ field: "image_url", message: "must be an empty string or an http(s) URL (max 2048 chars)" });
    }
  }

  if (obj.repeat !== undefined) {
    if (!REPEATS.includes(obj.repeat)) errors.push({ field: "repeat", message: "must be one of: " + REPEATS.join(", ") });
    else value.repeat = obj.repeat;
  }

  if (obj.enabled !== undefined) {
    if (typeof obj.enabled !== "boolean") errors.push({ field: "enabled", message: "must be true or false" });
    else value.enabled = obj.enabled;
  }

  if (obj.send_at !== undefined) {
    const p = parseLocal(obj.send_at);
    if (p.error) errors.push({ field: "send_at", message: p.error });
    else if (p.ms <= now) {
      errors.push({ field: "send_at", message: "must be in the future (current Asia/Riyadh time is " + formatLocal(now) + ")" });
    } else value.send_at = p.ms;
  }

  return { errors, value };
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) {
    return { response: errorResponse(413, "payload_too_large", "Request body is too large") };
  }
  if (!text.trim()) return { response: errorResponse(400, "invalid_json", "Request body is empty; a JSON body is required") };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { response: errorResponse(400, "invalid_json", "Request body is not valid JSON") };
  }
}

/* ---------- handlers ---------- */

async function getRow(env, id) {
  return env.DB.prepare("SELECT * FROM messages WHERE id=?").bind(id).first();
}

const notFound = (id) => errorResponse(404, "not_found", "Scheduled message " + id + " was not found");

async function list(env, url) {
  const q = url.searchParams;
  const errors = [];
  const intParam = (name, def, min, max) => {
    if (!q.has(name)) return def;
    const raw = q.get(name);
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < min || n > max) {
      errors.push({ field: name, message: "must be an integer between " + min + " and " + max });
      return def;
    }
    return n;
  };
  const limit = intParam("limit", 50, 1, 200);
  const offset = intParam("offset", 0, 0, 1e9);

  const where = [];
  const binds = [];
  if (q.has("status")) {
    if (!STATUSES.includes(q.get("status"))) errors.push({ field: "status", message: "must be one of: " + STATUSES.join(", ") });
    else { where.push("status=?"); binds.push(q.get("status")); }
  }
  if (q.has("repeat")) {
    if (!REPEATS.includes(q.get("repeat"))) errors.push({ field: "repeat", message: "must be one of: " + REPEATS.join(", ") });
    else { where.push("repeat=?"); binds.push(q.get("repeat")); }
  }
  if (q.has("enabled")) {
    if (!["true", "false"].includes(q.get("enabled"))) errors.push({ field: "enabled", message: "must be true or false" });
    else { where.push("enabled=?"); binds.push(q.get("enabled") === "true" ? 1 : 0); }
  }
  if (q.has("q") && q.get("q").trim()) {
    const like = "%" + q.get("q").trim().replace(/[\\%_]/g, "\\$&") + "%";
    where.push("(title LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\')");
    binds.push(like, like);
  }
  if (errors.length) return validationError(errors);

  const clause = where.length ? " WHERE " + where.join(" AND ") : "";
  const total = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages" + clause).bind(...binds).first();
  const { results } = await env.DB.prepare(
    "SELECT * FROM messages" + clause +
    " ORDER BY CASE WHEN status='pending' AND enabled=1 THEN 0 ELSE 1 END, send_at ASC, id ASC LIMIT ? OFFSET ?"
  ).bind(...binds, limit, offset).all();

  return jsonResponse({
    data: results.map(present),
    pagination: { limit, offset, total: total ? total.n : 0 },
    timezone: TZ,
  });
}

async function create(request, env, now) {
  const body = await readJson(request);
  if (body.response) return body.response;
  const bulk = Array.isArray(body.value);
  const items = bulk ? body.value : [body.value];

  if (bulk && items.length === 0) return validationError([{ field: null, message: "array must not be empty" }]);
  if (bulk && items.length > MAX_BULK) return validationError([{ field: null, message: "at most " + MAX_BULK + " messages per request" }]);

  const errors = [];
  const prepared = items.map((item, index) => {
    const c = checkFields(item, now);
    const errs = c.errors.slice();
    if (c.value.text === undefined && !errs.some((e) => e.field === "text")) errs.push({ field: "text", message: "is required" });
    if (c.value.send_at === undefined && !errs.some((e) => e.field === "send_at")) errs.push({ field: "send_at", message: "is required" });
    for (const e of errs) errors.push(bulk ? { index, ...e } : e);
    return c.value;
  });
  if (errors.length) return validationError(errors);

  // All-or-nothing: D1 batch runs as one transaction.
  const stmts = prepared.map((v) => {
    const repeat = v.repeat || "none";
    return env.DB.prepare(
      "INSERT INTO messages (title, text, image_url, send_at, repeat, status, created_at, anchor_at, enabled) VALUES (?,?,?,?,?, 'pending', ?, ?, ?)"
    ).bind(v.title || "", v.text, v.image_url || "", initialDue(repeat, v.send_at, now), repeat, now, v.send_at, v.enabled === false ? 0 : 1);
  });
  const results = await env.DB.batch(stmts);
  const rows = await Promise.all(results.map((r) => getRow(env, r.meta.last_row_id)));
  const data = rows.map(present);

  if (bulk) return jsonResponse({ data }, 201);
  return jsonResponse({ data: data[0] }, 201, { Location: "/api/scheduled-messages/" + data[0].id });
}

async function update(request, env, id, now, isPut) {
  const existing = await getRow(env, id);
  if (!existing) return notFound(id);
  const body = await readJson(request);
  if (body.response) return body.response;

  const c = checkFields(body.value, now);
  const errors = c.errors.slice();
  if (isPut) {
    for (const f of ["text", "send_at"]) {
      if (c.value[f] === undefined && !errors.some((e) => e.field === f)) {
        errors.push({ field: f, message: "is required for PUT (use PATCH for a partial update)" });
      }
    }
  }
  if (!errors.length && Object.keys(c.value).length === 0) {
    errors.push({ field: null, message: "no updatable fields supplied (allowed: " + FIELDS.join(", ") + ")" });
  }

  const v = c.value;
  const repeat = v.repeat ?? existing.repeat;
  const enabled = v.enabled === undefined ? existing.enabled : v.enabled ? 1 : 0;
  let anchor = existing.anchor_at ?? existing.send_at;
  let due = existing.send_at;
  let status = existing.status;
  let lastError = existing.last_error;

  if (!errors.length) {
    if (v.send_at !== undefined) {
      anchor = v.send_at;
      due = initialDue(repeat, v.send_at, now);
      status = "pending";
      lastError = "";
    } else if (v.repeat !== undefined && v.repeat !== existing.repeat) {
      // Same upcoming run, new recurrence rule from there on.
      if (existing.status !== "pending" || existing.send_at <= now) {
        errors.push({ field: "send_at", message: "required: this message has no upcoming run, so send_at is needed to change repeat" });
      } else {
        anchor = existing.send_at;
      }
    } else if (enabled === 1 && !existing.enabled && status === "pending" && due <= now) {
      // Re-enabling a paused message whose due time passed while paused.
      if (repeat === "none") {
        errors.push({ field: "send_at", message: "required: the scheduled time passed while the message was disabled" });
      } else {
        due = computeNext(repeat, isCalendarRepeat(repeat) ? anchor : due, now);
      }
    }
  }
  if (errors.length) return validationError(errors);

  await env.DB.prepare(
    "UPDATE messages SET title=?, text=?, image_url=?, send_at=?, repeat=?, anchor_at=?, enabled=?, status=?, last_error=? WHERE id=?"
  ).bind(
    v.title ?? existing.title, v.text ?? existing.text, v.image_url ?? existing.image_url,
    due, repeat, anchor, enabled, status, lastError, id
  ).run();

  return jsonResponse({ data: present(await getRow(env, id)) });
}

async function remove(env, id) {
  const existing = await getRow(env, id);
  if (!existing) return notFound(id);
  await env.DB.prepare("DELETE FROM messages WHERE id=?").bind(id).run();
  return jsonResponse({ deleted: true, id });
}

/* ---------- entry ---------- */

export async function handleScheduledApi(request, env, url) {
  const now = Date.now();
  try {
    const auth = await authenticate(request, env, now);
    if (auth.response) return auth.response;

    const m = /^\/api\/scheduled-messages(?:\/(\d{1,15}))?\/?$/.exec(url.pathname);
    if (!m) return errorResponse(404, "not_found", "Unknown endpoint");
    const id = m[1] ? Number(m[1]) : null;
    const method = request.method;

    if (id === null) {
      if (method === "GET") return await list(env, url);
      if (method === "POST") return await create(request, env, now);
      return errorResponse(405, "method_not_allowed", "Use GET or POST on this path", {}, { Allow: "GET, POST" });
    }
    if (method === "GET") {
      const row = await getRow(env, id);
      return row ? jsonResponse({ data: present(row) }) : notFound(id);
    }
    if (method === "PUT" || method === "PATCH") return await update(request, env, id, now, method === "PUT");
    if (method === "DELETE") return await remove(env, id);
    return errorResponse(405, "method_not_allowed", "Use GET, PUT, PATCH or DELETE on this path", {}, { Allow: "GET, PUT, PATCH, DELETE" });
  } catch (e) {
    console.error("scheduled-api internal error:", e && e.message); // never log headers or credentials
    return errorResponse(500, "internal_error", "Unexpected server error");
  }
}
