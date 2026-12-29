// Run by Activity.html, the two agents and the scheduled app worker. No npm install.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configure, inspect, list, poll } from "./collectors.mjs";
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
  reassign,
  review,
  route,
  save,
  stat,
  text,
  uuid,
} from "./ledger.mjs";

process.umask(0o077);
const caller = process.env.APPLE_PI_TRAJECTORY;
const guide = join(import.meta.dirname, "COLLECTORS.md");
const collectorDir = join(home, "collectors");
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
function connected(id, other) {
  check(uuid(id), "Choose an agent in this workspace.");
  const { rows } = pi("introspect", {
    query: `WITH RECURSIVE ancestors(id) AS (SELECT ? UNION ALL SELECT started_by FROM trajectories JOIN ancestors a ON trajectories.id=a.id WHERE started_by IS NOT NULL)
    SELECT name FROM trajectories WHERE id=? AND NOT held AND retired_at IS NULL
      AND id NOT IN (SELECT trajectory_id FROM supervisors)
      AND NOT EXISTS (SELECT 1 FROM ancestors WHERE id=?)`,
    params: [id, id, other],
  });
  const label = rows[0]?.[0];
  check(
    label && !/^Side-[0-9a-f-]{36}$/i.test(label),
    "Choose an available local agent, not a stopped agent, Supervisor or a descendant of the managed teammate.",
  );
  return label;
}
function binding(c, role) {
  const id = c?.[role];
  if (!id) return null;
  const label = c.connected?.[role];
  return { id, name: label ?? name(c, role), managed: !label };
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
  const names = roles.filter((role) => binding(c, role)?.managed && verified(c, role)).map((role) => c[role]);
  if (names.length) pi("agent_control", { action: "stop", names });
  const lock = bytes(marker);
  check(lock === null || lock === approval(c), "Unexpected .active file. Verify the team and installation.");
  if (lock !== null) unlinkSync(marker);
  c.state = "paused";
  save(db, c);
}
function team(db, c) {
  for (const role of roles) {
    if (c.connected[role]) continue;
    if (!c[role]) {
      // Idle until explicitly mailed: even a lost spawn reply cannot leave a
      // paid worker behind. Never adopt an agent by a reusable name.
      // A retry gets a fresh name if an earlier spawn was interrupted.
      c.names[role] = randomUUID().slice(0, 8);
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
    if (c.connected[role]) continue;
    const result = pi("send", {
      to: [c[role]],
      message: `Activity Factory: ready for ${role} batches. Wait for an assignment.`,
      wake: false,
    });
    check(result.status === "accepted");
  }
}
function configuration(old, selected) {
  const c = {
    team: old?.team ?? randomUUID(),
    names: { ...old?.names },
    connected: {},
    version: randomUUID(),
    state: "interrupted",
    grant: randomUUID(),
    start: iso(),
    wakes: 0,
  };
  for (const role of roles) {
    const id = selected?.[role];
    check(id === null || uuid(id), "Choose both roles.");
    c[role] = id;
    if (id !== old?.[role]) delete c.names[role];
  }
  check(!c.triage || c.triage !== c.coordinator, "Choose a different agent for each role.");
  verifyChoices(c);
  return c;
}
function verifyChoices(c) {
  for (const role of roles) {
    if (!c[role]) continue;
    if (c.names[role]) verified(c, role, true);
    else {
      const other = role === "triage" ? "coordinator" : "triage";
      c.connected[role] = connected(c[role], c.names[other] ? c[other] : null);
    }
  }
}
function start(db, old, { roles: selected }) {
  check(!old || old.state === "paused", "Pause the team first.");
  const c = configuration(old, selected);
  check(!stat(marker), "Active setup or removal. Refresh and check the installation.");
  atomic(db, () => {
    if (old?.coordinator && old.coordinator !== c.coordinator) reassign(db);
    save(db, c);
  });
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
    deliver(c, "coordinator", { to: [c.coordinator], wake: true, message: brief("coordinator", "recovery") });
}
function version(db, c) {
  if (c) return c.version;
  const revision =
    db?.prepare("SELECT 1 FROM sqlite_schema WHERE name='preferences'").get() &&
    db.prepare("SELECT version FROM preferences").get()?.version;
  return `new:${stat(import.meta.filename).ino}:${revision ?? ""}`;
}
function summary(c, db) {
  const bindings = { triage: binding(c, "triage"), coordinator: binding(c, "coordinator") };
  return {
    guide,
    collectorDir,
    collectors: list(db),
    bindings,
    triage: bindings.triage?.name ?? null,
    coordinator: bindings.coordinator?.name ?? null,
    version: version(db, c),
  };
}
function report(db, before = Number.MAX_SAFE_INTEGER, questions = false) {
  const c = load(db);
  const base = summary(c, db);
  if (!c) {
    check(!stat(marker), "Unmatched .active file. Check the installation.");
    return { ...base, state: "new", issue: null, wakes: 0, items: [], total: 0, unanswered: 0, unfinished: 0 };
  }
  const mismatch = c.state === "active" && !active(c);
  check(Number.isSafeInteger(before) && before > 0);
  return {
    ...base,
    state: mismatch ? "interrupted" : c.state,
    issue: mismatch ? "Pause the team to reset the collector." : null,
    wakes: c.wakes,
    ...inbox(db, pi, before, questions),
  };
}
function edit(db, input) {
  const c = load(db);
  if (input.action === "configure") {
    configure(db, input);
    if (!c) {
      db.exec("CREATE TABLE IF NOT EXISTS preferences(version TEXT NOT NULL) STRICT; DELETE FROM preferences");
      db.prepare("INSERT INTO preferences VALUES(?)").run(randomUUID());
      return;
    }
  } else {
    check(input.action === "add" && active(c), "Start the team first.");
    const at = iso();
    insert(db, "local", { id: randomUUID(), revision: at, title: text(input.title, 300), kind: "note", at });
  }
  c.version = randomUUID();
  save(db, c);
}
function page(input) {
  const { action } = input;
  if (action === "start")
    check(input.consent === true && !("hours" in input), "Confirm ongoing collection in Activity Factory.");
  if (action === "guide") return { text: bytes(guide) };
  if (action === "inspect") return { text: inspect(input.id, input.revision) };
  const db = open(action === "start" || action === "configure", action !== "status");
  if (action === "status") return report(db, input.before, input.questions);
  check(version(db, load(db)) === input.version, "Activity changed. Refresh before trying again.");
  if (action === "start") start(db, load(db), input);
  else if (action === "pause") pause(db);
  else atomic(db, () => edit(db, input));
  signal();
  return report(db);
}

// Only managed agents may be resumed during setup. Don't write to a stopped
// connected agent: workspace mail can release a workspace-owned hold.
function deliver(c, role, input) {
  if (c.connected?.[role]) connected(c[role], null);
  return pi("send", input);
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
      const result = deliver(c, "triage", {
        to: [c.triage],
        wake: true,
        id: `triage:${batch}`,
        message: brief("triage", batch),
      });
      check(result.status === "accepted", "Triage delivery unconfirmed.");
      c.notified = batch;
      c.wakes++;
      save(db, c);
    }
    const routed = route(db, c, (input) => deliver(c, "coordinator", input));
    return { changed: !!batch || routed };
  });
}
async function collect(input) {
  check(caller === "workspace");
  const db = open(false, false);
  const c = load(db);
  if (!active(c)) return {};
  const read = input.poll ? await poll(db, c, input) : null;
  const result = dispatch(db, c.grant, input.batchSize);
  return { changed: !!(read?.changed || result.changed), issue: read?.issue ?? null, failed: !!read?.issue };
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
