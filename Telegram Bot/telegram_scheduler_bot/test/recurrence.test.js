import { test } from "node:test";
import assert from "node:assert/strict";
import { computeNext, formatLocal, initialDue, parseLocal } from "../src/recurrence.js";
import { ts } from "./helpers.js";

const next = (repeat, anchor, after) => formatLocal(computeNext(repeat, ts(anchor), ts(after)));

test("parseLocal: Riyadh local -> UTC epoch (UTC+3)", () => {
  assert.equal(parseLocal("2026-12-01T09:00").ms, Date.UTC(2026, 11, 1, 6, 0));
  assert.equal(parseLocal("2026-12-01 09:00:30").ms, Date.UTC(2026, 11, 1, 6, 0)); // minute precision
  assert.equal(parseLocal("2026-12-01T09:00+03:00").ms, Date.UTC(2026, 11, 1, 6, 0));
});

test("parseLocal rejects other offsets, impossible dates and garbage", () => {
  for (const bad of ["2026-12-01T09:00Z", "2026-12-01T09:00+00:00", "2026-02-30T09:00", "2026-12-01T24:00", "2026-13-01T09:00", "tomorrow", "", 5, null]) {
    assert.ok(parseLocal(bad).error, "should reject " + bad);
  }
});

test("formatLocal round-trips", () => {
  assert.equal(formatLocal(parseLocal("2026-03-01T01:00").ms), "2026-03-01T01:00");
  assert.equal(formatLocal(null), null);
});

test("monthly: day 31 falls back to the last day of short months and recovers", () => {
  const a = "2026-01-31T09:00";
  assert.equal(next("monthly", a, "2026-01-31T09:00"), "2026-02-28T09:00");
  assert.equal(next("monthly", a, "2026-02-28T09:00"), "2026-03-31T09:00"); // anchor day is not lost
  assert.equal(next("monthly", a, "2026-03-31T09:00"), "2026-04-30T09:00");
  assert.equal(next("monthly", a, "2026-04-30T09:00"), "2026-05-31T09:00");
});

test("monthly: day 30 and leap-year February", () => {
  assert.equal(next("monthly", "2027-01-30T08:00", "2027-01-30T08:00"), "2027-02-28T08:00");
  assert.equal(next("monthly", "2028-01-30T08:00", "2028-01-30T08:00"), "2028-02-29T08:00");
  assert.equal(next("monthly", "2028-01-29T08:00", "2028-02-29T08:00"), "2028-03-29T08:00");
});

test("monthly: year rollover and mid-month anchor", () => {
  assert.equal(next("monthly", "2026-01-15T10:30", "2026-12-20T00:00"), "2027-01-15T10:30");
  assert.equal(next("monthly", "2026-01-15T10:30", "2026-11-15T10:29"), "2026-11-15T10:30");
});

test("monthly: strictly after 'after' (no duplicate at the same instant)", () => {
  assert.equal(next("monthly", "2026-05-10T09:00", "2026-05-10T09:00"), "2026-06-10T09:00");
});

test("monthly: far in the future from an old anchor", () => {
  assert.equal(next("monthly", "2020-01-31T09:00", "2026-11-18T12:00"), "2026-11-30T09:00");
  assert.equal(next("monthly", "2020-01-31T09:00", "2026-11-30T09:00"), "2026-12-31T09:00");
});

test("uses the Riyadh calendar day, not the UTC day", () => {
  // 01:00 Riyadh on the 1st is 22:00 UTC on the previous day.
  assert.equal(next("monthly", "2026-03-01T01:00", "2026-03-01T01:00"), "2026-04-01T01:00");
  assert.equal(computeNext("monthly", ts("2026-03-01T01:00"), ts("2026-03-01T01:00")), Date.UTC(2026, 2, 31, 22, 0));
  assert.equal(next("monthly", "2026-01-31T00:30", "2026-01-31T00:30"), "2026-02-28T00:30");
});

test("yearly: Feb 29 -> Feb 28 in non-leap years, Feb 29 again in leap years", () => {
  const a = "2028-02-29T09:00";
  assert.equal(next("yearly", a, "2028-02-29T09:00"), "2029-02-28T09:00");
  assert.equal(next("yearly", a, "2029-02-28T09:00"), "2030-02-28T09:00");
  assert.equal(next("yearly", a, "2031-02-28T09:00"), "2032-02-29T09:00");
});

test("yearly: ordinary date", () => {
  assert.equal(next("yearly", "2026-07-04T20:00", "2026-07-04T20:00"), "2027-07-04T20:00");
  assert.equal(next("yearly", "2026-07-04T20:00", "2026-01-01T00:00"), "2026-07-04T20:00");
});

test("daily/weekly match the historical step-loop behaviour", () => {
  const legacy = (send, step, now) => { let n = send; while (n <= now) n += step; return n; };
  const send = ts("2026-11-01T09:00");
  for (const [repeat, step] of [["daily", 86400000], ["weekly", 604800000]]) {
    for (const now of [send, send + 1, send + step - 1, send + step, send + 10 * step + 5000]) {
      assert.equal(computeNext(repeat, send, now), legacy(send, step, now));
    }
  }
});

test("none has no next occurrence", () => {
  assert.equal(computeNext("none", ts("2026-11-01T09:00"), ts("2026-11-01T09:00")), null);
});

test("initialDue: past monthly/yearly jump forward, others keep legacy behaviour", () => {
  const now = ts("2026-11-18T12:00");
  assert.equal(formatLocal(initialDue("monthly", ts("2026-01-31T09:00"), now)), "2026-11-30T09:00");
  assert.equal(formatLocal(initialDue("yearly", ts("2026-02-01T09:00"), now)), "2027-02-01T09:00");
  assert.equal(initialDue("monthly", ts("2026-12-31T09:00"), now), ts("2026-12-31T09:00"));
  assert.equal(initialDue("daily", ts("2026-01-31T09:00"), now), ts("2026-01-31T09:00"));
  assert.equal(initialDue("none", ts("2026-01-31T09:00"), now), ts("2026-01-31T09:00"));
});
