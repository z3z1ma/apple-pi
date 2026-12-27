// Citations point back in time. Walk them backwards to discover descendants.
// UNION, not UNION ALL: each address is expanded once, even in cycles.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";

// Identify one local script by path and contents. No upload or execution.
async function identify(path) {
  const absolute = resolve(path);
  if (/[#\r\n]/.test(absolute)) throw Error("Use a path without # or newlines.");
  const file = await open(absolute, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 1024 * 1024) throw Error("Use a regular script up to 1 MiB.");
    const hash = createHash("sha256")
      .update(await file.readFile())
      .digest("hex");
    return `file:${absolute}@sha256:${hash}`;
  } finally {
    await file.close();
  }
}

const [arg, path] = process.argv.slice(2);
if (!arg || (arg === "--file" && !path)) throw Error("echo.mjs observation:N | --file SCRIPT");
const origin = arg === "--file" ? await identify(path) : arg;
const { rows } = await pi.introspect({
  query: `WITH RECURSIVE family(ref) AS (
    VALUES (?)
    UNION SELECT source FROM family JOIN work_citations ON input=ref
  ) SELECT input,source FROM family CROSS JOIN work_citations ON input=ref
    ORDER BY input,source LIMIT 25`,
  params: [origin],
});
const edges = rows.slice(0, 24);

// Ask only for the records we will show. Previews are raw excerpts, never
// conclusions inferred from a citation or from a decision's question.
const refs = [...new Set([origin, ...edges.map(([, source]) => source)])];
const { rows: excerpts } = await pi.introspect({
  query: `WITH wanted(ref) AS (SELECT value FROM json_each(?))
    SELECT ref,author_id,substr(body,1,300),NULL FROM wanted JOIN observations ON id=substr(ref,13)
      WHERE ref='observation:'||id
    UNION ALL SELECT w.ref,s.changed_by,substr(s.value,1,300),NULL FROM wanted w JOIN state_events s USING(ref)
    UNION ALL SELECT ref,trajectory_id,substr(result,1,300),outcome FROM wanted JOIN run_results ON run_id=substr(ref,5)
      WHERE ref='run:'||run_id
    UNION ALL SELECT ref,changed_by,substr(result,1,300),outcome FROM wanted JOIN task_results ON completion_id=substr(ref,instr(ref,'@')+1)
      WHERE ref='task:'||task_id||'@'||completion_id`,
  params: [JSON.stringify(refs)],
});
if (arg !== "--file" && !excerpts.some(([ref]) => ref === origin))
  throw Error("Use an exact observation, state, run or task completion reference.");
const notes = excerpts.map(([ref, author, excerpt, outcome]) => ({ ref, author, excerpt, outcome }));
console.log(JSON.stringify({ origin, citedBy: edges, more: rows.length > edges.length, notes }));
