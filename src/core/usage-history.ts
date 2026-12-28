import type { UsageGroup } from "./api-results.d.ts";
export type { UsageGroup, UsageMeasure, CoordinationHistory, UsageHistory } from "./api-results.d.ts";

// Read-only browser history contract. Accounting is over recorded events, never inherited transcript copies.
export const usagePeriods = ["24h", "7d", "30d", "all"] as const;
export const usageGroups = ["agent", "task", "model", "day"] as const satisfies readonly UsageGroup[];
export type UsagePeriod = (typeof usagePeriods)[number];
