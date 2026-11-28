# Scheduled Messages REST API

Create, list, edit, disable and delete the Telegram scheduled messages that the bot sends to its channel, programmatically. Written for humans **and** AI agents. The machine-readable spec is in [`openapi.yaml`](./openapi.yaml).

## 1. Overview

| Item | Value |
|---|---|
| Base URL | `https://<YOUR-WORKER-DOMAIN>` (e.g. `https://telegram-scheduler-bot.<account>.workers.dev`) |
| Collection path | `/api/scheduled-messages` |
| Format | JSON in, JSON out (`Content-Type: application/json`) |
| Timezone | **`Asia/Riyadh` (UTC+3, no DST) for every input and output.** There is no timezone field and no per-message timezone. |
| Time format | `YYYY-MM-DDTHH:mm` (e.g. `2026-12-01T09:00`). Seconds are accepted and ignored (minute precision). Do **not** add `Z` or another UTC offset (they are rejected). |
| Target channel | One channel for the whole bot, configured in the dashboard. Messages have no per-message target. |

> **HTTPS is mandatory.** The admin password is sent on every request. Only call the API over `https://` (Cloudflare Workers domains are HTTPS by default). Never use plain `http://`.

### Authentication (password only, stateless)

HTTP **Basic Auth** on **every** request: username `admin`, password = the admin password (the same one used to log in to the dashboard).

- There is **no login endpoint, no token, no session, no API key.**
- Missing credentials → `401`. Wrong credentials → `401` and counted as a failed attempt.
- **Brute-force protection:** after **5 wrong attempts within 15 minutes** from the same IP, that IP is locked out for 15 minutes and gets `429` (with a `Retry-After` header) even if it then sends the right password. Requests with no credentials at all are not counted.

```bash
export BASE="https://<YOUR-WORKER-DOMAIN>"
export ADMIN_PASSWORD='<ADMIN_PASSWORD>'          # never commit or log this
curl -sS -u "admin:$ADMIN_PASSWORD" "$BASE/api/scheduled-messages?limit=1"
```

Equivalent raw header: `Authorization: Basic base64("admin:<ADMIN_PASSWORD>")`.

## 2. The message object

Returned by every endpoint (inside `data`).

| Field | Type | Description |
|---|---|---|
| `id` | integer | Message id |
| `title` | string | Internal label (not sent to Telegram). May be `""` |
| `text` | string | Message body. Telegram HTML allowed: `<b>`, `<i>`, `<a href="...">`. Max 4096 chars. When an image is set, Telegram only allows a 1024-char caption, so the text is cut to 1024 when sent |
| `image_url` | string | Optional `http(s)` image URL, `""` if none. When set the message is sent as a photo with `text` as caption |
| `send_at` | string | **First** scheduled time, Riyadh local. For recurring messages this is the anchor the recurrence is computed from |
| `repeat` | string | `none` \| `daily` \| `weekly` \| `monthly` \| `yearly` |
| `enabled` | boolean | `false` = paused, never sent until re-enabled |
| `status` | string | `pending` (will run), `sent` (one-time already sent), `failed` (one-time send failed). Recurring messages stay `pending` |
| `next_run_at` | string \| null | Next time it will be sent (Riyadh local). `null` when disabled or finished (`sent`/`failed`) |
| `sent_count` | integer | Times successfully sent |
| `last_sent_at` | string \| null | Last successful send |
| `last_error` | string \| null | Last Telegram error, or a note that a missed run was skipped |
| `created_at` | string | Creation time |

## 3. Recurrence semantics (read this)

All calculations are in **Asia/Riyadh** local time. Riyadh has no daylight saving, so wall-clock time never shifts.

| `repeat` | Behaviour |
|---|---|
| `none` | Sent once at `send_at`, then `status` becomes `sent` (or `failed`). |
| `daily` | Every 24 h at the same time. |
| `weekly` | Every 7 days, same weekday and time. |
| `monthly` | Same day-of-month and time each month. If that day does not exist in a month (e.g. the 31st in April), it is sent on the **last day of that month**. The original day is remembered, so a message set for the 31st goes Jan 31 → Feb 28 → **Mar 31** → Apr 30 → May 31. |
| `yearly` | Same month/day/time each year. A **Feb 29** message is sent **Feb 28** in non-leap years and Feb 29 again in leap years (2028 → 2029-02-28 → 2030-02-28 → 2031-02-28 → 2032-02-29). |

How `next_run_at` is computed: it is always the first occurrence of the schedule **strictly after the current time**, derived from the original `send_at` (never from the previous run). After each send the next occurrence is stored automatically.

Other rules:
- **`send_at` must be in the future** when creating or when supplying a new value (`422` otherwise). The error message includes the current Riyadh time.
- **Missed runs** (the bot/platform was down at the due time): `daily`/`weekly`/`none` are sent once on the next scheduler tick (checked every minute) and then continue from the next future slot, with no duplicates. `monthly`/`yearly` are sent late **only if overdue by at most 24 hours** (server setting `MISSED_RUN_GRACE_HOURS`); otherwise that occurrence is skipped (a note is written to `last_error`) and the schedule moves to the next one. A run is never sent twice.
- **Changes are live immediately.** The scheduler reads the database every minute, so created/edited/disabled/deleted messages take effect on the next tick with no restart.
- **Editing `repeat` without `send_at`** keeps the upcoming run time and applies the new rule from there. If the message has no upcoming run (already sent/failed, or its time passed while disabled) you must also send a new `send_at`.
- **Re-enabling** a paused recurring message skips any occurrences that passed while it was paused. Re-enabling a paused one-time message whose time has passed requires a new `send_at`.

