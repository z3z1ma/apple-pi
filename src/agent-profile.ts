import type { DatabaseSync } from "node:sqlite";
import { entryHeaders } from "./record-headers.ts";

// Own work only. Do not walk fork ancestry or include descendants' usage.
export function agentProfile(db: DatabaseSync, id: string) {
  const totals = db
    .prepare(`SELECT count(*) AS steps, total(input_tokens) AS input, total(output_tokens) AS output,
    total(cache_read_tokens) AS cached, total(cache_write_tokens) AS written, total(cost) AS cost,
    count(*)-count(cost) AS missingCost, count(*)-count(input_tokens+output_tokens+cache_read_tokens+cache_write_tokens) AS missingTokens,
    (SELECT count(*) FROM coordination_runs WHERE trajectory_id=?1) AS runs
    FROM entry_usage WHERE trajectory_id=?1`)
    .get({ 1: id }) as Record<
    "steps" | "input" | "output" | "cached" | "written" | "cost" | "missingTokens" | "missingCost" | "runs",
    number
  >;
  const context = db
    .prepare(`SELECT context_tokens AS used FROM inferences WHERE trajectory_id=? ORDER BY id DESC LIMIT 64`)
    .all(id)
    .reverse()
    .map((r) => r.used as number | null);
  const cache = db
    .prepare(`SELECT 1.0*cache_read_tokens/(input_tokens+cache_read_tokens+cache_write_tokens) AS share
    FROM entry_usage WHERE trajectory_id=? ORDER BY seq DESC LIMIT 64`)
    .all(id)
    .reverse()
    .map((r) => r.share as number | null);
  const rows = db
    .prepare(`SELECT tool AS name,count(*) AS uses,total(is_error) AS errors FROM (${entryHeaders})
    WHERE trajectory_id=? AND role='toolResult' AND tool IS NOT NULL GROUP BY tool ORDER BY uses DESC,tool`)
    .all(id) as { name: string; uses: number; errors: number }[];
  return {
    ...totals,
    context,
    cache,
    tools: rows.slice(0, 6),
    results: rows.reduce((sum, r) => sum + r.uses, 0),
    errors: rows.reduce((sum, r) => sum + r.errors, 0),
  };
}
