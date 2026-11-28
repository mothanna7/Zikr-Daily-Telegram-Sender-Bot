# Session Handoff: Telegram Scheduler Bot + Daily Hadith Project

Purpose: everything a new AI assistant needs to continue this work. Period covered: 2026-11-18 to 2026-11-27.
No secrets are included. The admin password was never shared with the assistant and must never be stored or printed.

---

## 1. User context (relevant to this work)

- Owner of a Telegram channel bot, deployed on Cloudflare Workers. Based in Riyadh, timezone **Asia/Riyadh (UTC+3, no DST)**.
- Works on **Windows** (CMD mostly, PowerShell possible). CMD syntax: `set VAR=value`, `%VAR%`. PowerShell: `$VAR`, `curl.exe`. A `$BASE` typed in CMD caused `curl: (3) Bad hostname`; this was fixed by using `%BASE%`.
- Project folder on the user machine: `D:\AI\Telegram Bot\telegram_scheduler_bot`. Deploys with `npm run deploy` (wrangler 3). Node is installed (wrangler needs it).
- Live worker: `https://telegram-scheduler-bot.alwaseela.workers.dev`
- D1 database: `scheduler-db` (binding `DB`).
- Communication preference: replies in **Arabic**, concise, no verbosity; technical terms in English inline.

---

## 2. Part A: Engineering task (DONE)

Original task: in the existing Cloudflare Worker + D1 Telegram scheduler bot, add monthly and yearly recurrence (bot logic + dashboard UI), a secure stateless REST API for scheduled messages, documentation for AI agents, an OpenAPI spec, and tests.

### Fixed decisions
- Timezone Asia/Riyadh everywhere; input/output are Riyadh local strings `YYYY-MM-DDTHH:mm`; stored as UTC epoch ms; offset fixed at +3h.
- Auth: HTTP Basic, username `admin`, password = the existing admin password. No login/token/session/API key.
- Constant-time compare, brute-force protection (429), structured errors, bulk create, no breaking changes, no secrets in code/docs/logs.

### Recurrence rules
- `repeat` values: `none`, `daily`, `weekly`, `monthly`, `yearly`.
- `monthly`: same day-of-month; falls back to the last day of shorter months (31st: Jan 31 -> Feb 28 -> Mar 31).
- `yearly`: same month and day; Feb 29 falls back to Feb 28 in non-leap years.
- Next run is derived from the original anchor (`anchor_at`) and is strictly after now.
- `daily`/`weekly` keep the legacy step-from-`send_at` behaviour.
- A monthly/yearly run overdue by more than `MISSED_RUN_GRACE_HOURS` (default 24) is skipped (note in `last_error`) and the schedule moves on.
- Duplicate prevention: atomic claim `UPDATE messages SET send_at=? WHERE id=? AND send_at=? AND status='pending' AND enabled=1` before sending; skip if `meta.changes == 0`.

### Auth / brute force
- SHA-256-hash constant-time comparison. `auth_failures` table in D1: 5 wrong attempts in 15 min -> 15 min lock, `429` + `Retry-After`. Requests with no credentials are not counted. IP source: `CF-Connecting-IP`.

### REST API
`/api/scheduled-messages[/{id}]`
- `GET` list (`limit` 1-200, `offset`, `status`, `repeat`, `enabled`, `q`) / `GET {id}`
- `POST` single or bulk (up to 50, all-or-nothing, returns 201)
- `PATCH` / `PUT` update
- `DELETE {id}` -> `200 {"deleted":true,"id":N}`
- Fields: `title` (max 100), `text` (max 4096), `image_url` (empty or http(s) URL), `send_at`, `repeat`, `enabled`. Unknown fields are rejected.
- Errors: `{error:{code,message,details?}}` with 400/401/404/405/413/422/429/500.
- List response: `{data:[...], pagination:{limit,offset,total}, timezone:"Asia/Riyadh"}`.

