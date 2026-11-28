-- Run ONCE on an existing database:
--   npm run db:migrate           (remote)
--   npm run db:migrate:local     (local dev DB)
-- New installs get all of this from schema.sql instead; do not run both.

-- Original (first) scheduled time. Needed so a monthly message set for the
-- 31st (or a yearly one for Feb 29) keeps its real day after short months.
ALTER TABLE messages ADD COLUMN anchor_at INTEGER;

-- Lets a message be paused/resumed (API + dashboard). Existing rows stay enabled.
ALTER TABLE messages ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;

-- Existing rows keep behaving identically: their anchor is their current due time.
UPDATE messages SET anchor_at = send_at WHERE anchor_at IS NULL;

-- Per-IP failed-login counter for the REST API (brute-force protection).
CREATE TABLE IF NOT EXISTS auth_failures (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  first_fail_at INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);
