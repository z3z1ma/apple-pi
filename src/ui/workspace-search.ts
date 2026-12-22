import { useState, useEffect } from "react";
import * as api from "./api.ts";
import { searchableFields, searchLike, searchPhrase } from "./record-find-model.ts";

// address: the agent's name, or a retired agent's id.
export type Hit = {
  seq: number;
  agent: string | null;
  task: number | null;
  entry: string | null;
  at: string;
  field: string;
  role: string | null;
  line: number;
  text: string;
  offset: number;
  total: number;
  address: string | null;
};

// The leaves of an entry a human reads as someone's words, a command or output; ids, models and the system prompt are not.
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// Entries of every agent and messages on tasks that contain the text, newest first: where it matches, on which line,
// the text around it and how many match in all. In a command's result the recorded stream wins over the text the model
// was given, so the line number is the stream's. The host runs it read-only like any introspect.
function searchSql(text: string, limit: number) {
  const like = `${literal(searchLike(text))} ESCAPE '\\'`;
  // The host's word index finds the entries, newest first; only those are read to place the match.
  const words = literal(searchPhrase(text));
  return `WITH found AS (SELECT rowid FROM entry_text WHERE entry_text MATCH ${words} ORDER BY rowid DESC LIMIT ${limit}), hits AS (
  SELECT t.name AS agent, NULL AS task, e.id AS entry, json_extract(e.entry, '$.timestamp') AS at, j.key AS field, e.role AS role, j.value AS text, IIF(t.retired_at IS NULL, t.name, t.id) AS address, e.seq AS seq, min((j.key NOT IN ('stdout', 'stderr')) * 1000000 + j.id)
  FROM found f JOIN entries e ON e.rowid = f.rowid JOIN trajectories t ON t.id = e.trajectory_id JOIN json_tree(e.entry) j
  WHERE j.type = 'text' AND j.key IN (${searchableFields}) AND j.value LIKE ${like}
  GROUP BY e.trajectory_id, e.seq
  UNION ALL
  SELECT NULL, m.task_id, NULL, m.created_at, 'message', NULL, m.body, NULL, m.id, NULL FROM messages m WHERE m.task_id IS NOT NULL AND m.body LIKE ${like}
), placed AS (SELECT *, instr(lower(text), lower(${literal(text)})) AS p FROM hits)
SELECT agent, task, entry, at, field, role,
  1 + length(substr(text, 1, p)) - length(replace(substr(text, 1, p), char(10), '')) AS line,
  substr(text, max(1, p - 160), 320 + ${text.length}) AS text, p - max(1, p - 160) AS offset, (SELECT count(*) FROM entry_text WHERE entry_text MATCH ${words}) + sum(task IS NOT NULL) OVER () AS total, address, seq
FROM placed ORDER BY at DESC LIMIT ${limit}`;
}
// Runs one search at a time: a newer text cancels the query still running for an older one.
export function useSearch(text: string, limit: number) {
  const [found, setFound] = useState<{ text: string; hits: Hit[]; error?: string }>({ text: "", hits: [] });
  useEffect(() => {
    if (!text) return setFound({ text, hits: [] });
    const abort = new AbortController();
    api.introspect(searchSql(text, limit), abort.signal).then(
      (result) =>
        setFound(
          "error" in result
            ? { text, hits: [], error: result.error }
            : {
                text,
                hits: result.rows.map(
                  ([agent, task, entry, at, field, role, line, text, offset, total, address, seq]) =>
                    ({ agent, task, entry, at, field, role, line, text, offset, total, address, seq }) as Hit,
                ),
              },
        ),
      () => {
        if (!abort.signal.aborted) setFound({ text, hits: [], error: "Could not search records." });
      },
    );
    return () => abort.abort();
  }, [text, limit]);
  if (found.text !== text) return { text, hits: [], total: 0, searching: true };
  return { ...found, total: found.hits[0]?.total ?? 0, searching: false };
}