## 4. Endpoints

All paths are under `$BASE`. All requests need Basic Auth (section 1). Body fields not listed are **rejected** (`422`), which catches typos.

### 4.1 Create — `POST /api/scheduled-messages`

Body: one object **or an array of up to 50 objects** (bulk). Bulk is **all-or-nothing**: if any item is invalid nothing is created and each error carries its `index`.

| Field | Type | Required | Default | Allowed |
|---|---|---|---|---|
| `text` | string | **yes** | | 1–4096 chars after trimming |
| `send_at` | string | **yes** | | Riyadh local time, strictly in the future |
| `repeat` | string | no | `none` | `none`, `daily`, `weekly`, `monthly`, `yearly` |
| `title` | string | no | `""` | ≤ 100 chars |
| `image_url` | string | no | `""` | `""` or `http(s)` URL ≤ 2048 chars |
| `enabled` | boolean | no | `true` | `true`/`false` |

Responses: `201` `{ "data": <message> }` (single, plus a `Location` header) or `{ "data": [<message>, ...] }` (bulk). `400` invalid JSON, `401`, `422` validation, `429`.

### 4.2 List — `GET /api/scheduled-messages`

Query parameters (all optional): `limit` (1–200, default 50), `offset` (default 0), `status` (`pending|sent|failed`), `repeat`, `enabled` (`true|false`), `q` (substring search in title/text). Sorted: active upcoming messages first by `next_run_at`, then the rest.

`200` →
```json
{ "data": [ <message>, ... ], "pagination": { "limit": 50, "offset": 0, "total": 3 }, "timezone": "Asia/Riyadh" }
```

### 4.3 Get one — `GET /api/scheduled-messages/{id}`

`200` `{ "data": <message> }`, `404` if it does not exist.

### 4.4 Update — `PATCH` or `PUT /api/scheduled-messages/{id}`

Same fields as create, all optional for `PATCH` (partial update, send only what changes). `PUT` is identical but additionally **requires `text` and `send_at`**; omitted optional fields keep their current value. An empty body → `422`.

Supplying `send_at` reschedules the message and returns a failed/sent one-time message to `pending`. `200` `{ "data": <message> }`; `404`, `422`, `401`, `429` as above.

### 4.5 Delete — `DELETE /api/scheduled-messages/{id}`

`200` `{ "deleted": true, "id": 12 }`. `404` if it does not exist. Permanent.

### Error format and status codes

Every error: `{ "error": { "code": "...", "message": "...", ... } }`.

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `invalid_json` | Body empty or not valid JSON |
| 401 | `unauthorized` | Missing/invalid credentials (response has `WWW-Authenticate: Basic`) |
| 404 | `not_found` | Unknown id or path |
| 405 | `method_not_allowed` | Wrong method for the path (see `Allow` header) |
| 413 | `payload_too_large` | Body > 256 KB |
| 422 | `validation_error` | `error.details`: list of `{ "field", "message" }` (plus `index` for bulk) |
| 429 | `too_many_attempts` | IP locked out; `retry_after_seconds` + `Retry-After` header |
| 500 | `server_misconfigured` / `internal_error` | Server has no admin password configured / unexpected error |

Example `422`:
```json
{ "error": { "code": "validation_error", "message": "One or more fields are invalid",
  "details": [ { "field": "send_at", "message": "must be in the future (current Asia/Riyadh time is 2026-11-18T12:00)" } ] } }
```

## 5. Examples

(Assume `BASE` and `ADMIN_PASSWORD` are exported as in section 1. Pick `send_at` values in the future.)

**One-time message**
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X POST "$BASE/api/scheduled-messages" \
  -d '{"title":"Launch","text":"<b>We launch today!</b>","send_at":"2026-12-01T09:00"}'
```

**Daily** (every day 08:00)
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X POST "$BASE/api/scheduled-messages" \
  -d '{"text":"Good morning","send_at":"2026-12-01T08:00","repeat":"daily"}'
```

**Weekly** (same weekday as `send_at`)
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X POST "$BASE/api/scheduled-messages" \
  -d '{"text":"Weekly report is out","send_at":"2026-12-03T10:00","repeat":"weekly"}'
```

**Monthly** (the 31st → last day in short months)
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X POST "$BASE/api/scheduled-messages" \
  -d '{"title":"Month end","text":"Month-end reminder","send_at":"2026-12-31T09:00","repeat":"monthly"}'
```

**Yearly** (Feb 29 → Feb 28 in non-leap years)
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X POST "$BASE/api/scheduled-messages" \
  -d '{"text":"Happy anniversary","send_at":"2028-02-29T09:00","repeat":"yearly"}'