### Files (project repo)
- `src/recurrence.js` (new): `computeNext`, `initialDue`, `parseLocal`, `formatLocal`, `isCalendarRepeat`, constants.
- `src/scheduled-api.js` (new): API handler, auth, validation, CRUD.
- `src/index.js` (modified): `sendToTelegram`, `deliver` (claim-then-send), `runDue` (filters `enabled=1`), dashboard routes, API routed before cookie auth.
- `src/dashboard.js` (modified): Arabic/RTL UI, monthly/yearly options, enabled checkbox, Riyadh time helpers.
- `schema.sql` (modified): `anchor_at INTEGER`, `enabled INTEGER NOT NULL DEFAULT 1`, `auth_failures` table.
- `migrations/0001_monthly_yearly_and_api.sql`: one-time migration for an existing DB (adds columns, backfills `anchor_at = send_at`, creates `auth_failures`).
- `package.json` scripts: `db:migrate`, `db:migrate:local`, `test` (`node --no-warnings --test "test/*.test.js"`), `deploy`.
- `test/` : `helpers.js` (in-memory D1 shim over `node:sqlite`, Telegram stub), `recurrence.test.js`, `api.test.js`, `scheduler.test.js`. **65 tests, all passing** (Node 22).
- `API_DOCUMENTATION.md` (English, includes "Instructions for AI Agents" and troubleshooting) and `openapi.yaml`.
- Env vars: `ADMIN_PASSWORD`, `BOT_TOKEN`, `CHANNEL_ID` (existing); `MISSED_RUN_GRACE_HOURS` (optional).
- `wrangler.toml`: cron `* * * * *`, D1 binding `DB`. Real `database_id` is in the user's file (not here).

### Deployment commands (user side)
```
npm run db:migrate     # once, existing DB only (done earlier if the user followed it)
npm run deploy
```
Test the API (CMD):
```
set BASE=https://telegram-scheduler-bot.alwaseela.workers.dev
set ADMIN_PASSWORD=<password>
curl -sS -u "admin:%ADMIN_PASSWORD%" "%BASE%/api/scheduled-messages?limit=1"
```

---

## 3. Part B: Image + long text fix (DONE, deployed 2026-11-23)

Problem: Telegram photo captions are limited to 1024 characters; the old code did `caption: msg.text.slice(0, 1024)` and silently truncated.

New behaviour in `sendToTelegram` (`src/index.js`):
- No image -> `sendMessage`.
- Image and `text.length <= 1024` -> one `sendPhoto` with caption (unchanged).
- Image and text > 1024 -> `sendPhoto` alone, then `sendMessage` with the full text.
- If the photo fails -> text is not sent, error recorded. If the photo succeeds and the text fails -> error says the photo was sent (a retry may repeat the photo).
- 5 new tests added; docs line for `image_url` updated.
- The user ran `npm run deploy`; wrangler printed `Uploaded telegram-scheduler-bot` and a Version ID (`155c5727-171f-46bf-9ed3-6b607d1a11be`). A live test (photo + >1024 chars) was suggested but its result was not reported.
- Note: Telegram's 4096-char limit for a plain text message is not handled (no chunking). Out of scope so far.

---

## 4. Part C: Daily hadith project (DONE, upload status unknown)

Goal: daily Telegram messages of hadiths from Sahih al-Bukhari, built from the user's CSV `sahih_al-bukhari_ahadith.utf8.csv`, repeating **yearly**.

### Evolution of the request
1. First 6 hadiths, two per day (morning 8 AM, evening 8 PM), for 1-3 Jan.
2. 86 hadiths for 19 Nov - 31 Dec 2026 (two per day).
3. 114 hadiths for 4 Jan - 1 Mar 2027 (two per day). Only 114 clean ones were found for that range, so the user was asked how to fill the rest.
4. User decision: **switch to one hadith per day, morning only (8 AM)**, reuse all previous hadiths, and add more with relaxed criteria (prayer, fasting, funeral, practical rulings allowed) to cover the whole year.
5. Result: **365 messages, one per day**, 19 Nov 2026 -> 18 Nov 2027 as the first cycle, then repeating yearly. Feb 29 intentionally excluded (yearly fallback would collide with Feb 28).

