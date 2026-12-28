import type { ReferenceRules } from "./browser-contract.ts";
import type { DatabaseSync } from "node:sqlite";
import { workObject, type WorkObject } from "./core/work-object.ts";

type WorkSource = {
  kind: "link" | "completion" | "message" | "message-link" | "observation";
  linkRef?: string;
  source: string;
  ref: string;
  taskRef: string;
  relation: string;
  inbound: boolean;
  focused: boolean;
  author: string | null;
  at: string;
  note: string | null;
};

type TaskWork = { task: number; title: string; object: WorkObject; sources: WorkSource[] };
type Posting = { task: number; object: WorkObject; source: WorkSource; agent: string | null; pin: number | null };

// A link about a message is the link author's assertion, NOT a citation by
// the message. Sends can also link references found in prose.
// Suppress the automatic cites twin of an attachment, never an independent
// author, a note, or a link from a record call.
const linkDetails = `l.author_id AS agent,p.person_name AS author,l.created_at AS at,
  iif(length(l.note)>512,substr(l.note,1,511)||'…',l.note) AS note`;

// Force rowid tails: kind and source indexes would revisit every
// historical task link or attachment on each append.
const feeds = [
  `SELECT 'link' AS kind,'link:'||l.id AS source,
    iif(from_kind='task',from_ref,to_ref) AS taskRef, iif(from_kind='task',to_ref,from_ref) AS ref,
    relation, from_kind!='task' AS inbound, 0 AS focused, ${linkDetails},NULL AS linkRef
    FROM links l NOT INDEXED LEFT JOIN link_people p ON p.link_id=l.id
    WHERE l.id>:links AND (from_kind='task' OR to_kind='task')`,
  `SELECT 'message-link','message:'||m.id,'task:'||m.task_id,iif(from_kind='message',to_ref,from_ref),
    relation,from_kind!='message',0,${linkDetails},'link:'||l.id
    FROM links l NOT INDEXED JOIN messages m ON m.id=iif(from_kind='message',from_key,to_key)
    LEFT JOIN link_people p ON p.link_id=l.id
    WHERE l.id>:links AND (from_kind='message' OR to_kind='message')
      AND iif(from_kind='message',from_ref,to_ref)='message:'||m.id
      AND m.task_id IS NOT NULL AND m.created_at<=l.created_at
      AND NOT (from_kind='message' AND relation='cites' AND l.author_id IS m.sender_id
        AND l.note IS NULL AND l.source_entry_id IS NULL AND l.script_call_id IS NULL AND p.link_id IS NULL AND EXISTS
        (SELECT 1 FROM work_citations c WHERE c.source=l.from_ref AND c.input=l.to_ref))`,
  `SELECT 'completion',c.source,c.source,c.input,'cites',0,0,s.changed_by,NULL,s.created_at,NULL,NULL
    FROM work_citations c NOT INDEXED JOIN task_status s ON s.id=substr(c.source,instr(c.source,'@')+1)
    WHERE c.rowid>:citations AND c.source GLOB 'task:*' AND s.status='closed' AND c.source='task:'||s.task_id||'@'||s.id`,
  `SELECT 'message',c.source,'task:'||m.task_id,c.input,'cites',0,0,m.sender_id,
    coalesce(n.sender,p.person_name),m.created_at,NULL,NULL
    FROM work_citations c NOT INDEXED JOIN messages m ON m.id=substr(c.source,9)
    LEFT JOIN message_people p ON p.message_id=m.id LEFT JOIN network_attribution n ON n.message_id=m.id
    WHERE c.rowid>:citations AND c.source GLOB 'message:*' AND m.task_id IS NOT NULL AND c.source='message:'||m.id`,
  // Explicit subject wins over incidental focus, including when the subject
  // names a task on a different host. Focus alone is labelled separately.
  `SELECT 'observation',c.source,iif(o.subject LIKE 'task:%',o.subject,'task:'||o.focused_task_id),
    c.input,'cites',0,o.subject IS NULL OR o.subject NOT LIKE 'task:%',o.author_id,NULL,o.created_at,NULL,NULL
    FROM work_citations c NOT INDEXED JOIN observations o ON o.id=substr(c.source,13)
    WHERE c.rowid>:citations AND c.source GLOB 'observation:*' AND c.source='observation:'||o.id`,
  `SELECT 'observation','observation:'||id,'task:'||focused_task_id,subject,'about',0,1,author_id,NULL,created_at,NULL,NULL
    FROM observations WHERE id>:observations AND focused_task_id IS NOT NULL AND subject IS NOT NULL`,
];

