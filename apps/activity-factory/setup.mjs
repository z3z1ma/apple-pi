// Run by Activity.html, the two agents and the scheduled app worker. No npm install.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  signal,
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
    throw new Refusal(`Apple Pi could not confirm ${tool}. Check the team before retrying.`);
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
function services(id) {
  check(uuid(id));
  let dir = join(home, "..", "trajectories");
  directory(dir);
  for (const part of [id, "services"]) {
    dir = join(dir, part);
    if (!stat(dir)) return null;
    directory(dir);
  }
  return dir;
}
function pause(db) {
  const c = atomic(db, () => {
    const current = load(db);
    current.state = "interrupted";
    current.version = randomUUID();
    save(db, current);
    return current;
  });
  const names = roles.filter((role) => c[role] && verified(c, role)).map((role) => c[role]);
  if (names.length) pi("agent_control", { action: "stop", names });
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
    const dir = services(c[role]);
    if (dir)
      check(
        !readdirSync(dir).some((file) => !file.startsWith(".")),
        "Unexpected files in agent services. Inspect the team before resuming.",
      );
  }
  for (const role of roles) {
    const result = pi("send", { to: [c[role]], message: brief(role), wake: false });
    check(result.status === "accepted");
  }
}
function start(db, old, { account }) {
  check(!old || old.state === "paused", "Pause the team first.");
  check(
    account === null || (validAccount(account) && (!old?.login || old.login === account)),
    "Check the GitHub login. An inbox cannot change accounts.",
  );
  const c = configuration(old ?? { team: randomUUID(), names: {}, coordinator: null, triage: null }, account);
  check(!stat(marker), "Active setup or removal. Refresh and check the installation.");
  save(db, c);
  write(marker, approval(c));
  check(
    regular(import.meta.filename) && regular(join(home, "apps", "Activity.html")),
    "Activity was removed during setup.",
  );
  team(db, c);
  db.exec("UPDATE items SET batch=NULL WHERE review IS NULL");
  const recovery = needsRecovery(db, c, pi);
  c.state = "active";
  save(db, c);
  if (recovery)
    pi("send", { to: [c.coordinator], wake: true, message: "Activity recovery: check unfinished handoffs." });
}
function configuration({ team, names, coordinator, triage, login }, account) {
  const start = iso();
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
    start,
    cursor: start,
    retry: 0,
    success: null,
    issue: null,
    wakes: 0,
  };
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
      success: null,
      issue: null,
      wakes: 0,
      items: [],
      total: 0,
      unanswered: 0,
    };
  }
  const mismatch = c.state === "active" && !active(c);
  check(Number.isSafeInteger(before) && before > 0);
  return {
    state: mismatch ? "interrupted" : c.state,
    issue: mismatch ? "Pause the team to reset the collector." : c.issue,
    version: c.version,
    triage: c.triage && name(c, "triage"),
    coordinator: c.coordinator && name(c, "coordinator"),
    account: c.account,
    login: c.login,
    success: c.success,
    retry: c.retry,
    wakes: c.wakes,
    ...inbox(db, c, pi, before, questions),
  };
}
function edit(db, input) {
  const c = load(db);
  check(input.action === "add" && active(c), "Start the team first.");
  const at = iso();
  insert(db, "local", { id: randomUUID(), revision: at, title: text(input.title, 300), kind: "note", at });
  c.version = randomUUID();
  save(db, c);
}
function page(input) {
  const { action } = input;
  if (action === "start")
    check(input.consent === true && !("hours" in input), "Confirm ongoing collection in Activity Factory.");
  const db = open(action === "start", action !== "status");
  if (action === "status") return report(db, input.before, input.questions);
  const version = load(db)?.version ?? `new:${stat(import.meta.filename).ino}`;
  check(version === input.version, "Activity changed. Refresh before trying again.");
  if (action === "start") start(db, load(db), input);
  else if (action === "pause") pause(db);
  else atomic(db, () => edit(db, input));
  signal();
  return report(db);
}

// Never hold the ledger lock over provider I/O. A pause, restart or newer
// cursor wins over an in-flight read. Failures never advance the cursor.
function storePage(db, current, page) {
  for (const item of page.items) insert(db, "github", item);
  const end = Date.parse(page.through);
  const before = Date.parse(current.cursor);
  // Re-read two minutes for late updates, except when a dense partial
  // window would otherwise be repeated forever.
  const overlap = page.partial && end - before <= 120000 ? 0 : 120000;
  current.cursor = iso(Math.max(before, end - overlap));
  current.success = iso();
  current.retry = Date.now() + (page.pollAfter ?? 0);
  current.issue = page.partial ? `Catching up through ${page.through}.` : null;
}
async function poll(db, c) {
  let page, failure;
  try {
    check(c.cursor >= c.start && validAccount(c.account));
    page = await github({ account: c.account, since: c.cursor });
  } catch (error) {
    failure = error;
  }
  return atomic(db, () => {
    const current = load(db);
    if (!active(current) || current.grant !== c.grant || current.cursor !== c.cursor) return;
    if (failure) {
      current.issue = failure.message;
      current.retry = Date.now() + (failure.retryAfter ?? 0);
    } else storePage(db, current, page);
    save(db, current);
    return { failed: !!failure };
  });
}

// Reserve before sending, then retry with the same delivery key if the host
// drops a reply. Only one outstanding review batch, even after a long gap.
function dispatch(db, grant, size) {
  const batch = atomic(db, () => {
    const c = load(db);
    if (active(c) && c.grant === grant) return offer(db, c, size);
  });
  return atomic(db, () => {
    const c = load(db);
    if (!active(c) || c.grant !== grant) return {};
    if (batch) {
      const result = pi("send", {
        to: [c.triage],
        wake: true,
        id: `triage:${batch}`,
        message: `Activity batch ${batch} ready. Review the local queue.`,
      });
      check(result.status === "accepted", "Triage delivery unconfirmed.");
      c.notified = batch;
      c.wakes++;
      save(db, c);
    }
    const routed = route(db, c, pi);
    return { changed: !!batch || routed, issue: c.issue, success: c.success };
  });
}
async function collect(input) {
  check(caller === "workspace");
  const db = open(false, false);
  const c = load(db);
  if (!active(c)) return {};
  const read = input.poll && c.account && !(c.retry > Date.now()) ? await poll(db, c) : null;
  const result = dispatch(db, c.grant, input.batchSize);
  return { ...result, changed: !!read || result.changed, failed: !!read?.failed };
}

function agent(input) {
  const db = open(false, false);
  try {
    return review(db, input, caller, pi);
  } finally {
    if (input.action === "record") signal();
  }
}

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const result =
    process.argv[2] === "collect" ? await collect(input) : caller === "workspace" ? page(input) : agent(input);
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error instanceof Refusal ? error.message : "Activity interrupted. Check the team and refresh.");
  process.exitCode = 1;
}
