// Read-only data for the workspace Activity view: one page of observations, the selected stored excerpt,
// and summary charts. Args: <absolute config> <source|all> <page> <selected id> <search> [tab].
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
const [configPath, source = "all", pageArg = "1", selected = "", search = "", tab] = process.argv.slice(2);
if (!configPath || !isAbsolute(configPath)) throw new Error("invalid_config_path");
const { inbox, sources } = JSON.parse(readFileSync(configPath, "utf8"));
if (typeof inbox !== "string" || !isAbsolute(inbox)) throw new Error("invalid_inbox_path");
const db = new DatabaseSync(inbox, { readOnly: true });
const all = (sql: string, ...p: any[]) => db.prepare(sql).all(...p) as any[];
const pageSize = 50;
const review = "LEFT JOIN review_dispositions r USING(source_key, event_id, revision)";
const where: string[] = [],
  args: any[] = [];
if (source !== "all") {
  where.push("i.source_key = ?");
  args.push(source.startsWith("source:") ? source.slice(7) : source);
}
const term = search.trim().slice(0, 200).toLowerCase();
if (term) {
  where.push("(instr(lower(i.title),?) OR instr(lower(i.excerpt),?) OR instr(lower(coalesce(i.actor,'')),?))");
  args.push(term, term, term);
}
const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
const labels = new Map<string, string>();
for (const [name, label] of [
  ["github", "GitHub"],
  ["slack", "Slack"],
  ["atlassian", "Jira + Confluence"],
] as const) {
  const key = sources?.[name]?.sourceKey;
  if (typeof key === "string") labels.set(key, label);
}
const label = (key: string) => labels.get(key) ?? key;
function readPage() {
  // A review is unique and foreign-keyed to one item of the same source. Without a text
  // filter, count each index directly rather than probing reviews for every item.
  const { total, unreviewed } = term
    ? all(`SELECT count(*) total, count(*)-count(r.revision) unreviewed FROM items i ${review} ${w}`, ...args)[0]
    : all(
        `SELECT total, total-(SELECT count(*) FROM review_dispositions i ${w}) unreviewed
           FROM (SELECT count(*) total FROM items i ${w})`,
        ...args,
        ...args,
      )[0];
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const requested = Number(pageArg);
  const page = Math.min(pages, Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : 1));
  // Limit to the page before loading titles and joining reviews, including at deep offsets.
  const rows = all(
    `SELECT i.source_key, i.event_id, i.revision, i.occurred_at, i.title, coalesce(r.disposition,'unreviewed') d
    FROM (SELECT seq FROM items i ${w} ORDER BY occurred_at DESC, source_key, event_id, revision LIMIT ? OFFSET ?) page
    JOIN items i USING(seq) ${review} ORDER BY i.occurred_at DESC, i.source_key, i.event_id, i.revision`,
    ...args,
    pageSize,
    (page - 1) * pageSize,
  );
  const id = (x: any) => JSON.stringify([x.source_key, x.event_id, x.revision]);
  const items = rows.map((x) => ({
    id: id(x),
    label: x.title || "(untitled)",
    detail: `${x.occurred_at.slice(5, 16).replace("T", " ")} · ${label(x.source_key)} · ${x.d}`,
  }));
  let detail = null;
  // Only a row on the currently displayed page may supply detail. No stale selection
  // may bypass source/search filters or pagination, and malformed IDs are harmless.
  const chosen = rows.find((x) => id(x) === selected);
  if (chosen) {
    detail =
      all(
        `SELECT i.source_key, i.event_id, i.revision, i.title, i.excerpt, i.actor, i.kind, i.url, i.occurred_at,
      coalesce(r.disposition,'unreviewed') disposition, r.note, r.reviewed_at FROM items i ${review}
      WHERE i.source_key=? AND i.event_id=? AND i.revision=?`,
        chosen.source_key,
        chosen.event_id,
        chosen.revision,
      )[0] ?? null;
    if (detail) detail.source = label(detail.source_key);
  }
  return {
    request: { source, page: Number(pageArg), selected, search },
    items,
    detail,
    page,
    pages,
    total,
    unreviewed,
    prev: Math.max(1, page - 1),
    next: Math.min(pages, page + 1),
    hasPrev: page > 1,
    hasNext: page < pages,
  };
}

function readCharts() {
  const counts = all(
    `SELECT coalesce(r.disposition,'unreviewed') disposition, count(*) n FROM items i ${review} GROUP BY 1 ORDER BY 1`,
  );
  const byDay = all(
    `SELECT date(occurred_at) day, source_key source, count(*) n FROM items GROUP BY 1, 2 ORDER BY 1, 2`,
  ).map((x) => ({ ...x, source: label(x.source) }));
  return { counts, byDay };
}

try {
  db.exec("PRAGMA query_only = ON; PRAGMA busy_timeout = 3000; BEGIN;");
  const sourceOptions = [
    { id: "all", label: "All sources" },
    ...all("SELECT source_key FROM sources ORDER BY source_key").map((x) => ({
      id: `source:${x.source_key}`,
      label: label(x.source_key),
    })),
  ];
  const health = all(
    `SELECT source_key source, mode, last_attempt_at, last_success_at, consecutive_errors, retry_at, coalesce(error_code,'') error FROM sources ORDER BY 1`,
  ).map((x) => ({
    ...x,
    source: label(x.source),
    observation:
      x.mode === "off"
        ? "Disabled"
        : x.consecutive_errors > 0
          ? "Last poll failed"
          : x.last_success_at
            ? "Last poll succeeded"
            : "No success recorded",
  }));
  // Existing installations omit the tab argument and still receive the entire snapshot.
  const page = tab === undefined || tab === "inbox" ? readPage() : {};
  const charts = tab === undefined || tab === "charts" ? readCharts() : {};
  db.exec("COMMIT");
  console.log(JSON.stringify({ sourceOptions, health, ...page, ...charts }));
} finally {
  db.close();
}
