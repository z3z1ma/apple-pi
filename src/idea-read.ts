import type { DatabaseSync } from "node:sqlite";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parseIdeaRef, type IdeaEdition, type IdeaSummary, type IdeaNote } from "./core/ideas.ts";
import { maxReferenceLength } from "./core/revision.ts";

// State can write the same keys. Check stored fields against the publication contract.
const line = (n: number) => Type.String({ minLength: 1, maxLength: n, pattern: "^[^\\n\\r]*\\S[^\\n\\r]*$" });
export const ideaReference = line(maxReferenceLength);
export const ideaRefs = Type.Array(ideaReference, { maxItems: 128 });
export const paperFields = Type.Object({
  title: line(200),
  summary: Type.Optional(Type.String({ maxLength: 2000 })),
  change: Type.Optional(Type.String({ maxLength: 2000 })),
  markdown: Type.String({ minLength: 1 }),
  questions: Type.Optional(Type.Array(line(2000), { maxItems: 128 })),
  parent: Type.Optional(ideaReference),
});
const paper = Type.Object(
  { format: Type.Literal("idea/2"), ...paperFields.properties },
  { additionalProperties: false },
);

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");
function section(s: Record<string, unknown>) {
  if (typeof s?.title !== "string" || typeof s.markdown !== "string") return;
  return [
    `## ${s.title}`,
    s.markdown,
    typeof s.visual === "string" ? s.visual : "",
    typeof s.caption === "string" ? s.caption : "",
    strings(s.refs) ? s.refs.join(" ") : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
function reading(rows: unknown[]) {
  const sections: string[] = [];
  for (const row of rows) {
    if (!strings(row) || !row[0]?.trim()) return;
    sections.push(`## ${row[0]}\n\n${row.slice(1).join("\n\n")}`);
  }
  return sections.join("\n\n");
}
function earlyMarkdown(value: Record<string, unknown>) {
  const legacy = value.paper as { abstract?: unknown; sections?: unknown } | undefined;
  const sections: string[] = [];
  if (typeof legacy?.abstract === "string" && Array.isArray(legacy.sections)) {
    if (legacy.abstract.trim()) sections.push(`## Abstract\n\n${legacy.abstract}`);
    for (const s of legacy.sections) {
      const text = section(s);
      if (!text) return;
      sections.push(text);
    }
  } else if (Array.isArray(value.reading)) {
    return reading(value.reading);
  }
  return sections.join("\n\n");
}
function decode(json: string) {
  const v = JSON.parse(json);
  if (v?.format !== "idea/1") return v;
  const questions = Array.isArray(v.frontier)
    ? v.frontier.filter(strings).map((row: string[]) => row.slice(0, 2).join(" "))
    : [];
  return {
    format: "idea/2",
    title: v.title,
    ...(v.parent === undefined ? {} : { parent: v.parent }),
    change: v.change ?? "",
    questions,
    summary: v.paper?.dek ?? v.lead ?? "",
    markdown: earlyMarkdown(v),
  };
}
interface Row {
  value: string;
  ref: string;
  refs: string;
  author: string | null;
  created_at: string;
}
function validParent(parent: string, slug: string, revision: number, refs: string[]) {
  const source = parseIdeaRef(parent);
  return source?.revision && source.revision < revision && source.slug !== slug && refs.includes(parent);
}
function parse(row: Row) {
  const address = parseIdeaRef(row.ref);
  if (!address?.revision) return;
  const body = decode(row.value);
  const refs = JSON.parse(row.refs);
  if (!Value.Check(paper, body) || !body.markdown.trim() || !Value.Check(ideaRefs, refs)) return;
  const { title, summary, change, markdown, questions, parent } = { summary: "", change: "", questions: [], ...body };
  if (parent && !validParent(parent, address.slug, address.revision, refs)) return;
  const info: IdeaSummary = {
    slug: address.slug,
    revision: address.revision,
    ref: row.ref,
    created_at: row.created_at,
    author: row.author,
    title,
    summary,
    change,
    ...(parent ? { parent } : {}),
  };
  return { info, markdown, questions, refs };
}
const projection = `SELECT e.ref,t.name author FROM state_events e LEFT JOIN trajectories t ON e.changed_by=t.id`;
const latest = `e.key GLOB 'ideas/*' AND e.id=(SELECT max(id) FROM state_events WHERE scope='workspace' AND key=e.key)`;
export function ideaReader(db: DatabaseSync) {
  const exact = db.prepare(`SELECT e.value,e.ref,t.name author,e.created_at,
    (SELECT json_group_array(input ORDER BY rowid) FROM work_citations WHERE source=e.ref) refs
    FROM state_events e LEFT JOIN trajectories t ON e.changed_by=t.id WHERE e.ref=? AND e.value IS NOT NULL`);
  const head = db.prepare(`SELECT ref FROM state_events WHERE scope='workspace' AND key=? ORDER BY id DESC LIMIT 1`);
  // Editions and their citations are immutable. Keep only recent summaries, never
  // the large Markdown bodies. Resolve names afresh in the listing query.
  const cache = new Map<string, IdeaSummary>();
  function load(ref: string) {
    const row = exact.get(ref);
    return row && parse(row as unknown as Row);
  }
  function verified(ref: string) {
    const doc = load(ref);
    if (!doc) return;
    const chain = [doc.info];
    let parent = doc.info.parent;
    // Exact parents strictly precede their children, even in raw ledger writes.
    while (parent && !cache.has(parent)) {
      const ancestor = load(parent);
      if (!ancestor) return;
      chain.push(ancestor.info);
      parent = ancestor.info.parent;
    }
    for (const info of chain.reverse()) {
      cache.set(info.ref, info);
      if (cache.size > 1024) cache.delete(cache.keys().next().value!);
    }
    return doc;
  }
  function summaries(where: string, ...params: (number | string)[]) {
    const rows = db.prepare(`${projection} WHERE ${where} ORDER BY e.id DESC`).iterate(...params);
    const result: IdeaSummary[] = [];
    for (const row of rows) {
      const ref = String(row.ref);
      const info = cache.get(ref) ?? verified(ref)?.info;
      if (info) result.push({ ...info, author: row.author as string | null });
    }
    return result;
  }
  function list(task?: number) {
    if (!task)
      return summaries(
        `e.id IN (SELECT max(id) FROM state_events WHERE scope='workspace' AND key GLOB 'ideas/*' GROUP BY key)`,
      );
    // Local task revisions and fragments, not e.g. task:3@host/7.
    return summaries(
      `${latest} AND e.ref IN (
        SELECT source FROM work_citations WHERE input=? OR input GLOB ?
          OR (input GLOB ? AND instr(substr(input,1,instr(input||'#','#')-1),'/')=0)
      )`,
      `task:${task}`,
      `task:${task}#*`,
      `task:${task}@*`,
    );
  }
  function find(ref: string): IdeaEdition | null {
    const addr = parseIdeaRef(ref);
    if (!addr) throw Error("Use state:workspace/ideas/<slug> with optional @revision.");
    const pin = addr.revision ? ref : head.get(`ideas/${addr.slug}`)?.ref;
    const doc = typeof pin === "string" && verified(pin);
    if (!doc) return null;
    return { ...doc.info, markdown: doc.markdown, questions: doc.questions, refs: doc.refs };
  }
  // Older editions can still have an active discussion. Surface its location
  // in history without presenting it as a response to the selected edition.
  function discussion(key: string, ref: string) {
    const replies = summaries(
      `${latest} AND e.ref IN (SELECT source FROM work_citations WHERE input IN
        (SELECT ref FROM state_events WHERE scope='workspace' AND key=?))`,
      key,
    );
    const counts = new Map<string, number>();
    for (const { parent } of replies) if (parent) counts.set(parent, (counts.get(parent) ?? 0) + 1);
    const notes = new Map<string, number>();
    const rows = db.prepare(`SELECT subject,count(*) AS n FROM observations WHERE subject IN
        (SELECT ref FROM state_events WHERE scope='workspace' AND key=?) GROUP BY subject`);
    for (const row of rows.iterate(key)) notes.set(String(row.subject), Number(row.n));
    const history = summaries("e.scope='workspace' AND e.key=?", key).map((info) => ({
      ...info,
      noteCount: notes.get(info.ref) ?? 0,
      contributionCount: counts.get(info.ref) ?? 0,
    }));
    return { history, contributions: replies.filter((r) => r.parent === ref) };
  }
  function read(ref: string) {
    const edition = find(ref);
    if (!edition) throw Error("No readable paper at this address.");
    const key = `ideas/${edition.slug}`;
    const { history, contributions } = discussion(key, edition.ref);
    const current = head.get(key)?.ref;
    const observations = db
      .prepare(
        `SELECT o.id,o.body,o.refs,o.created_at,t.name author FROM observations o LEFT JOIN trajectories t ON t.id=o.author_id WHERE o.subject=? ORDER BY o.id DESC`,
      )
      .all(edition.ref);
    const notes: IdeaNote[] = observations.map((row) => ({
      id: Number(row.id),
      body: String(row.body),
      created_at: String(row.created_at),
      author: row.author as string | null,
      refs: JSON.parse(String(row.refs)),
    }));
    return { edition, history, notes, contributions, head: current && history[0]?.ref === current ? current : null };
  }
  return { list, find, read };
}
