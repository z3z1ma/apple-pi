// One predicate in three roles: find, sleep, recheck at pickup.
const [parent, language] = process.argv.slice(2);
const params = [Number(parent), language];
if (!Number.isSafeInteger(params[0]) || params[0] < 1 || !language) throw Error("forage.mjs PARENT LANGUAGE");
const eligible = `FROM tasks t JOIN state_current s ON s.scope='task:'||t.id AND s.key='proof'
  WHERE t.parent_id=? AND json_extract(s.value,'$.language')=?
    AND t.status='ready' AND NOT EXISTS (
      SELECT 1 FROM participation p WHERE p.task_id=t.id AND p.left_at IS NULL)`;
const sql = `SELECT t.id,s.revision,s.ref ${eligible} ORDER BY t.id LIMIT 1`;
const { rows } = await pi.introspect({ query: sql, params });
if (!rows.length) {
  console.log(JSON.stringify({ select: { events: [{ query: { sql, params } }], timeout_ms: 600000 } }));
} else {
  const [[id, revision, ref]] = rows;
  const when = `SELECT 1 ${eligible} AND t.id=? AND s.revision=?`;
  console.log(
    JSON.stringify({
      state: { ref },
      task: { id, action: "join", pickup: true, when, params: [...params, id, revision] },
    }),
  );
}
