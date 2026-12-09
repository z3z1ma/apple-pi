// Read-only, normalized source contract. No provider credentials or external writes.
// Historic modes remain readable from v1 inbox rows; new acquisition is list-only.
export type Mode = "off" | "list" | "direct" | "all";
export const sourceAdapters = ["local-jsonl", "github-attention", "slack-attention", "atlassian-attention"] as const;
export interface Observation {
  eventId: string;
  revision: string;
  conversationKey: string;
  occurredAt: string;
  kind: string;
  title: string;
  excerpt: string;
  actor?: string;
  url?: string;
  direct: boolean;
}
export interface Page {
  items: Observation[];
  nextCursor: string;
  more: boolean;
}
export interface SourceAdapter {
  readPage(cursor: string | null, signal: AbortSignal): Promise<Page>;
}
export interface SourceConfig {
  sourceKey: string;
  adapter: (typeof sourceAdapters)[number];
  scopeFingerprint: string;
  initialCutoff: string;
  mode: "list";
  policyVersion: string;
}
export class SourceError extends Error {
  constructor(code: string, readonlyPermanent = false, retryAfterMs?: number) {
    super(code);
    this.code = code;
    this.permanent = readonlyPermanent;
    this.retryAfterMs = retryAfterMs;
  }
  readonly code: string;
  readonly permanent: boolean;
  readonly retryAfterMs?: number | undefined;
}
export function validText(value: unknown, max: number, allowEmpty = false): value is string {
  return typeof value === "string" && (allowEmpty || value.length > 0) && value.length <= max && !value.includes("\0");
}
function recordText(value: unknown, max: number, allowEmpty = false): string {
  if (!validText(value, max, allowEmpty)) throw new SourceError("invalid_record", true);
  return value;
}
function optionalRecordText(value: unknown, max: number): string | undefined {
  return value === undefined ? undefined : recordText(value, max);
}
export function normalize(value: unknown): Observation {
  if (!value || typeof value !== "object") throw new SourceError("invalid_record", true);
  const o = value as Record<string, unknown>;
  const eventId = recordText(o.eventId, 512);
  const revision = recordText(o.revision, 512);
  const conversationKey = recordText(o.conversationKey, 512);
  const occurredAt = recordText(o.occurredAt, 64);
  if (!Number.isFinite(Date.parse(occurredAt))) throw new SourceError("invalid_record", true);
  const kind = recordText(o.kind, 128);
  const title = recordText(o.title, 1024, true);
  const excerpt = recordText(o.excerpt, 8192, true);
  if (typeof o.direct !== "boolean") throw new SourceError("invalid_record", true);
  const actor = optionalRecordText(o.actor, 512);
  const url = optionalRecordText(o.url, 2048);
  return {
    eventId,
    revision,
    conversationKey,
    occurredAt,
    kind,
    title,
    excerpt,
    direct: o.direct,
    ...(actor === undefined ? {} : { actor }),
    ...(url === undefined ? {} : { url }),
  };
}
