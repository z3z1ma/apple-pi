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

// One hit per entry, preferring a recorded output stream to the model's possibly shortened copy.
// The exact total counts matching entries, not a global index count or the loaded window.
export const RECORD_FIND_SQL = `WITH hits AS (
  SELECT e.id AS entry, e.seq, e.role, j.key AS field, j.value AS text,
    min((j.key NOT IN ('stdout', 'stderr')) * 1000000 + j.id)
  FROM entry_text f JOIN entries e ON e.rowid = f.rowid JOIN json_tree(e.entry) j
  WHERE entry_text MATCH ?1 AND e.trajectory_id = ?2 AND j.type = 'text'
    AND j.key IN (${searchableFields}) AND j.value LIKE ?3 ESCAPE '\\'
  GROUP BY e.seq
), placed AS (SELECT *, instr(lower(text), lower(?4)) AS p FROM hits)
SELECT entry, seq, field, role,
  1 + length(substr(text, 1, p - 1)) - length(replace(substr(text, 1, p - 1), char(10), '')) AS line,
  substr(text, max(1,p-80), min(80,p-1)) AS before,
  substr(text,p,length(?4)) AS matched,
  substr(text,p+length(?4),80) AS after,
  count(*) OVER () AS total
FROM placed ORDER BY seq DESC LIMIT 1 OFFSET ?5`;

export function recordFindParams(text: string, trajectory: string, index: number) {
  return [searchPhrase(text), trajectory, searchLike(text), text, index];
}

export type RecordHit = {
  entry: string;
  seq: number;
  field: string;
  role: string | null;
  line: number;
  before: string;
  matched: string;
  after: string;
  total: number;
};

export function recordHit(row: unknown[]): RecordHit {
  const [entry, seq, field, role, line, before, matched, after, total] = row;
  return { entry, seq, field, role, line, before, matched, after, total } as RecordHit;
}

export function hitLine(hit: RecordHit) {
  if (hit.field === "stdout" || hit.field === "stderr") return `${hit.field}:${hit.line}`;
  return hit.role === "toolResult" ? String(hit.line) : undefined;
}
