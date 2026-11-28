// Recurrence + time helpers. Pure functions, no I/O.
// The whole system runs on ONE fixed timezone: Asia/Riyadh (UTC+3, no DST).
// Times are stored as UTC epoch milliseconds; "local" strings are Riyadh time.

export const TZ = "Asia/Riyadh";
export const TZ_OFFSET_MS = 3 * 3600000;
export const REPEATS = ["none", "daily", "weekly", "monthly", "yearly"];

const FIXED_STEP = { daily: 86400000, weekly: 604800000 };
const MONTH_STEP = { monthly: 1, yearly: 12 };

export const isCalendarRepeat = (repeat) => repeat in MONTH_STEP;

function daysInMonth(year, month0) {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

// Riyadh wall-clock parts for a UTC epoch (ms).
export function riyadhParts(ms) {
  const d = new Date(ms + TZ_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth(),
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
  };
}

// k-th occurrence (k >= 0) of a monthly/yearly schedule started at anchorMs.
// If the anchor day does not exist in the target month (31st, Feb 29) the
// LAST day of that month is used. The anchor day is never "forgotten":
// every occurrence is derived from the anchor, not from the previous run.
function calendarOccurrence(anchorMs, stepMonths, k) {
  const p = riyadhParts(anchorMs);
  const total = p.mo + k * stepMonths;
  const year = p.y + Math.floor(total / 12);
  const month0 = ((total % 12) + 12) % 12;
  const day = Math.min(p.d, daysInMonth(year, month0));
  return Date.UTC(year, month0, day, p.h, p.mi) - TZ_OFFSET_MS;
}

// First occurrence strictly AFTER `afterMs`. `anchorMs` is the original
// (first) scheduled time. Returns null for repeat "none".
export function computeNext(repeat, anchorMs, afterMs) {
  if (repeat in FIXED_STEP) {
    if (anchorMs > afterMs) return anchorMs;
    const step = FIXED_STEP[repeat];
    return anchorMs + (Math.floor((afterMs - anchorMs) / step) + 1) * step;
  }
  if (repeat in MONTH_STEP) {
    const step = MONTH_STEP[repeat];
    if (anchorMs > afterMs) return anchorMs;
    const a = riyadhParts(anchorMs);
    const b = riyadhParts(afterMs);
    const monthsBetween = (b.y - a.y) * 12 + (b.mo - a.mo);
    let k = Math.max(0, Math.floor(monthsBetween / step) - 1);
    while (calendarOccurrence(anchorMs, step, k) <= afterMs) k++;
    return calendarOccurrence(anchorMs, step, k);
  }
  return null;
}

// Initial due time for a message being created/edited.
// - none/daily/weekly keep the historical behaviour (a past time fires on the
//   next cron tick).
// - monthly/yearly with a past anchor jump straight to the next occurrence,
//   so that a past "start date" never triggers an unexpected immediate send.
export function initialDue(repeat, sendAtMs, nowMs) {
  if (isCalendarRepeat(repeat) && sendAtMs <= nowMs) {
    return computeNext(repeat, sendAtMs, nowMs);
  }
  return sendAtMs;
}

/* ---------- Riyadh local time <-> epoch ---------- */

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:\+03:00)?$/;

// Accepts "YYYY-MM-DDTHH:mm[:ss]" (or with a space), optionally ending in the
// Riyadh offset "+03:00". Anything else (Z, other offsets) is rejected so the
// caller can never silently shift the time. Precision is one minute.
export function parseLocal(str) {
  if (typeof str !== "string") return { error: "must be a string like 2026-12-01T09:00 (Asia/Riyadh)" };
  const m = LOCAL_RE.exec(str.trim());
  if (!m) return { error: "invalid format, expected YYYY-MM-DDTHH:mm in Asia/Riyadh local time (no 'Z' or other UTC offset)" };
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] || "0"].map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (
    probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d ||
    h > 23 || mi > 59 || s > 59
  ) {
    return { error: "not a valid calendar date/time" };
  }
  return { ms: Date.UTC(y, mo - 1, d, h, mi) - TZ_OFFSET_MS };
}

const p2 = (n) => String(n).padStart(2, "0");

// epoch ms -> "YYYY-MM-DDTHH:mm" in Asia/Riyadh.
export function formatLocal(ms) {
  if (ms == null) return null;
  const p = riyadhParts(ms);
  return `${p.y}-${p2(p.mo + 1)}-${p2(p.d)}T${p2(p.h)}:${p2(p.mi)}`;
}
