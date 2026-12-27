// Watch the exact state revisions reachable from a report, not whatever
// revisions happen to be live by the time the watcher starts.
const [report] = process.argv.slice(2);
if (!report) throw Error("tripwire.mjs state:task:T/report@N");
await pi.state({ ref: report }); // reject floating or nonexistent roots
const params = [report];
// Keep each recursive step indexed rather than rebuilding all workspace citations on every wake check.
const graph = `WITH RECURSIVE basis(ref) AS (
  VALUES (?)
  UNION SELECT input FROM basis JOIN work_citations ON source=ref
)`;
const { rows } = await pi.introspect({
  query: `${graph} SELECT ref,(SELECT current FROM state_revisions WHERE ref=basis.ref) FROM basis
    WHERE lower(substr(ref,1,6))='state:' ORDER BY ref LIMIT 129`,
  params,
});
if (!rows.length || rows.length > 128) throw Error("Need 1–128 state inputs for one atomic guard.");
const review = rows.filter(([ref, current]) => ref !== current).map(([ref, current]) => ({ ref, current }));
const guard = { refs: [report], expected: rows.map(([ref]) => ref) };
const query = {
  sql: `${graph} SELECT ref FROM basis CROSS JOIN state_revisions USING(ref)
  WHERE advanced ORDER BY ref LIMIT 1`,
  params,
};
console.log(JSON.stringify(review.length ? { review } : { guard, select: { events: [{ query }] } }));
