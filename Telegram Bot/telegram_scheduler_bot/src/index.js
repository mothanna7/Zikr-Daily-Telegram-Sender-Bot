import { DASHBOARD_HTML, LOGIN_HTML } from "./dashboard.js";
import { REPEATS, computeNext, initialDue, isCalendarRepeat } from "./recurrence.js";
import { handleScheduledApi } from "./scheduled-api.js";

const enc = new TextEncoder();

/* ---------- Auth ---------- */
async function sessionToken(secret) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode("admin-session-v1"));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function isAuthed(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const cookie = request.headers.get("Cookie") || "";
  const m = cookie.match(/(?:^|;\s*)session=([a-f0-9]+)/);
  if (!m) return false;
  return safeEqual(m[1], await sessionToken(env.ADMIN_PASSWORD));
}

/* ---------- Helpers ---------- */
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });

const html = (body) =>
  new Response(body, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
    },
  });

async function getChannel(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key='channel_id'").first();
  return (row && row.value) || env.CHANNEL_ID || "";
}

/* ---------- Telegram ---------- */
const CAPTION_LIMIT = 1024; // Telegram photo caption limit
async function sendToTelegram(env, msg) {
  const chat = await getChannel(env);
  if (!env.BOT_TOKEN) return { ok: false, error: "BOT_TOKEN غير مضبوط" };
  if (!chat) return { ok: false, error: "لم يتم تحديد القناة في الإعدادات" };

  const image = msg.image_url && msg.image_url.trim();
  const call = async (method, payload) => {
    const res = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, parse_mode: "HTML", ...payload }),
    });
    const data = await res.json();
    return data.ok ? { ok: true } : { ok: false, error: data.description || "خطأ غير معروف من تيليجرام" };
  };

  try {
    // No image: plain message. Image + short text: one photo with caption (as before).
    if (!image) return await call("sendMessage", { text: msg.text, disable_web_page_preview: false });
    if (msg.text.length <= CAPTION_LIMIT) return await call("sendPhoto", { photo: image, caption: msg.text });

    // Image + long text: Telegram caps captions at 1024 characters, so send the
    // photo on its own and the full text as a separate message right after it.
    const photo = await call("sendPhoto", { photo: image });
    if (!photo.ok) return photo;
    const text = await call("sendMessage", { text: msg.text, disable_web_page_preview: true });
    return text.ok ? text : { ok: false, error: "أُرسلت الصورة لكن فشل إرسال النص: " + text.error };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

/* ---------- Scheduler ---------- */
// A monthly/yearly run that is overdue by more than this (bot was down) is
// skipped instead of being sent late; the schedule moves on to the next one.
function missedGraceMs(env) {
  const h = Number(env.MISSED_RUN_GRACE_HOURS);
  return (env.MISSED_RUN_GRACE_HOURS !== undefined && Number.isFinite(h) && h >= 0 ? h : 24) * 3600000;
}

async function deliver(env, msg) {
  const now = Date.now();

  // Next occurrence strictly after now (null => one-time message).
  // daily/weekly step from the current due time exactly as before;
  // monthly/yearly always derive from the original anchor (day-31 safe).
  const base = isCalendarRepeat(msg.repeat) ? (msg.anchor_at ?? msg.send_at) : msg.send_at;
  const nextAt = computeNext(msg.repeat, base, now);

  if (nextAt === null) {
    const result = await sendToTelegram(env, msg);
    await env.DB.prepare(
      `UPDATE messages SET status=?, send_at=?, last_error=?,
       sent_count = sent_count + ?, last_sent_at = ? WHERE id=?`
    ).bind(result.ok ? "sent" : "failed", msg.send_at, result.ok ? "" : result.error, result.ok ? 1 : 0, result.ok ? now : msg.last_sent_at || null, msg.id).run();
    return result;
  }

  // Recurring: claim this run FIRST by advancing send_at (guarded by the old
  // value). If another cron invocation already claimed it, changes === 0 and
  // we stop, so a run can never be sent twice.
  const claim = await env.DB.prepare(
    "UPDATE messages SET send_at=? WHERE id=? AND send_at=? AND status='pending' AND enabled=1"
  ).bind(nextAt, msg.id, msg.send_at).run();
  if (!claim.meta || !claim.meta.changes) return { ok: false, skipped: true };

  if (isCalendarRepeat(msg.repeat) && now - msg.send_at > missedGraceMs(env)) {
    const hours = Math.round(missedGraceMs(env) / 3600000);
    await env.DB.prepare("UPDATE messages SET last_error=? WHERE id=?")
      .bind("تم تخطي موعد فائت (تأخر أكثر من " + hours + " ساعة) والانتقال للموعد التالي", msg.id).run();
    return { ok: false, skipped: true };
  }

  const result = await sendToTelegram(env, msg);
  await env.DB.prepare(
    "UPDATE messages SET last_error=?, sent_count = sent_count + ?, last_sent_at = ? WHERE id=?"
  ).bind(result.ok ? "" : result.error, result.ok ? 1 : 0, result.ok ? now : msg.last_sent_at || null, msg.id).run();
  return result;
}

async function runDue(env) {
  const now = Date.now();
  const { results } = await env.DB.prepare(
    "SELECT * FROM messages WHERE status='pending' AND enabled=1 AND send_at <= ? ORDER BY send_at LIMIT 20"
  ).bind(now).all();
  for (const msg of results) await deliver(env, msg);
}

/* ---------- API ---------- */
function validate(body) {
  const text = String(body.text || "").trim();
  if (!text) return { error: "نص الرسالة مطلوب" };
  if (text.length > 4096) return { error: "النص أطول من 4096 حرفاً" };
  const sendAt = Number(body.send_at);
  if (!sendAt || isNaN(sendAt)) return { error: "وقت الإرسال غير صالح" };
  if (body.repeat != null && !REPEATS.includes(body.repeat)) {
    return { error: "قيمة التكرار غير صالحة (المسموح: " + REPEATS.join(", ") + ")" };
  }
  const repeat = body.repeat || "none";
  return {
    value: {
      title: String(body.title || "").trim().slice(0, 100),
      text,
      image_url: String(body.image_url || "").trim(),
      send_at: sendAt,
      repeat,
      // undefined => keep current (edit) / enabled (create)
      enabled: body.enabled === undefined ? undefined : body.enabled ? 1 : 0,
    },
  };
}

async function api(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  const idMatch = path.match(/^\/api\/messages\/(\d+)(\/send)?$/);

  if (path === "/api/messages" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT * FROM messages ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, send_at ASC"
    ).all();
    return json({ messages: results, channel: await getChannel(env), server_time: Date.now() });
  }

  if (path === "/api/messages" && method === "POST") {
    const v = validate(await request.json());
    if (v.error) return json({ error: v.error }, 400);
    const m = v.value;
    const now = Date.now();
    const r = await env.DB.prepare(
      "INSERT INTO messages (title, text, image_url, send_at, repeat, status, created_at, anchor_at, enabled) VALUES (?,?,?,?,?, 'pending', ?, ?, ?)"
    ).bind(m.title, m.text, m.image_url, initialDue(m.repeat, m.send_at, now), m.repeat, now, m.send_at, m.enabled === undefined ? 1 : m.enabled).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }

  if (idMatch && method === "PUT") {
    const v = validate(await request.json());
    if (v.error) return json({ error: v.error }, 400);
    const m = v.value;
    await env.DB.prepare(
      "UPDATE messages SET title=?, text=?, image_url=?, send_at=?, repeat=?, anchor_at=?, enabled=COALESCE(?, enabled), status='pending', last_error='' WHERE id=?"
    ).bind(m.title, m.text, m.image_url, initialDue(m.repeat, m.send_at, Date.now()), m.repeat, m.send_at, m.enabled ?? null, idMatch[1]).run();
    return json({ ok: true });
  }

  if (idMatch && method === "DELETE") {
    await env.DB.prepare("DELETE FROM messages WHERE id=?").bind(idMatch[1]).run();
    return json({ ok: true });
  }

  if (idMatch && idMatch[2] && method === "POST") {
    const msg = await env.DB.prepare("SELECT * FROM messages WHERE id=?").bind(idMatch[1]).first();
    if (!msg) return json({ error: "غير موجودة" }, 404);
    const r = await sendToTelegram(env, msg);
    if (r.ok) {
      await env.DB.prepare(
        "UPDATE messages SET sent_count = sent_count + 1, last_sent_at=?, last_error='' WHERE id=?"
      ).bind(Date.now(), msg.id).run();
      return json({ ok: true });
    }
    return json({ error: r.error }, 400);
  }

  if (path === "/api/settings" && method === "PUT") {
    const body = await request.json();
    const channel = String(body.channel_id || "").trim();
    await env.DB.prepare(
      "INSERT INTO settings (key,value) VALUES ('channel_id', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    ).bind(channel).run();
    return json({ ok: true });
  }

  if (path === "/api/test" && method === "POST") {
    const r = await sendToTelegram(env, {
      text: "✅ <b>اتصال ناجح</b>\nالبوت متصل بالقناة ولوحة التحكم تعمل بشكل صحيح.",
      image_url: "",
    });
    return r.ok ? json({ ok: true }) : json({ error: r.error }, 400);
  }

  return json({ error: "غير موجود" }, 404);
}

/* ---------- Entry ---------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD) return json({ error: "ADMIN_PASSWORD غير مضبوط" }, 500);
      if (!safeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        await new Promise((r) => setTimeout(r, 800));
        return json({ error: "كلمة المرور غير صحيحة" }, 401);
      }
      const token = await sessionToken(env.ADMIN_PASSWORD);
      return json({ ok: true }, 200, {
        "Set-Cookie": "session=" + token + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000",
      });
    }

    if (url.pathname === "/api/logout") {
      return json({ ok: true }, 200, {
        "Set-Cookie": "session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0",
      });
    }

    // REST API for programmatic access: HTTP Basic (admin + password) on every
    // request, no session/cookie. Handled before the cookie-based dashboard auth.
    if (url.pathname === "/api/scheduled-messages" || url.pathname.startsWith("/api/scheduled-messages/")) {
      return handleScheduledApi(request, env, url);
    }

    const authed = await isAuthed(request, env);

    if (url.pathname === "/"|| url.pathname === "/admin") {
      return html(authed ? DASHBOARD_HTML : LOGIN_HTML);
    }

    if (url.pathname.startsWith("/api/")) {
      if (!authed) return json({ error: "غير مصرح" }, 401);
      try {
        return await api(request, env, url);
      } catch (e) {
        return json({ error: String(e.message || e) }, 500);
      }
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDue(env));
  },
};