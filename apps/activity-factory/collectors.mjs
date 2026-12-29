// Workspace extensions are host programs, not sandboxed plug-ins. Discovery and
// review only read data. Neither the worker nor the child imports a file by path.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { active, atomic, check, home, insert, iso, load, stat } from "./ledger.mjs";

const root = join(home, "collectors");
const valid = (id) => typeof id === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(id);
const maxSource = 65536;
const timeout = 30000;
const changed = "Collector changed. Review this version before enabling it.";
const unreadable = "Check the collector file. Use a regular, unlinked UTF-8 file up to 64 KiB.";
const info = (path) => lstatSync(path, { bigint: true });
const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs;

function read(path) {
  const dir = info(root);
  check(dir.isDirectory());
  const file = info(path);
  check(file.isFile() && file.nlink === 1n && file.size <= maxSource);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    check(same(file, fstatSync(fd, { bigint: true })));
    const data = Buffer.alloc(Number(file.size));
    check(readSync(fd, data) === data.length);
    check(same(file, info(path)) && same(dir, info(root)));
    return data;
  } finally {
    closeSync(fd);
  }
}

function snapshot(id) {
  check(valid(id), "Invalid collector ID.");
  if (process.platform === "win32") return { revision: null, issue: "Collectors require a POSIX host." };
  try {
    const data = read(join(root, `${id}.mjs`));
    const source = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(data);
    check(source.trim() && !source.includes("\0"));
    return { source, revision: createHash("sha256").update(data).digest("hex") };
  } catch {
    return { revision: null, issue: unreadable };
  }
}

export function inspect(id, revision) {
  const file = snapshot(id);
  check(file.revision && file.revision === revision, file.issue ?? changed);
  return file.source;
}

function configured(db) {
  if (!db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='collectors'").get()) return [];
  return db.prepare("SELECT * FROM collectors ORDER BY attempt,id").all();
}

function describe(id, row) {
  const { revision, issue } = snapshot(id);
  const { minutes, success, attempt, retry } = row;
  const enabled = !!row.enabled;
  const approved = enabled && revision !== null && revision === row.revision;
  return {
    id,
    revision,
    enabled,
    approved,
    minutes,
    issue: issue ?? (enabled && !approved ? changed : (row.issue ?? null)),
    success,
    attempt,
    retry,
  };
}

function discover() {
  try {
    return stat(root)?.isDirectory() ? readdirSync(root) : [];
  } catch {
    // Even if the directory is unreadable, configured rows must be visible and revocable.
    return [];
  }
}

export function list(db) {
  // Keep archived checkpoints, but only missing enabled scripts still need a control.
  const names = new Set(discover());
  const rows = new Map();
  for (const row of configured(db)) {
    if (row.enabled || names.has(`${row.id}.mjs`)) rows.set(row.id, row);
  }
  for (const name of names) {
    const id = name.slice(0, -4);
    if (name.endsWith(".mjs") && valid(id) && !rows.has(id))
      rows.set(id, { minutes: 15, success: null, attempt: null, retry: 0 });
  }
  return [...rows.keys()].sort((a, b) => a.localeCompare(b)).map((id) => describe(id, rows.get(id)));
}

// Called inside the setup transaction. Keep the checkpoint and any outstanding
// provider backoff across upgrades, disables, cadence changes and team restarts.
export function configure(db, { id, revision, enabled, minutes }) {
  check(valid(id) && typeof enabled === "boolean", "Check the collector settings.");
  check(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440, "Choose 1–1440 minutes.");
  if (enabled) inspect(id, revision);
  db.exec(`CREATE TABLE IF NOT EXISTS collectors(
    id TEXT PRIMARY KEY, revision TEXT, enabled INTEGER NOT NULL, minutes INTEGER NOT NULL, version TEXT NOT NULL,
    cursor TEXT, success TEXT, attempt TEXT, issue TEXT, retry INTEGER NOT NULL DEFAULT 0,
    lease TEXT, expires INTEGER NOT NULL DEFAULT 0
  ) STRICT`);
  db.prepare(`INSERT INTO collectors(id,revision,enabled,minutes,version) VALUES(?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, enabled=excluded.enabled,
    minutes=excluded.minutes, version=excluded.version, issue=NULL`).run(
    id,
    enabled ? revision : null,
    +enabled,
    minutes,
    randomUUID(),
  );
}

// Use a data URL for a single self-contained module. Send the verified source
// over a separate pipe, not argv (process listings) or stdin (the public API).
// If the host abruptly kills setup, an independent thread reaps the group
// even when the collector's main thread is stuck in a synchronous call.
const bootstrap = `
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
const parent = Number(process.argv[1]);
process.on('exit', () => {
  if (process.ppid !== parent) process.kill(-process.pid, 'SIGKILL');
});
new Worker(\`setInterval(() => {
  if (process.ppid !== \${parent}) process.kill(-process.pid, 'SIGKILL');
}, 500)\`, { eval: true }).unref();
await import('data:text/javascript;base64,' + readFileSync(3).toString('base64'));
`;

function terminate(child) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // The process group is already gone.
  }
}

class CollectorError extends Error {}

