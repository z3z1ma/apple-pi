import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { Host } from "./host.ts";
import { sendJson } from "./server.ts";
import { queryReadOnly } from "./store.ts";

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

function rows(host: Host, query: string) {
  const { columns, rows } = queryReadOnly(join(host.state().host.state_dir, "workspace.db"), query);
  return (rows as unknown as unknown[][]).map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
}

// Read-only views of what was dispatched: each inference's readings, the stack it sent, and the operations a
// trajectory's scripts called without an inference.
export async function inferenceRoute(host: Host, request: IncomingMessage, url: URL, response: ServerResponse) {
  const path = url.pathname;
  if (request.method === "GET" && /^\/api\/trajectories\/[^/]+\/inferences$/.test(path)) {
    const name = decodeURIComponent(path.split("/")[3]);
    const found = rows(
      host,
      `SELECT i.id, i.leaf_entry_id, i.provider || '/' || i.model AS model, i.effort, json_extract(i.readings, '$.text') AS readings,
              i.stop_reason, i.error, i.created_at
       FROM inferences i JOIN trajectories t ON t.id = i.trajectory_id WHERE t.name = ${quote(name)} ORDER BY i.id`,
    );
    sendJson(response, 200, found);
  } else if (request.method === "GET" && /^\/api\/trajectories\/[^/]+\/script-calls$/.test(path)) {
    const name = decodeURIComponent(path.split("/")[3]);
    const found = rows(
      host,
      `SELECT c.id, c.name, c.arguments, c.result, c.is_error, c.created_at
       FROM script_calls c JOIN trajectories t ON t.id = c.trajectory_id WHERE t.name = ${quote(name)} ORDER BY c.id`,
    );
    sendJson(response, 200, found);
  } else if (request.method === "GET" && /^\/api\/inferences\/\d+\/stack$/.test(path)) {
    const [found] = rows(host, `SELECT stack FROM inferences WHERE id = ${Number(path.split("/")[3])}`);
    if (found) sendJson(response, 200, JSON.parse(found.stack as string));
    else sendJson(response, 404, { error: "no such inference" });
  } else return false;
  return true;
}
