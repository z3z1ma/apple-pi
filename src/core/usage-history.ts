// Read-only browser history contract. Accounting is over recorded events, never inherited transcript copies.
export const usagePeriods = ["24h", "7d", "30d", "all"] as const;
export const usageGroups = ["agent", "task", "model", "day"] as const;
export type UsagePeriod = (typeof usagePeriods)[number];
export type UsageGroup = (typeof usageGroups)[number];

export type UsageMeasure = {
  responses: number;
  cost: number;
  unknownCost: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  unknownTokens: number;
  dispatches: number;
  errors: number;
  contextSum: number;
  contextMax: number | null;
};

export type CoordinationHistory = {
  limited: boolean;
  limit: number;
  runs: number;
  open: number;
  aborted: number;
  peer: number;
  watcher: number;
  noTool: number;
  peerOrWatcherNoTool: number;
  unclassified: number;
};

export type UsageHistory = {
  asOf: string;
  since: string | null;
  group: UsageGroup;
  sampleLimit: number;
  responseLimited: boolean;
  dispatchLimited: boolean;
  total: UsageMeasure;
  coordination: CoordinationHistory;
  omittedGroups: number;
  rows: Array<UsageMeasure & { key: string; label: string }>;
};