function run(source, input) {
  const { HOME, PATH } = process.env;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", bootstrap, String(process.pid)], {
    cwd: root,
    detached: true,
    env: { HOME, PATH: PATH?.split(delimiter).filter(isAbsolute).join(delimiter) || undefined },
    stdio: ["pipe", "pipe", "ignore", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    const stop = (message) => {
      terminate(child);
      child.stdout?.destroy();
      reject(new CollectorError(message));
    };
    const fail = () => stop("Collector process failed.");
    const timer = setTimeout(() => stop("Collector timed out after 30 seconds."), timeout);
    child.once("error", fail);
    child.once("exit", () => terminate(child)); // Don't leave descendants holding pipes open.
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new CollectorError("Collector process failed."));
    });
    child.stdout.on("error", fail).on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) stop("Collector output exceeded 1 MiB.");
      else chunks.push(chunk);
    });
    child.stdio[3].on("error", fail).end(source);
    child.stdin.on("error", fail).end(JSON.stringify(input));
  });
}

function field(value, limit) {
  check(typeof value === "string" && value.length <= limit && value.isWellFormed() && !value.includes("\0"));
  return value;
}
function line(value, limit) {
  check(field(value, limit).trim() && !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value));
}
function item(entry) {
  const { id, revision, title, kind, at, detail, url } = entry;
  line(id, 256);
  line(revision, 256);
  line(title, 300);
  line(kind, 64);
  check(typeof at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(at));
  const instant = iso(Date.parse(at));
  check(instant === at.replace(/(:\d\d)Z$/, "$1.000Z"));
  if (detail !== undefined) field(detail, 4000);
  if (url !== undefined) {
    line(url, 2048);
    const link = new URL(url);
    check(/^https:\/\//i.test(url) && !link.username && !link.password);
  }
  return { id, revision, title, kind, at: instant, detail, url };
}
function parse(data) {
  const { cursor, items, retryAfterMs = 0 } = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(data));
  if (cursor !== null) field(cursor, 8192);
  check(Array.isArray(items) && items.length <= 500);
  check(Number.isInteger(retryAfterMs) && retryAfterMs >= 0 && retryAfterMs <= 30 * 86400000);
  return { cursor, items: items.map(item), retryAfterMs };
}

function current(db, c, row) {
  const team = load(db);
  if (!active(team) || team.grant !== c.grant) return false;
  return db.prepare("SELECT 1 FROM collectors WHERE id=? AND version=? AND enabled=1").get(row.id, row.version);
}

function claim(db, c, row, manual) {
  if (!current(db, c, row)) return;
  const file = snapshot(row.id);
  if (!file.revision || file.revision !== row.revision) return { issue: file.issue ?? changed };
  const now = Date.now();
  const attempt = iso(now);
  const lease = randomUUID();
  const due = iso(now - row.minutes * 60000);
  const job = db
    .prepare(`UPDATE collectors SET attempt=?,lease=?,expires=?
    WHERE id=? AND expires<=? AND retry<=? AND (? OR attempt IS NULL OR attempt<=?) RETURNING cursor`)
    .get(attempt, lease, now + timeout + 5000, row.id, now, now, +manual, due);
  if (job) return { source: file.source, lease, input: { source: row.id, now: attempt, cursor: job.cursor } };
}

function finish(db, c, row, lease, { page, issue }) {
  const { id } = row;
  const released = db.prepare("UPDATE collectors SET lease=NULL,expires=0 WHERE id=? AND lease=?").run(id, lease);
  if (!released.changes || !current(db, c, row)) return;
  const file = snapshot(id);
  if (!file.revision || file.revision !== row.revision) return file.issue ?? changed;
  if (issue) {
    db.prepare("UPDATE collectors SET issue=? WHERE id=?").run(issue, id);
    return issue;
  }
  for (const entry of page.items) insert(db, `collector:${id}`, entry);
  const retry = page.retryAfterMs ? Date.now() + page.retryAfterMs : 0;
  db.prepare("UPDATE collectors SET cursor=?,success=?,retry=?,issue=NULL WHERE id=?").run(
    page.cursor,
    iso(),
    retry,
    id,
  );
  return null;
}

async function invoke(job) {
  try {
    return { page: parse(await run(job.source, job.input)) };
  } catch (error) {
    // Never forward arbitrary errors, stdout or stderr: they may contain private data.
    return { issue: error instanceof CollectorError ? error.message : "Collector returned an invalid page." };
  }
}

async function collect(db, c, row, manual) {
  const job = atomic(db, () => claim(db, c, row, manual));
  if (!job || job.issue) return job?.issue;
  const result = await invoke(job);
  const commit = (value) => atomic(db, () => finish(db, c, row, job.lease, value));
  try {
    return commit(result);
  } catch {
    // The page transaction rolled back. Record this source's failure separately.
    return commit({ issue: "Could not store the collector page. Checkpoint unchanged." });
  }
}

export async function poll(db, c, { id, manual }) {
  const queue = configured(db).filter((row) => row.enabled && (id === undefined || id === row.id));
  const result = { changed: false, issue: null };
  const worker = async () => {
    while (queue.length) {
      const row = queue.shift();
      const issue = await collect(db, c, row, manual === true);
      if (issue !== undefined) result.changed = true;
      if (issue) result.issue ??= `${row.id}: ${issue}`;
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  return result;
}
