import type { DatabaseSync } from "node:sqlite";
import type { RunOutcome } from "./browser-contract.ts";

// A snapshot of physical deliveries and receipts on one host. Neither transcript inheritance nor
// proximity in time is an edge. A run is a container, never an allocation of effort to a message.
const maxVisits = 24;
const maxReceipts = 256;
const maxLinks = 12;

type Agent = { id: string; name: string };
type Arrival = Agent & { entry: string | null; seq: number | null; message: number | null };
type Via = { agent: Agent; receipt: string; operation: "spawn" | "fork" | "send" };
type Run = {
  id: number;
  start: number;
  end: number;
  outcome: RunOutcome | null;
  ended: string | null;
  wake: number;
  wakes: number;
  task: number | null;
  accounted: number;
  commands: number;
  cost: number;
  unknown: number;
  result: number | null;
  authored: number | null;
  excerpt: string | null;
};
type Visit = Arrival & {
  via: Via | null;
  run?: Run;
  repeated?: number;
  created: { id: number; title: string; receipt: string }[];
};
type Assertion = {
  id: number;
  author: string;
  relation: string;
  from_ref: string;
  to_ref: string;
  from_agent: string | null;
  to_agent: string | null;
};
type Receipt = { entry: string; operation: Via["operation"] | "task_create"; target: string | number | null };

function runFor(db: DatabaseSync, arrival: Arrival) {
  // The delivery itself must fall in the run. A spawn/fork receipt names an agent instead;
  // show only its first recorded run, explicitly labelled as such (not a proven wake).
  if (arrival.message !== null && arrival.seq === null) return;
  const candidate =
    arrival.seq === null
      ? db.prepare("SELECT id FROM coordination_runs WHERE trajectory_id=? ORDER BY id LIMIT 1").get(arrival.id)
      : db
          .prepare(`SELECT id FROM coordination_runs WHERE trajectory_id=? AND start_seq<?
        ORDER BY start_seq DESC,id DESC LIMIT 1`)
          .get(arrival.id, arrival.seq);
  if (!candidate) return;
  // Keep the predicate inside work_returns: SQLite otherwise materializes every return for this LEFT JOIN.
  return db
    .prepare(`SELECT r.id,r.start_seq AS start,
    coalesce(r.end_seq,(SELECT max(seq) FROM entries WHERE trajectory_id=r.trajectory_id),r.start_seq) AS end,
    r.ended_at AS ended,c.outcome,o.task_id AS task,
    EXISTS(SELECT 1 FROM json_each(r.wake_ids) WHERE value=?1) AS wake,json_array_length(r.wake_ids) AS wakes,
    o.run_id IS NOT NULL AS accounted,coalesce(sum(u.cost),0) AS cost,count(a.seq)-count(u.cost) AS unknown,
    (SELECT count(*) FROM command_run_owners WHERE run_id=r.id) AS commands,
    w.run_id AS result,w.authored,substr(w.body,1,260) AS excerpt
    FROM coordination_runs r LEFT JOIN run_completions c ON c.run_id=r.id
    LEFT JOIN run_task_owners o ON o.run_id=r.id
    LEFT JOIN assistant_entry_run_owners a ON a.run_id=r.id
    LEFT JOIN entry_usage u ON u.trajectory_id=a.trajectory_id AND u.seq=a.seq
    LEFT JOIN (SELECT run_id,authored,body FROM work_returns WHERE run_id=?2) w ON w.run_id=r.id
    WHERE r.id=?2 AND (r.end_seq IS NULL OR r.end_seq>=?3) GROUP BY r.id`)
    .get(arrival.message, candidate.id!, arrival.seq ?? -1) as Run | undefined;
}

function assertions(db: DatabaseSync, message: number) {
  // Separate the two indexed lookups so an assertion on a popular reference cannot scan all links.
  const rows = ["from", "to"].flatMap(
    (side) =>
      db
        .prepare(`SELECT l.id,coalesce(t.name,p.person_name,'human') AS author,
    l.from_agent,l.to_agent,
    CASE WHEN length(l.relation)>80 THEN substr(l.relation,1,80)||'…' ELSE l.relation END AS relation,
    CASE WHEN length(l.from_ref)>256 THEN substr(l.from_ref,1,256)||'…' ELSE l.from_ref END AS from_ref,
    CASE WHEN length(l.to_ref)>256 THEN substr(l.to_ref,1,256)||'…' ELSE l.to_ref END AS to_ref
    FROM links l LEFT JOIN trajectories t ON t.id=l.author_id LEFT JOIN link_people p ON p.link_id=l.id
    WHERE l.${side}_kind='message' AND l.${side}_key=? ORDER BY l.id DESC LIMIT ?`)
        .all(String(message), maxLinks + 1) as Assertion[],
  );
  return [...new Map(rows.map((row) => [row.id, row])).values()].sort((a, b) => b.id - a.id);
}

