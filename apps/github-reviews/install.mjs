import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";

const [, , mode, home, login] = process.argv;
if (
  !["demo", "live", "snapshot", "remove"].includes(mode) ||
  !home ||
  !isAbsolute(home) ||
  (["live", "snapshot"].includes(mode) && !/^[-\w]+$/.test(login ?? ""))
)
  throw Error("Usage: node install.mjs demo|live|snapshot|remove /absolute/shared [github-login]");
const dir = join(home, "github-reviews");
const service = join(home, "services/github-reviews");
const view = join(home, "instruments/Reviews.html");
const manifest = join(dir, "installed.json");
const targets = [service, view];
if (mode === "remove") {
  const files = JSON.parse(readFileSync(manifest, "utf8"));
  for (const path of targets) {
    if (!files.includes(path)) continue;
    const copy = join(dir, path.split("/").at(-1));
    if (existsSync(path) && !readFileSync(path).equals(readFileSync(copy)))
      throw Error(`Modified file: ${path}. Check it before removing manually.`);
  }
  for (const path of targets) if (files.includes(path)) rmSync(path, { force: true });
  console.log(`Removed registrations. After the service stops, delete private data and runtime in ${dir}`);
  process.exit(0);
}
for (const path of [dir, ...targets]) if (existsSync(path)) throw Error(`Already exists: ${path}`);
for (const child of ["services", "instruments"]) mkdirSync(join(home, child), { recursive: true, mode: 0o700 });
mkdirSync(dir, { mode: 0o700 });
const installed = [];
try {
  const script = join(dir, "desk.mjs");
  copyFileSync(join(import.meta.dirname, "desk.mjs"), script);
  const desk = mode === "demo" ? demo() : { mode, login, prs: [], syncedAt: null, error: null, partial: false };
  writeFileSync(join(dir, "desk.json"), JSON.stringify(desk), { mode: 0o600 });
  if (mode !== "demo") execFileSync(process.execPath, [script, "sync"], { stdio: "inherit" });
  function publish(path, contents, mode) {
    const name = path.split("/").at(-1);
    const copy = join(dir, name);
    writeFileSync(copy, contents, { mode });
    // Publish only complete files, never replace another extension.
    const pending = join(dir, "." + name);
    copyFileSync(copy, pending);
    linkSync(pending, path);
    installed.push(path);
    unlinkSync(pending);
  }
  publish(view, readFileSync(join(import.meta.dirname, "Reviews.html")), 0o600);
  if (mode === "live") publish(service, `#!/bin/sh\nexec node github-reviews/desk.mjs watch\n`, 0o700);
  writeFileSync(manifest, JSON.stringify(installed), { mode: 0o600 });
  console.log(`Installed ${mode} desk:\n${installed.join("\n")}`);
} catch (error) {
  for (const path of installed) rmSync(path, { force: true });
  rmSync(dir, { recursive: true, force: true });
  throw error;
}

function demo() {
  const ago = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  const prs = [
    ["requested", "Keep annotations when a map is reopened", "Requested from you directly", "SUCCESS"],
    ["return", "Retry interrupted tile downloads", "Head changed since your change request", "PENDING"],
    ["team", "Add a high contrast elevation scale", "Requested via your team", "FAILURE"],
    ["watching", "Respect reduced motion in compass view", "No new commits since your review", "SUCCESS"],
    ["draft", "Offline route planner", "Draft · waiting for the author", null],
  ].map(([lane, title, reason, checks], i) => {
    const head = String(i + 1).repeat(40);
    return {
      repo: "example/atlas",
      number: 215 - i,
      title,
      author: ["maya", "ru", "tom", "lee", "kai"][i],
      head,
      base: "main",
      createdAt: ago(24 + i),
      updatedAt: ago(i + 0.2),
      requested: i === 0 || i === 2,
      direct: i === 0,
      draft: i === 4,
      checks,
      decision: null,
      additions: 42,
      deletions: 7,
      changedFiles: 2,
      files: [
        { path: "src/map.ts", additions: 26, deletions: 7 },
        { path: "spec/map.ts", additions: 16, deletions: 0 },
      ],
      review:
        i === 1 || i === 3
          ? { sha: i === 1 ? "f".repeat(40) : head, state: i === 1 ? "CHANGES_REQUESTED" : "APPROVED", at: ago(12) }
          : null,
      lane,
      reason,
      seen: false,
      snoozedUntil: null,
    };
  });
  return { mode: "demo", login: "pilot", syncedAt: ago(0), error: null, partial: false, prs };
}
