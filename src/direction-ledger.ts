import type { DatabaseSync } from "node:sqlite";
import { parseDirectionRef } from "./core/direction-path.ts";
import { stateRef } from "./core/state-ref.ts";
import type { DirectionBody, DirectionEdition, IdeaNote } from "./core/tool-results.d.ts";
import { appliesTo, directionRoots, directionScope } from "./direction-scope.ts";
import { directionBindings } from "./direction-bindings.ts";
import { directionContext } from "./direction-context.ts";

// State supplies exact references, guards, citations and durable select events.
// Enrollment in this ledger, not a JSON field or even an actor-null state row,
// is the provenance boundary. Existing user data under this prefix is not policy.
export type DirectionDocument = {
  body: DirectionBody;
  slug: string;
  scope: string;
  author: string;
  change?: string;
  proposal?: string;
  base?: string;
  retired?: boolean;
  origin?: string;
  plan?: string;
};
type Lane = NonNullable<ReturnType<typeof parseDirectionRef>>["lane"];
type Options = {
  scope?: string;
  query?: string;
  task?: number;
  input?: string;
  kind?: string;
  status?: string;
  offset?: number;
  limit?: number;
};
interface Row {
  value: string;
  ref: string;
  id: number;
  created_at: string;
  head: number;
  lane: Lane;
  review: string | null;
  outcome: "adopted" | "declined" | null;
  refs: string;
}
function status(row: Row, retired: boolean): DirectionEdition["status"] {
  if (retired) return "retired";
  if (row.outcome) return row.outcome;
  if (row.head !== row.id) return "superseded";
  if (row.lane === "proposal") return "pending";
  if (row.lane === "inquiry") return "inquiry";
  return "active";
}
const select = `SELECT e.id,e.value,e.created_at,e.ref,d.lane,
 (SELECT max(revision) FROM direction_editions WHERE slug=d.slug AND lane=d.lane) head,
 r.outcome,r.review,(SELECT json_group_array(input ORDER BY rowid) FROM work_citations WHERE source=e.ref) refs
 FROM direction_editions d JOIN state_events e ON e.id=d.revision LEFT JOIN direction_reviews r ON d.revision=r.revision`;
const byPriority = (a: DirectionEdition, b: DirectionEdition) =>
  Number(b.status === "active") - Number(a.status === "active") ||
  (a.priority ?? 1000) - (b.priority ?? 1000) ||
  b.revision - a.revision;
