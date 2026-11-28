// Deletes the old evening hadith messages, then uploads the morning-only parts.
// Run:  node sync-hadith.mjs   (Node 18+). Finished parts are skipped on re-run.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const BASE = (process.env.BASE || "https://telegram-scheduler-bot.alwaseela.workers.dev").replace(/\/$/, "");
const DIR = path.dirname(fileURLToPath(import.meta.url));
const API = BASE + "/api/scheduled-messages";

function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: hidden });
    if (hidden) {
      rl._writeToOutput = (s) => { if (!rl.muted) rl.output.write(s); };
    }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(a.trim()); });
    if (hidden) rl.muted = true;
  });
}

const password = process.env.ADMIN_PASSWORD || (await ask("ADMIN_PASSWORD: ", true));
const auth = "Basic " + Buffer.from("admin:" + password, "utf8").toString("base64");

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: auth, ...(body ? { "Content-Type": "application/json" } : {}) },
    body,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
}

function stop(msg) { console.error("\nSTOPPED: " + msg); process.exit(1); }

// 1) auth check
const probe = await call("GET", API + "?limit=1");
if (probe.status === 401) stop("wrong password (401). Do not retry many times: 5 wrong attempts lock the IP for 15 minutes.");
if (probe.status === 429) stop("too many failed attempts (429). Wait 15 minutes. " + probe.text);
if (probe.status !== 200) stop("unexpected response " + probe.status + " " + probe.text);

// 2) list everything and pick the old evening messages (title starts with "حديث المساء")
const all = [];
for (let offset = 0; ; offset += 200) {
  const r = await call("GET", `${API}?limit=200&offset=${offset}`);
  if (r.status !== 200) stop("list failed " + r.status + " " + r.text);
  all.push(...r.json.data);
  if (all.length >= r.json.pagination.total || r.json.data.length === 0) break;
}
const RESET = process.argv.includes("--reset") || process.env.RESET === "1";
const evening = all.filter((m) => typeof m.title === "string" && (RESET ? m.title.startsWith("حديث") : m.title.startsWith("حديث المساء")));
console.log(`Messages on server: ${all.length}. Hadith messages to delete: ${evening.length}`);

if (evening.length > 0) {
  console.log(`First: id ${evening[0].id}  |  Last: id ${evening.at(-1).id}`);
  const ok = process.env.CONFIRM_DELETE === "YES" ? "YES" : await ask("Type YES to delete them permanently (anything else skips): ");
  if (ok === "YES") {
    let n = 0;
    for (const m of evening) {
      const r = await call("DELETE", `${API}/${m.id}`);
      if (r.status === 200 || r.status === 404) n++;
      else stop(`delete failed for id ${m.id}: ${r.status} ${r.text}`);
    }
    console.log(`Deleted ${n} evening messages.`);
  } else {
    console.log("Skipped deleting.");
  }
}

// 3) upload every morning message whose title is not on the server yet (safe to re-run)
const file = path.join(DIR, "hadith-all-morning.json");
if (!fs.existsSync(file)) stop("hadith-all-morning.json must be next to this script");
const wanted = JSON.parse(fs.readFileSync(file, "utf8"));
const have = new Set();
for (let offset = 0; ; offset += 200) {
  const r = await call("GET", `${API}?limit=200&offset=${offset}`);
  if (r.status !== 200) stop("list failed " + r.status);
  r.json.data.forEach((m) => have.add(m.title));
  if (offset + 200 >= r.json.pagination.total) break;
}
const missing = wanted.filter((m) => !have.has(m.title));
console.log(`Morning messages in file: ${wanted.length}. Already on server: ${wanted.length - missing.length}. To upload: ${missing.length}`);
let uploaded = 0;
for (let i = 0; i < missing.length; i += 50) {
  const chunk = missing.slice(i, i + 50);
  const r = await call("POST", API, Buffer.from(JSON.stringify(chunk), "utf8"));
  console.log(`batch ${i / 50 + 1} (${chunk.length}) -> HTTP ${r.status}`);
  if (r.status !== 201) stop(r.text.slice(0, 600) + "\nFix the error and run again; messages already uploaded are skipped.");
  uploaded += chunk.length;
}
console.log(`\nDONE. Uploaded ${uploaded}. Total morning messages now: ${wanted.length}.`);
