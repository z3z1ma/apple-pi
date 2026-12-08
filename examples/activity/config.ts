// Local preflight shared by installer and collector; no provider or database access.
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { SourceError, validText } from "./adapter.ts";
import type { Source } from "./inbox.ts";

export const sourceNames = ["github", "slack", "atlassian"] as const;
export type SourceName = (typeof sourceNames)[number];
const invalid = (): never => {
  throw new SourceError("invalid_config", true);
};
const record = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown, max: number) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max;
const path = (v: unknown): v is string => validText(v, 4096) && isAbsolute(v);
const timestamp = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(Date.parse(v)).toISOString() === (v.length === 20 ? v.replace("Z", ".000Z") : v);

export function readConfig(configPath: string) {
  if (!path(configPath)) throw new SourceError("invalid_config", true);
  let c: any;
  try {
    c = JSON.parse(readFileSync(configPath, "utf8"));
  } catch {
    return invalid();
  }
  if (
    !record(c) ||
    !path(c.inbox) ||
    c.retentionDays !== 30 ||
    !integer(c.intervalMs, 2_147_483_647) ||
    !record(c.sources)
  )
    return invalid();
  const keys = new Set<string>();
  for (const [name, s] of Object.entries(c.sources)) {
    if (
      !sourceNames.includes(name as SourceName) ||
      !record(s) ||
      !validText(s.sourceKey, 512) ||
      keys.has(s.sourceKey) ||
      !validText(s.policyVersion, 128) ||
      !timestamp(s.initialCutoff) ||
      !timestamp(s.approvedUntil) ||
      Date.parse(s.initialCutoff) >= Date.parse(s.approvedUntil) ||
      !integer(s.timeoutMs, 2_147_483_647) ||
      !integer(s.pageSize, name === "atlassian" ? 20 : name === "slack" ? 50 : 100) ||
      !integer(s.maxPages, 10)
    )
      return invalid();
    keys.add(s.sourceKey);
    if (
      name === "github" &&
      (typeof s.account !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(s.account) ||
        (s.gh !== undefined && !path(s.gh)))
    )
      return invalid();
    if (
      name === "slack" &&
      (!path(s.sessionPath) ||
        !path(s.browserProfilePath) ||
        (s.workspace !== undefined && (typeof s.workspace !== "string" || !/^[TE][A-Z0-9]{2,63}$/.test(s.workspace))))
    )
      return invalid();
    if (name === "atlassian" && (typeof s.site !== "string" || !/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(s.site)))
      return invalid();
  }
  return c as { inbox: string; intervalMs: number; retentionDays: 30; sources: Partial<Record<SourceName, any>> };
}

// A locally matched row is safe to inspect for pending reviews. Provider scope is
// additionally checked by registerSource before polling or writing health.
export function assertLocalBinding(
  row: Source | undefined,
  name: SourceName,
  src: { initialCutoff: string; policyVersion: string },
) {
  if (
    row &&
    (row.adapter !== `${name}-attention` ||
      row.initial_cutoff !== src.initialCutoff ||
      row.mode !== "list" ||
      row.policy_version !== src.policyVersion)
  )
    throw new SourceError("source_config_changed", true);
}
