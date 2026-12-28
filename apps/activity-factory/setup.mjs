// Run by Activity.html, the two agents, and Triage's service. No npm install.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { linkSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { github, validAccount } from "./sources.mjs";
import { brief } from "./roles.mjs";
import {
  active,
  approval,
  atomic,
  bytes,
  check,
  directory,
  home,
  inbox,
  insert,
  iso,
  load,
  marker,
  needsRecovery,
  offer,
  open,
  Refusal,
  regular,
  review,
  route,
  save,
  stat,
  text,
  uuid,
} from "./ledger.mjs";

process.umask(0o077);
const caller = process.env.APPLE_PI_TRAJECTORY;
const roles = ["coordinator", "triage"];
const write = (path, value, mode = 0o600) => writeFileSync(path, value, { mode, flag: "wx", flush: true });
function pi(tool, input) {
  try {
    const out = execFileSync(process.env.APPLE_PI_CLI, [tool], {
      input: JSON.stringify(input),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 10000,
    });
    return JSON.parse(out);
  } catch {
    throw new Refusal(`Apple Pi ${tool} not confirmed. Refresh, inspect the team and pause before retrying.`);
  }
}
function name(c, role) {
  const suffix = c.names[role];
  check(typeof suffix === "string" && /^[0-9a-f]{8}$/.test(suffix));
  return `${role === "triage" ? "Triage" : "Coordinator"}-${suffix}`;
}
function verified(c, role, resume = false) {
  const id = c[role];
  const { rows } = pi("introspect", {
    query: `SELECT retired_at, held, held_by FROM trajectories
    WHERE id=? AND name=? AND started_by='workspace' AND cwd=?`,
    params: [id, name(c, role), home],
  });
  check(rows.length === 1, "Team identity mismatch. Inspect the original agents; no replacements were adopted.");
  const [retired, held, owner] = rows[0];
  if (resume)
    check(!retired && (!held || owner === "workspace"), "Agent retired or held by another owner. Check the roster.");
  return !retired;
}
function services(id, create) {
  check(uuid(id));
  let dir = join(home, "..", "trajectories");
  directory(dir);
  for (const part of [id, "services"]) {
    dir = join(dir, part);
    if (!create && !stat(dir)) return null;
    directory(dir, create && part === "services");
  }
  return dir;
}
function wrapper(c) {
  return `#!/bin/sh\nexec node ../../shared/activity-factory/setup.mjs collect ${c.grant} ${c.coordinator}\n`;
}
function publish(c) {
  const dir = services(c.triage, true);
  const temporary = join(dir, `.activity-${c.grant}`);
  write(temporary, wrapper(c), 0o700);
  try {
    linkSync(temporary, join(dir, "activity-factory"));
  } finally {
    unlinkSync(temporary);
  }
}
// An interruption between link and unlink can leave two names for one file.
function clearInterruptedLink(tmp, path, c) {
  const a = stat(path),
    b = stat(tmp);
  if (a && b && a.ino === b.ino && a.dev === b.dev && b.isFile() && b.nlink === 2) {
    check(b.size === wrapper(c).length && readFileSync(tmp, "utf8") === wrapper(c));
    unlinkSync(tmp);
  }
}
function unregister(c) {
  const dir = services(c.triage, false);
  if (!dir) return;
  const path = join(dir, "activity-factory");
  const tmp = join(dir, `.activity-${c.grant}`);
  clearInterruptedLink(tmp, path, c);
  for (const file of [tmp, path]) {
    if (!stat(file)) continue;
    check(
      bytes(file) === wrapper(c),
      "Service modified. Team stopped; move the changed service aside and pause again.",
    );
    unlinkSync(file);
  }
  // Removing our empty directory also makes recursive watchers rescan the
  // agent if the filesystem coalesced deletion of the executable itself.
  if (c.createdServices && !readdirSync(dir).length) rmdirSync(dir);
}
function pause(db, c) {
  c.state = "interrupted";
  c.version = randomUUID();
  save(db, c);
  const names = roles.filter((role) => c[role] && verified(c, role)).map((role) => c[role]);
  if (names.length) pi("agent_control", { action: "stop", names });
  if (c.triage) unregister(c);
  const lock = bytes(marker);
  check(lock === null || lock === approval(c), "Unexpected .active file. Verify the team and installation.");
  if (lock !== null) unlinkSync(marker);
  c.state = "paused";
  save(db, c);
}
function team(db, c) {
  for (const role of roles) {
    if (!c[role]) {
      // Idle until explicitly mailed: even a lost spawn reply cannot leave a
      // paid worker behind. Never adopt an agent by a reusable name.
      // A retry gets a fresh name if an earlier spawn was interrupted.
      c.names[role] = c.names[role] ? randomUUID().slice(0, 8) : c.team.slice(0, 8);
      save(db, c);
      const agent = pi("spawn", { name: name(c, role), cwd: home, message: "" });
      check(uuid(agent.id));
      c[role] = agent.id;
      save(db, c);
    }
    verified(c, role, true);
    // A passive message releases our hold, which can also restart services.
    const dir = services(c[role], false);
    if (dir)
      check(
        !readdirSync(dir).some((file) => !file.startsWith(".")),
        "Unexpected files in agent services. Inspect the team before resuming.",
      );
  }
  for (const role of roles) {
    const result = pi("send", { to: [c[role]], message: brief(role, c.until), wake: false });
    check(result.status === "accepted");
  }
}
function start(db, old, { account, hours = 1 }) {
  check([1, 8, 24].includes(hours), "Choose a supported session length.");
  check(!old || old.state === "paused", "Pause the existing session first.");
  check(
    account === null || (validAccount(account) && (!old?.login || old.login === account)),
    "Check the GitHub login. An inbox cannot change accounts.",
  );
  const c = newSession(
    old ?? { team: randomUUID(), names: {}, coordinator: null, triage: null, login: null },
    account,
    hours,
  );
  check(!stat(marker), "Active setup or removal. Refresh and check the installation.");
  save(db, c);
  write(marker, approval(c));
  check(
    regular(import.meta.filename) && regular(join(home, "apps", "Activity.html")),
    "Activity was removed during setup.",
  );
  team(db, c);
  db.exec("UPDATE items SET batch=NULL WHERE review IS NULL");
  c.createdServices = !services(c.triage, false);
  c.state = "active";
  save(db, c);
  if (needsRecovery(db, c, pi))
    pi("send", { to: [c.coordinator], wake: true, message: "Activity recovery: check unfinished handoffs." });
  publish(c);
}
function newSession({ team, names, coordinator, triage, login }, account, hours) {
  const now = Date.now();
  return {
    team,
    names,
    coordinator,
    triage,
    version: randomUUID(),
    state: "interrupted",
    grant: randomUUID(),
    account,
    login: login ?? account,
    start: iso(now),
    until: iso(now + hours * 3600000),
    cursor: iso(now),
    success: null,
    issue: null,
    heartbeat: null,
    wakes: 0,
  };
}

