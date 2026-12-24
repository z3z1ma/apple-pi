import { recordedCommandNames } from "../core/operation-names.ts";
// Search the same text leaves and host word index as the workspace palette. Scope before
// ordering/paging: a record can have matches far beyond the entries loaded in its reader.
export const searchableFields = [
  "text",
  "thinking",
  "content",
  "command",
  "message",
  "note",
  "title",
  "body",
  "query",
  "private_step",
  "stdout",
  "stderr",
]
  .map((field) => `'${field}'`)
  .join(", ");
export const searchPhrase = (text: string) => `"${text.replaceAll('"', '""')}"*`;
export const searchLike = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

// Keep the same cut as the transcript view. A fork shares its ancestors' rowids up to
// the cut; searching by entries.trajectory_id alone silently misses all of that history.
export const scopes = ["All", "Messages", "Replies", "Commands", "Output", "Entry #"] as const;
export type Scope = (typeof scopes)[number];
export const batchSize = 24;

// Match a literal phrase in a single field, not just a bag of indexed words. Prefer
// the actual recorded stream to a possibly shortened copy. Keep the count and rank
// per entry, even when several fields match. A high-water mark stabilizes subsequent
// offsets as new entries arrive. Only the requested batch crosses the wire.
export const RECORD_FIND_SQL = `WITH hits AS (
  SELECT e.id AS entry, e.seq, e.role, j.key AS field, j.fullkey AS leaf,
    j.path AS path, e.rowid AS sourceId,
    min((j.key NOT IN ('stdout', 'stderr')) * 1000000000 + j.id) AS priority
  FROM entry_text f JOIN entries e ON e.rowid = f.rowid
  JOIN lineage l ON l.ancestor_id = e.trajectory_id AND (l.through_seq IS NULL OR e.seq <= l.through_seq)
  JOIN json_tree(e.entry) j
  WHERE entry_text MATCH ?1 AND l.trajectory_id = ?2 AND j.type = 'text'
    AND j.key IN (${searchableFields}) AND j.key <> 'private_step' AND j.value LIKE ?3 ESCAPE '\\'
    AND (?6 IS NULL OR e.seq <= ?6)
    AND CASE ?7
      WHEN 'Messages' THEN (e.role = 'user' OR e.type = 'custom_message') AND j.key IN ('content','text','message')
      WHEN 'Replies' THEN e.role = 'assistant' AND (j.fullkey = '$.message.content' OR
        (j.path GLOB '$.message.content[[]*]' AND j.key = 'text' AND json_extract(e.entry, j.path || '.type') = 'text'))
      WHEN 'Commands' THEN j.key = 'command' AND e.role = 'assistant'
      WHEN 'Output' THEN e.role = 'toolResult' AND j.key IN ('stdout','stderr','text','content')
      ELSE 1 END
  GROUP BY e.seq
), page AS (
  SELECT *, count(*) OVER () AS total FROM hits ORDER BY seq DESC LIMIT ${batchSize} OFFSET ?5
), excerpts AS MATERIALIZED (
  SELECT page.*, json_extract(e.entry, page.leaf) AS text
  FROM page JOIN entries e ON e.rowid = page.sourceId
), placed AS (
  SELECT *, instr(lower(text), lower(?4)) AS p FROM excerpts
)
SELECT entry, seq, field, role,
  1 + length(substr(text, 1, p - 1)) - length(replace(substr(text, 1, p - 1), char(10), '')) AS line,
  substr(text, max(1,p-80), min(80,p-1)) AS before,
  substr(text,p,length(?4)) AS matched,
  substr(text,p+length(?4),80) AS after, total,
  CASE WHEN field = 'command' AND path GLOB '$.message.content[[]*].arguments' THEN (
    SELECT count(*) FROM entries source JOIN json_each(source.entry, '$.message.content') b
    WHERE source.rowid = placed.sourceId AND b.type = 'object' AND b.value ->> '$.type' = 'toolCall'
      AND b.value ->> '$.name' IN (${recordedCommandNames.map((name) => `'${name}'`).join(",")})
      AND b.key < CAST(substr(placed.path, length('$.message.content[') + 1) AS INTEGER)
  ) END AS commandIndex
FROM placed ORDER BY seq DESC`;

export function recordFindParams(
  text: string,
  trajectory: string,
  offset: number,
  through: number | null,
  scope: Scope,
) {
  return [searchPhrase(text), trajectory, searchLike(text), text, offset, through, scope];
}

export type RecordHit = TextHit | { entry: string; seq: number };

export type TextHit = {
  entry: string;
  seq: number;
  field: string;
  role: string | null;
  line: number;
  before: string;
  matched: string;
  after: string;
  total: number;
  commandIndex: number | null;
};

export function recordHit(row: unknown[]): TextHit {
  const [entry, seq, field, role, line, before, matched, after, total, commandIndex] = row;
  return { entry, seq, field, role, line, before, matched, after, total, commandIndex } as TextHit;
}

export function hitLine(hit: RecordHit) {
  if (!("field" in hit)) return;
  if (hit.field === "stdout" || hit.field === "stderr") return `${hit.field}:${hit.line}`;
  return hit.role === "toolResult" && hit.field !== "command" ? String(hit.line) : undefined;
}
