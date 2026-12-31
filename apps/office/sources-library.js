import { titles } from "./places.js";

const shelves = ["ideas", "observations", "work", "inbox", "direction", "decisions", "board", "artifacts", "apps"];
export function collection(card) {
  return card.local ? "Local reading" : titles[card.kind] || card.kind || "Document";
}
export function catalogue(api, id) {
  const bag = api.getBag();
  const data = api.getData();
  const recent = shelves.flatMap((key) => data[key] ?? []);
  const mine = recent.filter((card) => card.agents?.includes(id));
  const cards = new Map();
  for (const c of [...bag, ...mine, ...recent]) if (!cards.has(c.ref)) cards.set(c.ref, c);
  return { bag, mine, cards };
}

// Keep recorded attachments separate from links asserted by someone else.
// Both ends are exact: never reinterpret a citation of an older edition as
// belonging to the newest one, or infer an edge from a matching title.
const connections = `
 SELECT * FROM (SELECT input ref,'Cites' label,NULL note FROM work_citations
   WHERE source=?1 ORDER BY rowid LIMIT 32)
 UNION ALL SELECT * FROM (SELECT source,'Cited by',NULL FROM work_citations
   WHERE input=?1 ORDER BY rowid DESC LIMIT 32)
 UNION ALL SELECT * FROM (SELECT CASE WHEN from_ref=?1 THEN to_ref ELSE from_ref END,
   CASE WHEN from_ref=?1 THEN 'Link → ' ELSE 'Link ← ' END||relation,substr(note,1,320)
   FROM links WHERE (from_ref=?1 OR to_ref=?1)
   ORDER BY id DESC LIMIT 24)`;
const editions = `SELECT h.ref ref,CASE WHEN h.id<e.id THEN 'Previous edition' ELSE 'Next edition' END label,
 h.created_at stamp FROM state_events e JOIN state_events h ON h.id IN
 ((SELECT max(id) FROM state_events WHERE scope=e.scope AND key=e.key AND id<e.id),
  (SELECT min(id) FROM state_events WHERE scope=e.scope AND key=e.key AND id>e.id)) WHERE e.ref=?`;
export async function links(ref) {
  const pi = window.applePi;
  const rows = await pi.sql(connections, [ref]);
  if (!ref.startsWith("state:")) return rows;
  const versions = await pi.sql(editions, [ref]);
  return [...versions, ...rows];
}

