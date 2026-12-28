// Called from the trusted page, never by the library. Stdin is the action
// and the revisions the owner saw, not a path, credential or shell command.
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { acquire, local, populate, save } from "./desk.mjs";

const active = ".active";
const file = "desk.json";
const service = "../services/github-reviews";
const login = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const command = (id, key) => `#!/bin/sh\n# ${key}\nexec node github-reviews/desk.mjs watch ${id}\n`;
const write = (path, bytes) => writeFileSync(path, bytes, { flag: "wx", flush: true, mode: 0o600 });
const changed = "The desk changed. Check the current settings before trying again.";

function check(path, expected) {
  const bytes = local(path) ? readFileSync(path) : null;
  const actual = bytes ? `sha256:${createHash("sha256").update(bytes).digest("hex")}` : null;
  if (actual !== expected) throw Error(changed);
  return bytes?.toString("utf8");
}

function saved(bytes) {
  try {
    const d = JSON.parse(bytes);
    if (
      uuid.test(d.instance) &&
      typeof d.login === "string" &&
      login.test(d.login) &&
      ["demo", "snapshot", "live"].includes(d.mode) &&
      Array.isArray(d.prs)
    )
      return d;
  } catch {
    // The parser's diagnostic could contain private PR data.
  }
  throw Error("Check github-reviews/desk.json. It doesn’t look like a saved review desk.");
}

function registration() {
  const dir = lstatSync("../services", { throwIfNoEntry: false });
  if (dir && !dir.isDirectory()) throw Error("Expected a local services directory.");
  return local(service) ? readFileSync(service, "utf8") : null;
}

function stop(marker) {
  const [, key, instance] =
    marker?.match(/^#!\/bin\/sh\n# (\S+)\nexec node github-reviews\/desk.mjs watch (\S+)\n$/) ?? [];
  if (!uuid.test(key) || !uuid.test(instance)) throw Error("Check github-reviews/.active before continuing.");
  const registered = registration();
  if (registered !== null) {
    if (registered !== marker) throw Error("The service was edited. Check services/github-reviews before stopping.");
    unlinkSync(service);
  }
  // The host observes removal and cancels the whole service process group.
  // Don't release the library interlock while a poll is still in flight.
  acquire("watch").close();
  release(marker);
}

function release(marker) {
  if (local(active) && readFileSync(active, "utf8") === marker) unlinkSync(active);
}

function create({ mode, login: account }) {
  if (mode === "demo") return { instance: randomUUID(), login: "pilot", mode, prs: [] };
  if (!["snapshot", "live"].includes(mode) || typeof account !== "string" || !login.test(account))
    throw Error("Enter the GitHub username used by gh on the host.");
  return { instance: randomUUID(), login: account, mode, prs: [] };
}

function configure(request, bytes) {
  const { action } = request;
  if (action === "create" && bytes === undefined) return create(request);
  const desk = saved(bytes);
  if (action === "erase") return desk;
  if (desk.mode === "demo" || !["start", "refresh"].includes(action)) throw Error(changed);
  if (action === "start") desk.mode = "live";
  return desk;
}

function begin() {
  // The library acquires the same exclusive file for removal. It may
  // already have finished removing us before we acquired it.
  if (!local("setup.mjs") || !local("desk.mjs")) throw Error("Re-add GitHub Reviews from the library.");
  if (registration() !== null) throw Error("Check the existing services/github-reviews file first.");
  // A new epoch even on failed attempts: stale tabs cannot replay a
  // start after stop, or an old first connection after erase.
  const next = ".epoch." + randomUUID();
  write(next, randomUUID());
  renameSync(next, ".epoch");
}

function apply(request, bytes) {
  const desk = configure(request, bytes);
  const marker = command(desk.instance, randomUUID());
  write(active, marker);
  let keep = false;
  try {
    begin();
    if (request.action === "erase") {
      if (local(file + ".next")) unlinkSync(file + ".next");
      unlinkSync(file);
      return;
    }
    populate(desk);
    check(file, request.data);
    if (!local(active) || readFileSync(active, "utf8") !== marker) throw Error(changed);
    save(desk);
    if (desk.mode !== "live" || request.action === "refresh") return;
    if (registration() !== null) throw Error("Check services/github-reviews before starting.");
    mkdirSync("../services", { recursive: true, mode: 0o700 });
    write(service, marker);
    keep = true;
    chmodSync(service, 0o700);
  } finally {
    if (!keep) release(marker);
  }
}

function run(request) {
  if (parseInt(process.versions.node) < 26) throw Error("GitHub Reviews needs Node.js 26 or newer.");
  const lock = acquire("writer");
  try {
    const marker = check(active, request.active);
    if (request.action === "stop") return stop(marker);
    if (marker !== undefined) throw Error("Stop polling or finish interrupted setup first.");
    const epoch = check(".epoch", request.epoch);
    if (epoch !== undefined && !uuid.test(epoch)) throw Error("Check the modified github-reviews/.epoch file.");
    apply(request, check(file, request.data));
  } finally {
    lock.close();
  }
}

try {
  run(JSON.parse(readFileSync(0, "utf8")));
  console.log('{"ok":true}');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