type Row = Omit<WorkSource, "inbound" | "focused" | "linkRef"> & {
  linkRef: string | null;
  inbound: number;
  focused: number;
  agent: string | null;
};
function posting(
  { agent, inbound, focused, linkRef, ...source }: Row,
  rules: ReferenceRules["rules"],
): Posting | undefined {
  const parts = /^task:([1-9]\d*)(?:@([1-9]\d*))?(?:#.*)?$/i.exec(source.taskRef);
  if (!parts) return;
  const task = Number(parts[1]);
  const pin = parts[2] ? Number(parts[2]) : null;
  if (!Number.isSafeInteger(task) || (pin !== null && !Number.isSafeInteger(pin))) return;
  const object = workObject(source.ref, rules);
  if (!object) return;
  return {
    task,
    pin,
    object,
    agent,
    source: { ...source, ...(linkRef ? { linkRef } : {}), inbound: !!inbound, focused: !!focused },
  };
}

function rank({ source }: Posting) {
  return source.kind === "link" ? 0 : source.kind === "completion" ? 1 : 2;
}

// Same postings in both directions. The three inputs are append-only; keep
// only recognized objects in memory, never the text of mail or observations.
// Re-reading after a restart automatically applies the current recognizer to
// history without a migration or requiring a UDF on every database writer.
export function workObjectReader(db: DatabaseSync, referenceRules: () => ReferenceRules) {
  const latest = db.prepare(`SELECT coalesce(max(id),0) AS links,
    (SELECT coalesce(max(rowid),0) FROM work_citations) AS citations,
    (SELECT coalesce(max(id),0) FROM observations) AS observations FROM links`);
  const tail = db.prepare(feeds.join(" UNION ALL "));
  const title = db.prepare("SELECT title FROM tasks WHERE id=?");
  const name = db.prepare("SELECT name FROM trajectories WHERE id=?");
  const completion = db.prepare("SELECT 1 FROM task_status WHERE id=? AND task_id=? AND status='closed'");
  const index = new Map<number | string, Posting[]>();
  let revision = -1;
  let seen = { links: 0, citations: 0, observations: 0 };
  function add(key: string | number, row: Posting) {
    const bucket = index.get(key);
    if (bucket) bucket.push(row);
    else index.set(key, [row]);
  }
  function activeRules() {
    const current = referenceRules();
    if (current.revision !== revision) {
      index.clear();
      seen = { links: 0, citations: 0, observations: 0 };
      revision = current.revision;
    }
    return current.rules;
  }
  function lookup(key: string | number, transient: boolean) {
    const rules = activeRules();
    const head = latest.get() as typeof seen;
    const matches = index.get(key) ?? [];
    if (head.links === seen.links && head.citations === seen.citations && head.observations === seen.observations)
      return matches;
    const added: Posting[] = [];
    for (const row of tail.iterate(seen)) {
      const next = posting(row as Row, rules);
      if (next) added.push(next);
    }
    // Never cache provisional rows or rowids (which may be reused on rollback).
    if (transient) return matches.concat(added.filter((p) => p.task === key || p.object.id === key));
    for (const row of added) {
      add(row.task, row);
      add(row.object.id, row);
    }
    seen = head;
    return index.get(key) ?? [];
  }
  function project(key: number | string, matches: Posting[]) {
    const rows = matches.toSorted((a, b) => rank(a) - rank(b) || b.source.at.localeCompare(a.source.at));
    const groups = new Map<number | string, TaskWork>();
    for (const { task, pin, object, agent, source } of rows) {
      if (pin !== null && !completion.get(pin, task)) continue;
      const other = typeof key === "number" ? object.id : task;
      let group = groups.get(other);
      if (!group) {
        const row = title.get(task);
        if (!row) continue;
        group = { task, title: String(row.title), object, sources: [] };
        groups.set(other, group);
      }
      group.sources.push({ ...source, author: agent ? String(name.get(agent)?.name ?? agent) : source.author });
    }
    return [...groups.values()];
  }
  return (key: number | string): TaskWork[] => {
    // Keep cursors, rows, pin checks and current titles on one snapshot.
    if (db.isTransaction) return project(key, lookup(key, true));
    db.exec("BEGIN");
    try {
      return project(key, lookup(key, false));
    } finally {
      db.exec("ROLLBACK");
    }
  };
}