// An explicit request can read past a shelf excerpt. Work records are
// fetched by exact id; missing editions do not fall through to a new head.
const queries = [
  [
    /^entry:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([\w-]+)$/,
    "entry",
    `SELECT 'Reply · #'||seq title,owner_id agent,entry->>'$.timestamp' stamp,
    (SELECT substr(group_concat(b.value->>'$.text',char(10)||char(10) ORDER BY b.key),1,64001)
       FROM json_each(t.entry,'$.message.content') b
       WHERE b.type='object' AND b.value->>'$.type'='text') body
    FROM transcript t WHERE trajectory_id=? AND entry_id=? AND role='assistant'
      AND json_type(entry,'$.message.content')='array'`,
  ],
  [
    /^state:.+@[1-9]\d*$/,
    "state",
    `SELECT substr(coalesce(value->>'$.title',key),1,250) title,
  substr(CASE WHEN json_type(value,'$.markdown')='text' THEN value->>'$.markdown' ELSE value END,1,64001) body,
  json_type(value,'$.markdown')='text' markdown,created_at stamp,changed_by agent
  FROM state_events WHERE ref=?`,
  ],
  [
    /^message:([1-9]\d*)$/,
    "inbox",
    `SELECT 'Message '||id title,substr(body,1,64001) body,created_at stamp,sender_id agent FROM messages WHERE id=?`,
  ],
  [
    /^observation:([1-9]\d*)$/,
    "observations",
    `SELECT coalesce(subject,'Observation '||id) title,substr(body,1,64001) body,created_at stamp,author_id agent FROM observations WHERE id=?`,
  ],
  [
    /^run:([1-9]\d*)$/,
    "work",
    `SELECT 'Run '||run_id||' · '||agent title,substr(body||CASE WHEN result!='null' THEN char(10)||result ELSE '' END,1,64001) body,ended_at stamp,trajectory_id agent FROM work_returns WHERE run_id=?`,
  ],
  [
    /^decision:([1-9]\d*)@([1-9]\d*)$/,
    "decisions",
    `SELECT spec->>'$.title' title,substr(spec->>'$.description',1,64001) body,created_at stamp FROM decision_revisions WHERE decision_id=? AND revision=?`,
  ],
  [
    /^task:([1-9]\d*)@([1-9]\d*)$/,
    "board",
    `SELECT 'Task '||task_id||' · completion '||s.id title,s.created_at stamp,
 substr(coalesce(s.outcome,'')||CASE WHEN d.result!='null' THEN char(10)||d.result ELSE '' END,1,64001) body,
 s.changed_by agent FROM task_status s LEFT JOIN task_completion_details d ON d.status_id=s.id
 WHERE s.status='closed' AND s.task_id=? AND s.id=?`,
  ],
  [
    /^task:([1-9]\d*)$/,
    "board",
    `SELECT title,status||char(10)||coalesce(blocked_reason,'') body,created_at stamp,created_by agent FROM tasks WHERE id=?`,
  ],
];
const file = /^file:(\/[^#\r\n]+?)(?:@(sha256:[a-f0-9]{64}))?$/;
export const readable = (ref) => file.test(ref) || queries.some(([re]) => re.test(ref));
export const openable = (ref) => /^(entry|task|agent|file|view|message|observation|state|run|decision):/.test(ref);
function snapshot(kind, ref, row) {
  const raw = String(row.body ?? "");
  const subtitle = [
    row.stamp && new Date(row.stamp).toLocaleString(),
    raw.length > 64000 && "Excerpt · first 64,000 characters",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    kind,
    ref,
    title: String(row.title || ref),
    subtitle,
    body: raw.slice(0, 64000).replace(/[\uD800-\uDBFF]$/, ""),
    markdown: kind === "state" ? !!row.markdown : row.markdown !== 0,
    agents: row.agent ? [row.agent] : [],
    sourceRead: true,
  };
}
function checkedRevision(response, expected) {
  if (!response.ok) throw Error(`File unavailable (${response.status}).`);
  const revision = response.headers.get("x-revision");
  if (!/^sha256:[a-f0-9]{64}$/.test(revision)) throw Error("No verified revision.");
  if (expected && expected !== revision)
    throw Error("That revision is no longer at this path. The newer file was not substituted.");
  if (Number(response.headers.get("content-length")) > 1048576) throw Error("Use Open Original for files over 1 MiB.");
  return revision;
}
async function documentFile([, path, expected]) {
  const response = await window.applePi.api.file({ path });
  let revision;
  try {
    revision = checkedRevision(response, expected);
  } catch (error) {
    // A bridge response owns a stream until consumed or cancelled.
    void response.body?.cancel().catch(() => {});
    throw error;
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 1048576) throw Error("Use Open Original for files over 1 MiB.");
  const body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (body.includes("\0")) throw Error("Not a text file.");
  return snapshot("artifacts", `file:${path}@${revision}`, {
    title: path.split("/").at(-1),
    body,
    markdown: /\.(md|mdx|markdown|txt)$/i.test(path) ? 1 : 0,
  });
}
export async function readSource(ref) {
  const match = file.exec(ref);
  if (match) return documentFile(match);
  const [re, kind, sql] = queries.find(([pattern]) => pattern.test(ref));
  const ids = re.exec(ref).slice(1);
  const [row] = await window.applePi.sql(sql, ids.length ? ids : [ref]);
  if (kind === "entry" && !row?.body)
    throw Error("No authored reply text here. Open the original to inspect this entry.");
  if (!row) throw Error("No matching record at this address.");
  if (kind === "state" && row.body == null) throw Error("This revision records a deletion.");
  return snapshot(kind, ref, row);
}