export function messageWork(db: DatabaseSync, message: number) {
  if (!Number.isSafeInteger(message)) return;
  const root = db
    .prepare(`SELECT m.id,substr(m.body,1,360) AS body,m.created_at AS at,m.task_id AS task,p.person_name AS author,
    (SELECT min(id) FROM messages WHERE answers=m.id) AS answer
    FROM messages m LEFT JOIN message_people p ON p.message_id=m.id
    WHERE m.id=? AND m.kind='message' AND m.sender_id IS NULL AND NOT EXISTS
    (SELECT 1 FROM network_attribution WHERE message_id=m.id)`)
    .get(message) as
    | { id: number; body: string; at: string; task: number | null; author: string | null; answer: number | null }
    | undefined;
  if (!root) return;
  const links = assertions(db, message);
  let limited = links.length > maxLinks;
  const visits: Visit[] = [];
  const seen = new Map<number, number>();
  let remaining = maxReceipts;
  const deliveries = db.prepare(`SELECT t.id,t.name,d.message_id AS message,d.entry_id AS entry,e.seq
    FROM deliveries d JOIN messages m ON m.id=d.message_id JOIN trajectories t ON t.id=d.trajectory_id
    LEFT JOIN entries e ON e.trajectory_id=d.trajectory_id AND e.id=d.entry_id
    WHERE d.message_id=? AND m.sender_id IS ? ORDER BY d.trajectory_id LIMIT ?`);
  function add(arrival: Arrival, via: Via | null) {
    if (visits.length >= maxVisits) {
      limited = true;
      return;
    }
    visits.push({ ...arrival, via, created: [] });
  }
  function deliver(id: number, via: Via | null) {
    for (const row of deliveries.all(id, via?.agent.id ?? null, maxVisits - visits.length + 1))
      add(row as Arrival, via);
  }
  function follow(visit: Visit, receipt: Receipt) {
    const { target, operation, entry } = receipt;
    if (target === null) return;
    if (operation === "task_create") {
      const task = db
        .prepare("SELECT id,substr(title,1,140) AS title FROM tasks WHERE id=? AND created_by=?")
        .get(target, visit.id);
      if (task) visit.created.push({ id: Number(task.id), title: String(task.title), receipt: entry });
      return;
    }
    const via = { agent: { id: visit.id, name: visit.name }, receipt: entry, operation };
    if (operation === "send") {
      if (typeof target === "number") deliver(target, via);
      return;
    }
    const child = db.prepare("SELECT id,name FROM trajectories WHERE id=? AND started_by=?").get(target, visit.id) as
      | Agent
      | undefined;
    if (child) add({ ...child, entry: null, seq: null, message: null }, via);
  }
  // Bound both the number and size of JSON records inspected, including unrelated tool output.
  const receipts = db.prepare(`SELECT id AS entry,CASE WHEN octet_length(entry)<=65536 THEN
    json_extract(entry,'$.message.toolName') END AS operation,
    CASE WHEN octet_length(entry)<=65536 AND NOT coalesce(json_extract(entry,'$.message.isError'),0)
      THEN json_extract(entry,'$.message.details.id') END AS target
    FROM entries WHERE trajectory_id=? AND role='toolResult' AND seq>? AND seq<=? ORDER BY seq LIMIT ?`);
  function expand(visit: Visit, run: Run) {
    const rows = receipts.all(visit.id, visit.seq ?? run.start, run.end, remaining + 1);
    if (rows.length > remaining) limited = true;
    for (const row of rows.slice(0, remaining)) {
      remaining--;
      if (!row.operation) limited = true;
      if (["spawn", "fork", "send", "task_create"].includes(String(row.operation))) follow(visit, row as Receipt);
    }
  }
  deliver(message, null);
  // Breadth first. A second edge to the same run stays visible, but never expands or charges it twice.
  for (const [index, visit] of visits.entries()) {
    const run = runFor(db, visit);
    if (!run) continue;
    const previous = seen.get(run.id);
    if (previous !== undefined) {
      visit.repeated = previous;
      continue;
    }
    seen.set(run.id, index);
    visit.run = run;
    expand(visit, run);
  }
  return { root, visits, links: links.slice(0, maxLinks), limited };
}