function health(c) {
  let { state, issue } = c;
  if (state === "active") {
    if (iso() >= c.until) state = "expired";
    else if (!active(c) || Date.now() - Date.parse(c.heartbeat || c.start) > 90000) {
      state = "interrupted";
      issue = "Collector unconfirmed. Check Services, then pause to recover.";
    } else if (!c.heartbeat) issue = "Waiting for collector startup.";
    else if (!issue && c.wakes >= 12) issue = "Batch limit reached. Pause and start again to review more.";
  }
  return { state, issue };
}
function report(db, before = Number.MAX_SAFE_INTEGER, questions = false) {
  const c = load(db);
  if (!c) {
    check(!stat(marker), "Unmatched .active file. Check the installation.");
    return {
      version: `new:${stat(import.meta.filename).ino}`,
      state: "new",
      triage: null,
      coordinator: null,
      account: null,
      login: null,
      until: null,
      success: null,
      issue: null,
      wakes: 0,
      items: [],
      total: 0,
      unanswered: 0,
    };
  }
  const { state, issue } = health(c);
  check(Number.isSafeInteger(before) && before > 0);
  return {
    state,
    issue,
    version: c.version,
    triage: c.triage && name(c, "triage"),
    coordinator: c.coordinator && name(c, "coordinator"),
    account: c.account,
    login: c.login,
    until: c.until,
    success: c.success,
    wakes: c.wakes,
    ...inbox(db, c, pi, before, questions),
  };
}
function edit(db, input) {
  const c = load(db);
  check(input.action === "add" && active(c), "Start an active session first.");
  const at = iso();
  insert(db, "local", { id: randomUUID(), revision: at, title: text(input.title, 300), kind: "note", at });
  c.version = randomUUID();
  save(db, c);
}
function page(input) {
  const { action } = input;
  if (action === "start") check(input.consent === true, "Explicit consent required.");
  const db = open(action === "start", action !== "status");
  if (action === "status") return report(db, input.before, input.questions);
  const version = load(db)?.version ?? `new:${stat(import.meta.filename).ino}`;
  check(version === input.version, "Activity changed. Refresh before trying again.");
  if (action === "start") start(db, load(db), input);
  else if (action === "pause") pause(db, load(db));
  else atomic(db, () => edit(db, input));
  return report(db);
}

// Provider I/O never holds a write transaction. Check consent again on
// commit. A denied read or gap stops further reads until a fresh session.
async function poll(db, c) {
  const before = Date.now();
  let items, issue;
  try {
    check(c.cursor >= c.start && validAccount(c.account));
    items = await github({ account: c.account, since: c.cursor, until: c.until });
  } catch (error) {
    issue = error.message;
  }
  atomic(db, () => {
    const current = load(db);
    if (!active(current) || current.grant !== c.grant) return;
    if (issue)
      current.issue =
        issue + " GitHub reads stopped. Pause and start again after checking access; missed history won’t be imported.";
    else {
      for (const item of items) insert(db, "github", item);
      current.cursor = iso(Math.max(Date.parse(c.start), before - 120000));
      current.success = iso();
    }
    save(db, current);
  });
}
function tick(db, grant) {
  return atomic(db, () => {
    const c = load(db);
    if (!active(c) || c.grant !== grant || c.triage !== caller || c.coordinator !== process.argv[4]) return null;
    route(db, c, pi);
    const batch = offer(db, c);
    c.heartbeat = iso();
    save(db, c);
    return { batch, c };
  });
}
async function collect(grant) {
  const db = open(false, false);
  for (;;) {
    const pulse = tick(db, grant);
    if (!pulse) return;
    const { batch, c } = pulse;
    if (!active(c)) return;
    if (batch) console.log(`Activity batch ${batch} ready. Use the local queue.`);
    const due = c.success ? Date.parse(c.success) + 60000 : Date.parse(c.start) + 1000;
    if (c.account && !c.issue && Date.now() >= due) await poll(db, c);
    await sleep(5000);
  }
}

try {
  if (process.argv[2] === "collect") await collect(process.argv[3]);
  else {
    const input = JSON.parse(readFileSync(0, "utf8"));
    const result = caller === "workspace" ? page(input) : review(open(false, false), input, caller, pi);
    console.log(JSON.stringify(result));
  }
} catch (error) {
  console.error(
    error instanceof Refusal
      ? error.message
      : "Activity operation interrupted. Refresh, check files and pause before retrying.",
  );
  process.exitCode = 1;
}