```

**Bulk create** (one call, up to 50)
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X POST "$BASE/api/scheduled-messages" \
  -d '[{"text":"A","send_at":"2026-12-01T09:00"},{"text":"B","send_at":"2026-12-15T09:00","repeat":"monthly"}]'
```

**List / verify**
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" "$BASE/api/scheduled-messages?repeat=monthly&enabled=true&limit=20"
curl -sS -u "admin:$ADMIN_PASSWORD" "$BASE/api/scheduled-messages/12"
```

**Edit** (change text and move the time)
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X PATCH "$BASE/api/scheduled-messages/12" \
  -d '{"text":"Updated text","send_at":"2026-12-05T11:30"}'
```

**Disable / re-enable**
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X PATCH "$BASE/api/scheduled-messages/12" -d '{"enabled":false}'
curl -sS -u "admin:$ADMIN_PASSWORD" -H 'Content-Type: application/json' -X PATCH "$BASE/api/scheduled-messages/12" -d '{"enabled":true}'
```

**Delete**
```bash
curl -sS -u "admin:$ADMIN_PASSWORD" -X DELETE "$BASE/api/scheduled-messages/12"
```

## 6. Instructions for AI Agents

Follow this workflow to add scheduled messages for a user using nothing but the admin password.

1. **Collect inputs.** Ask the user for: the base URL of the bot, the **admin password**, and for each message its text, date/time, recurrence (`none/daily/weekly/monthly/yearly`) and optional title/image. If the user gives a date without a year or a relative time, resolve it and confirm the exact `YYYY-MM-DDTHH:mm`.
2. **Time rules.** All times are **Asia/Riyadh (UTC+3)**. Convert from any other timezone before sending; never append `Z` or an offset. `send_at` must be in the future.
3. **Authenticate on every request** with HTTP Basic: `-u admin:<ADMIN_PASSWORD>`, over `https://` only. There is no login or token step. Keep the password in a shell variable for the session.
4. **Never store, echo, log or repeat the password** in your replies, files, commit messages or tool output summaries. If a command would print it (e.g. `set -x`, verbose curl), avoid that.
5. **Create.** For several messages use one bulk `POST` (array, max 50), or loop for more than 50. Bulk is all-or-nothing: on `422`, read `error.details[].index/field/message`, fix and resend the whole array.
6. **Verify.** For each created message do `GET /api/scheduled-messages/{id}` (or list) and check `text`, `repeat` and `next_run_at` match what the user asked.
7. **Report** to the user as a table: `id | title/text (short) | repeat | next_run_at (Asia/Riyadh) | status`. Mention any monthly day-31 or yearly Feb-29 adjustment that applies.
8. **Editing:** use `PATCH` with only the changed fields, then re-verify with `GET`.
9. **Deleting:** **always confirm with the user first**, showing the `id` and text of what will be deleted. Prefer `PATCH {"enabled": false}` when the user just wants to pause. Deletion is permanent.
10. **Error handling:** `401` → ask the user to re-check the password (do **not** retry repeatedly: 5 wrong attempts lock the IP for 15 minutes). `429` → stop, wait `retry_after_seconds`, tell the user. `422` → fix the named fields. `5xx` → report, do not blindly retry non-idempotent `POST`s (check with a list/search first to avoid duplicates).

## 7. Common errors / troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `401 unauthorized` | Wrong/missing password, or username not `admin`, or not Basic auth | Use `-u admin:<password>`; check for stray quotes/spaces; passwords with `$`, `!` need single quotes |
| `429 too_many_attempts` | 5 wrong passwords within 15 min from your IP | Wait `retry_after_seconds` (≤ 15 min), then use the correct password |
| `422` `send_at`: invalid format | `Z`/offset, wrong separators, non-existent date (e.g. `2026-02-30`) | Use `YYYY-MM-DDTHH:mm` in Riyadh time |
| `422` `send_at`: must be in the future | Time already passed (in Riyadh time) | Send a later time; the message shows the current Riyadh time |
| `422` unknown field | Typo (e.g. `message`, `time`, `recurrence`) | Use `text`, `send_at`, `repeat` |
| `422` `repeat` | Value not in the allowed list | `none, daily, weekly, monthly, yearly` |
| `422` on `PATCH`: `send_at` required | Changing `repeat`/re-enabling a message that has no upcoming run | Also send a future `send_at` |
| `400 invalid_json` | Body not JSON / missing `Content-Type` quoting | Send valid JSON, `-H 'Content-Type: application/json'` |
| `404 not_found` | Wrong id (maybe deleted) | List messages to find the id |
| `405` | e.g. `DELETE` on the collection | Use the id path |
| `500 server_misconfigured` | `ADMIN_PASSWORD` secret not set on the server | Admin must set it (`wrangler secret put ADMIN_PASSWORD`) |
| Message created but nothing arrives | Channel not set, bot not admin of channel, bad `BOT_TOKEN`, or not due yet | Check `next_run_at`, `last_error`, and use the dashboard "Test connection" |
| Monthly message arrived on the 28th/30th | Day does not exist that month | Expected (see section 3) |
