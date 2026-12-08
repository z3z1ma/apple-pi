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
  readonly retryAfterMs?: number;
}
export function validText(value: unknown, max: number, allowEmpty = false): value is string {
  return typeof value === "string" && (allowEmpty || value.length > 0) && value.length <= max && !value.includes("\0");
}
export function normalize(value: unknown): Observation {
  if (!value || typeof value !== "object") throw new SourceError("invalid_record", true);
  const o = value as Record<string, unknown>;
  if (
    !validText(o.eventId, 512) ||
    !validText(o.revision, 512) ||
    !validText(o.conversationKey, 512) ||
    !validText(o.occurredAt, 64) ||
    !Number.isFinite(Date.parse(o.occurredAt)) ||
    !validText(o.kind, 128) ||
    !validText(o.title, 1024, true) ||
    !validText(o.excerpt, 8192, true) ||
    typeof o.direct !== "boolean" ||
    (o.actor !== undefined && !validText(o.actor, 512)) ||
    (o.url !== undefined && !validText(o.url, 2048))
  ) {
    throw new SourceError("invalid_record", true);
  }
  return {
    eventId: o.eventId,
    revision: o.revision,
    conversationKey: o.conversationKey,
    occurredAt: o.occurredAt,
    kind: o.kind,
    title: o.title,
    excerpt: o.excerpt,
    direct: o.direct,
    ...(o.actor === undefined ? {} : { actor: o.actor }),
    ...(o.url === undefined ? {} : { url: o.url }),
  };
}