function visibleStatus(e: DirectionEdition, status: string) {
  return e.status === status && !(status === "active" && e.project?.status === "missing");
}
function matches(e: DirectionEdition, o: Options, words: string[]) {
  if (o.status && !visibleStatus(e, o.status)) return false;
  if (o.kind && e.kind !== o.kind) return false;
  if (o.input && !e.refs.includes(o.input)) return false;
  if (o.task && !e.refs.some((r) => /^task:(\d+)(?:@\d+)?(?:#.*)?$/.exec(r)?.[1] === String(o.task))) return false;
  if (!words.length) return true;
  const haystack = JSON.stringify(e).toLowerCase();
  return words.every((word) => haystack.includes(word));
}
function resolveInput(db: DatabaseSync) {
  const state = db.prepare("SELECT current FROM state_revisions WHERE ref=?");
  const decision = db.prepare(
    `SELECT e.revision FROM decision_revisions r JOIN elicitations e ON e.id=r.decision_id WHERE r.decision_id=? AND r.revision=?`,
  );
  return (ref: string) => {
    // A portable citation is retained verbatim only when this checkout has
    // never observed the exact edition. Mark it visibly unavailable.
    if (ref.startsWith("direction:")) return null;
    if (ref.startsWith("state:")) return state.get(ref)?.current as string | null | undefined;
    if (!/^(decision|elicitation):/i.test(ref)) return ref;
    const match = /^decision:([1-9]\d*)@([1-9]\d*)$/.exec(ref);
    if (!match) return undefined;
    const current = decision.get(match[1]!, match[2]!);
    return current ? `decision:${match[1]}@${current.revision}` : undefined;
  };
}
function project(row: Row, resolve: (ref: string) => string | null | undefined): DirectionEdition {
  const { body, retired = false, ...meta }: DirectionDocument = JSON.parse(row.value);
  const refs: string[] = JSON.parse(row.refs);
  const changes: DirectionEdition["changes"] = [];
  for (const input of refs) {
    if (input === meta.proposal || input === meta.plan) continue;
    const current = resolve(input) ?? null;
    if (current !== input) changes.push({ input, current });
  }
  return {
    ...body,
    ...meta,
    refs,
    changes,
    revision: row.id,
    created_at: row.created_at,
    ref: row.ref,
    status: status(row, retired),
    ...(row.review ? { review: JSON.parse(row.review) } : {}),
  };
}
export function directionLedger(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS direction_editions(
 revision INTEGER PRIMARY KEY REFERENCES state_events(id), slug TEXT NOT NULL, lane TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS direction_heads ON direction_editions(slug,lane,revision);
 CREATE TABLE IF NOT EXISTS direction_reviews(revision INTEGER PRIMARY KEY REFERENCES direction_editions(revision),
 outcome TEXT NOT NULL CHECK(outcome IN ('adopted','declined')),review TEXT NOT NULL CHECK(json_valid(review)));`);
  const resolve = resolveInput(db);
  const insert = db.prepare("INSERT INTO direction_editions(revision,slug,lane) VALUES (?,?,?)");
  const review = db.prepare("INSERT INTO direction_reviews(revision,outcome,review) VALUES (?,?,?)");
  const exact = db.prepare(`${select} WHERE e.ref=?`);
  const head = db.prepare(`SELECT max(revision) revision FROM direction_editions WHERE slug=? AND lane=?`);
  const history = db.prepare(`${select} WHERE d.slug=? ORDER BY d.revision DESC`);
  const heads = db.prepare(
    `${select} WHERE d.revision IN (SELECT max(revision) FROM direction_editions GROUP BY slug,lane) ORDER BY d.revision DESC`,
  );
  const linked = db.prepare(
    `${select} WHERE e.ref IN (SELECT input FROM work_citations WHERE source=? UNION SELECT source FROM work_citations WHERE input=?) AND d.slug!=? ORDER BY d.revision DESC`,
  );
  const notes = db.prepare(
    `SELECT o.id,o.body,o.refs,o.created_at,t.name author FROM observations o LEFT JOIN trajectories t ON t.id=o.author_id WHERE o.subject=? ORDER BY o.id DESC`,
  );
  const projects = directionBindings(db);
  function decode(row: unknown) {
    const r = row as Row;
    const e = project(r, resolve);
    if (r.head !== r.id || r.lane === "proposal") return e;
    const binding = projects.get(e.slug);
    if (binding) {
      const { path, status, conflicts } = binding;
      e.project = { path, status: binding.ref !== e.ref && status === "synced" ? "local" : status, conflicts };
    }
    return e;
  }
  function latest(slug: string, lane: Lane) {
    const revision = head.get(slug, lane)?.revision;
    return revision ? stateRef("workspace", `direction/${lane}/${slug}`, Number(revision)) : null;
  }
  function find(ref: string) {
    const address = parseDirectionRef(ref);
    if (!address) throw Error("Use state:workspace/direction/<live|proposal|inquiry>/<slug>[@revision].");
    const pin = address.revision ? ref : latest(address.slug, address.lane);
    const row = pin && exact.get(pin);
    if (!row) throw Error(`No direction at ${ref}.`);
    return decode(row);
  }
  function read(ref: string, warnings: string[] = []) {
    const edition = find(ref);
    const entries = history.all(edition.slug).map(decode);
    return {
      warnings,
      edition,
      head: latest(edition.slug, parseDirectionRef(ref)!.lane)!,
      history: entries,
      related: linked.all(edition.ref, edition.ref, edition.slug).map(decode),
      notes: notes.all(edition.ref).map((row) => ({ ...row, refs: JSON.parse(String(row.refs)) }) as IdeaNote),
    };
  }
  function list(o: Options, cwd: string, trajectory?: string, warnings: string[] = []) {
    const roots = o.scope && o.scope !== "all" ? [directionScope(o.scope)] : directionRoots(db, cwd, trajectory);
    const words = o.query?.toLowerCase().trim().split(/\s+/) ?? [];
    const all = heads
      .all()
      .map(decode)
      .filter((e) => e.status !== "adopted" && (o.scope === "all" || appliesTo(e.scope, roots)) && matches(e, o, words))
      .sort(byPriority);
    const { offset = 0, limit = 50 } = o;
    const entries = all.slice(offset, offset + limit);
    return {
      warnings,
      entries,
      cwd,
      total: all.length,
      nextOffset: offset + limit < all.length ? offset + limit : null,
    };
  }
  const active = db.prepare(
    `${select} WHERE d.revision IN (SELECT max(revision) FROM direction_editions WHERE lane='live' GROUP BY slug)`,
  );
  function ambient(cwd: string, trajectory: string) {
    const rows = active.all();
    if (!rows.length) return;
    const roots = directionRoots(db, cwd, trajectory);
    return directionContext(
      rows
        .map(decode)
        .filter((e) => visibleStatus(e, "active") && appliesTo(e.scope, roots))
        .sort(byPriority),
    );
  }
  return {
    projects,
    latest,
    find,
    read,
    list,
    ambient,
    resolve,
    enroll(revision: number, slug: string, lane: Lane) {
      insert.run(revision, slug, lane);
    },
    review(revision: number, outcome: "adopted" | "declined", by: string, reason: string) {
      review.run(revision, outcome, JSON.stringify({ by, reason, at: new Date().toISOString() }));
    },
  };
}
