import type { DatabaseSync } from "node:sqlite";
import { searchPredicate } from "./supervision-search.ts";

// Keep pre-review history addressable, but seek each source independently. In
// particular, don't sort the entire union or materialize all keys in the reader.
// CROSS JOIN pins the legacy lookup to root Supervisor runs before tracking,
// rather than scanning unrelated completions in the entire workspace.
const sources = {
  review: `SELECT r.*,NULL AS publication,t.name AS agentName,o.task_id AS task
    FROM supervisor_reviews r LEFT JOIN trajectories t ON t.id=r.agent
    LEFT JOIN run_task_owners o ON o.run_id=r.subject_run`,
  publication: `SELECT id,at AS requested,NULL AS agent,'reported' AS status,NULL AS dismissed_by,NULL AS started,NULL AS ended,
    'legacy' AS trigger,id AS publication,body,author_id AS supervisor,NULL AS agentName,NULL AS task,agents
    FROM supervisor_publications`,
  run: `SELECT r.id,r.started_at AS requested,NULL AS agent,'reported' AS status,NULL AS dismissed_by,r.started_at AS started,
    r.ended_at AS ended,'legacy' AS trigger,NULL AS publication,json_extract(c.metadata,'$.message') AS body,
    r.trajectory_id AS supervisor,NULL AS agentName,NULL AS task FROM supervisors s
    CROSS JOIN coordination_runs r ON r.trajectory_id=s.trajectory_id CROSS JOIN run_completions c ON c.run_id=r.id
    WHERE s.root=1 AND r.id<coalesce((SELECT min(run_id) FROM supervisor_review_runs),9223372036854775807)
    AND c.outcome='suspended' AND json_type(c.metadata,'$.message')='text'
    AND (SELECT stop_reason FROM inferences WHERE id=(SELECT max(inference_id) FROM inference_run_owners WHERE run_id=r.id)) IN ('stop','length')`,
};
type Source = keyof typeof sources;
export type Key = { id: string; requested: string; ordinal: number };
export type Search = { query: string; scope: string; locale: string; zone: string };
const order = (a: Key, b: Key) =>
  b.requested.localeCompare(a.requested) || b.ordinal - a.ordinal || b.id.localeCompare(a.id);
function scopeFor(source: Source, agent: string | null) {
  if (!agent) return "1";
  if (agent === "workspace") return "q.agent IS NULL";
  if (source === "publication") return "EXISTS(SELECT 1 FROM json_each(q.agents) WHERE value=:agent)";
  return "q.agent=:agent";
}

export function historyReader(db: DatabaseSync, agent: string | null = null) {
  function select(source: Source, where: string, limit: number, before?: Key, ordinal?: number) {
    // Source name is the final tie-breaker for equal times *and* equal ordinals.
    const seek = before ? `(q.requested,q.id) ${source < before.id.split("-")[0]! ? "<=" : "<"} (:at,:n)` : "1";
    const sql = `SELECT '${source}-'||q.id AS id,q.requested,q.id AS ordinal FROM (${sources[source]}) q
      WHERE ${scopeFor(source, agent)} AND (${where}) AND ${seek}
      ORDER BY q.requested DESC,q.id DESC LIMIT :limit`;
    return db.prepare(sql).all({
      limit,
      ...(agent && agent !== "workspace" && { agent }),
      ...(before && { at: before.requested, n: before.ordinal }),
      ...(ordinal !== undefined && { ordinal }),
    }) as Key[];
  }
  function byId(id: string | null) {
    const match = /^(review|publication|run)-(\d+)$/.exec(id ?? "");
    if (!match || !Number.isSafeInteger(Number(match[2]))) return;
    return select(match[1] as Source, "q.id=:ordinal", 1, undefined, Number(match[2]))[0];
  }
  function first(where: string, limit: number, before?: Key, includePublications = true) {
    const keys = [...select("review", where, limit, before), ...select("run", where, limit, before)];
    if (includePublications) keys.push(...select("publication", where, limit, before));
    return keys.sort(order).slice(0, limit);
  }
  function page(before: string | null, search?: Search) {
    const where = search ? searchPredicate(db, search.query, search.scope, search.locale, search.zone) : "1";
    const rows = first(where, 101, byId(before));
    const hasMore = rows.length > 100;
    const keys = rows.slice(0, 100);
    return { keys, hasMore, ...(hasMore && { cursor: keys[99]!.id }) };
  }
  const latest = (publications: boolean) =>
    first(
      `${agent ? "" : "q.agent IS NULL AND "}q.status='reported' AND q.body IS NOT NULL AND q.body!=''`,
      1,
      undefined,
      publications,
    )[0];
  function withExtras(keys: Key[], selected: string | null) {
    const ended = db
      .prepare(
        `SELECT id FROM supervisor_reviews WHERE ended IS NOT NULL ${agent ? "AND agent IS ?" : ""} ORDER BY ended DESC,id DESC LIMIT 1`,
      )
      .get(...(agent ? [agent === "workspace" ? null : agent] : []));
    const extra = [
      byId(selected),
      latest(true),
      select("review", "q.status='running'", 1)[0],
      ended && byId(`review-${ended.id}`),
    ];
    const all = new Map(keys.map((k) => [k.id, k]));
    for (const k of extra) if (k) all.set(k.id, k);
    return [...all.values()].sort(order);
  }
  return {
    page,
    byId,
    withExtras,
    latest: () => latest(false),
    activity: () => first("q.started IS NOT NULL", 32, undefined, false),
    active: () => select("review", "q.status='running'", 1)[0],
    queued: () => Number(db.prepare("SELECT count(*) AS n FROM supervisor_reviews WHERE status='queued'").get()!.n),
  };
}