### Message format (final)
```
حديث الصباح اليوم
{day} {month-ar} 8 ص

{sanad} <b>{matn after "قال/يقول رسول الله صلى الله عليه وسلم"}</b>

أخرجه البخاري
```
- Full sanad kept, matn in `<b>` (bot uses `parse_mode: HTML`), footer "أخرجه البخاري".
- JSON entry: `{"title":"حديث الصباح - 4 يناير","text":"...","send_at":"2027-01-04T08:00","repeat":"yearly","enabled":true}`.
- Dates from 19 Nov to 31 Dec use year 2026; all other dates use 2027.
- All messages are under Telegram's 4096 limit (max about 1900 chars).

### Selection method (CSV -> hadiths)
- Split sanad and matn at the last occurrence of `صلى الله عليه وسلم (قال|يقول) `.
- Cut trailing commentary (`تابعه|رواه|وقال|...`) and trailing `قال <name>` tails.
- Filter by Arabic word-boundary ban lists (transactions, inheritance, technical fiqh fragments) in the first rounds; relaxed in the last round.
- Dedupe by the first 40 characters of the matn across all used hadiths.
- Manual review of every selected hadith. Removed: compound narrations (a second hadith inside the sanad part), fragments, matn starting mid-sentence.
- Hadith ids follow the CSV's own numbering, not necessarily standard editions. The text is verbatim from the CSV and **was not reviewed by a hadith specialist** (the user was told this).

### Deliverables (sent to the user)
- `hadith-365.zip` containing:
  - `hadith-all-morning.json`: all 365 messages (this is the source of truth).
  - `sync-hadith.mjs`: Node script (Node 18+). Prompts for the admin password (hidden), lists messages, deletes old "حديث المساء" evening messages after typing `YES`, then uploads every morning message whose title is not already on the server (batches of 50). Idempotent; safe to re-run. `--reset` (or `RESET=1`) deletes **all** messages whose title starts with "حديث" first, then uploads all 365.
  - `sync-hadith.bat`: runs `node sync-hadith.mjs`.
  - `sync-hadith-reset.bat`: runs `node sync-hadith.mjs --reset`.
- Tested locally on a mock server in three server states (everything uploaded, partially uploaded, empty): always ended with 365 unique yearly morning messages and 0 evening ones. The `.bat` wrappers could not be tested on Linux.
- Older files from earlier steps (superseded): `hadith-messages.json` (6), `hadith-nov19-dec31-part1/2.json` (86), `hadith-2027-part01..03.json` (114), `upload-all.bat`, `hadith-2027.zip`.

### Current state / unknowns
- The user asked for the delete-first command ("delete the 86 and 6 first, then what do I do"); the answer was to run `sync-hadith-reset.bat` (or `node sync-hadith.mjs --reset`) and then verify `pagination.total == 365`.
- It is **not confirmed** whether the user ran it or what the result was. Verify with: `GET /api/scheduled-messages?limit=1` -> `total`, and `GET ...?q=حديث المساء` should be empty.
- Expected first send: 2026-11-19 08:00 Riyadh. (That date has now passed; confirm the channel received it.)

---

## 5. Known issues and notes

- Brute force lock: 6 wrong passwords from one IP lock it for 15 minutes (429). During local e2e testing the `auth_failures` table was cleared manually.
- `npm run .dev` is not a script (the user ran it by mistake); local dev is `npx wrangler dev`.
- Do not store or print the user's admin password. Do not commit `.dev.vars`.
- Sandbox-only helper scripts (not delivered, not needed): `build2.py`, `build3.py`, `build4.py`, `select3.py`, `sel5.py`, `/tmp/val2.mjs` (validates JSON via the real handler with a frozen clock).

## 6. Suggested next steps

1. Confirm the 365 messages are on the server (`total` = 365, no "حديث المساء" titles).
2. Confirm that the 2026-11-19 08:00 message was delivered and that the bold formatting renders.
3. Run the image + long-text live test, then delete the test message.
4. Optional: chunking for plain messages over 4096 characters; a hadith specialist review of the text; a better source with chapter titles for thematic ordering.
