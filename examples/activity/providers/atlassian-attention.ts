import { createHash } from "node:crypto";
import { normalize, SourceError, validText, type Observation, type Page, type SourceAdapter } from "../adapter.ts";

export interface AtlassianAttentionConfig {
  site: string;
  routingAri: string;
  initialCutoff: string;
  pageSize: number;
  maxPages: number;
  product?: "jira" | "confluence" | null;
}
export interface AtlassianAttentionClient {
  readFeed(
    request: Readonly<{ after: string | null; first: number; product: "jira" | "confluence" | null }>,
    signal: AbortSignal,
  ): Promise<unknown>;
}
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new SourceError("invalid_record", true);
  return v as Record<string, unknown>;
};
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 32);
function validAtlassianAttentionConfig(c: AtlassianAttentionConfig): boolean {
  return (
    !!c &&
    /^https:\/\/[a-z0-9.-]+$/.test(c.site) &&
    c.routingAri.startsWith("ari:cloud:") &&
    Number.isFinite(Date.parse(c.initialCutoff)) &&
    Number.isInteger(c.pageSize) &&
    c.pageSize >= 1 &&
    c.pageSize <= 20 &&
    Number.isInteger(c.maxPages) &&
    c.maxPages >= 1 &&
    c.maxPages <= 10 &&
    (c.product === undefined || c.product === null || c.product === "jira" || c.product === "confluence")
  );
}

/** The signed-in user's Atlassian notification bell. Atlassian decides relevance. */
export class AtlassianAttentionAdapter implements SourceAdapter {
  readonly #cutoff: number;
  readonly #product: "jira" | "confluence" | null;
  readonly #limit: number;
  readonly #max: number;
  readonly #client: AtlassianAttentionClient;
  constructor(client: AtlassianAttentionClient, config: AtlassianAttentionConfig) {
    if (!validAtlassianAttentionConfig(config)) throw new SourceError("invalid_config", true);
    this.#client = client;
    this.#cutoff = Date.parse(config.initialCutoff);
    this.#product = config.product ?? null;
    this.#limit = config.pageSize;
    this.#max = config.maxPages;
  }
  async readPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    signal.throwIfAborted();
    let after = cursor;
    const items: Observation[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < this.#max; page++) {
      signal.throwIfAborted();
      const raw = await this.#client.readFeed({ after, first: this.#limit, product: this.#product }, signal);
      const feed = record(record(record(record(raw).data).notifications).notificationFeed);
      if (!Array.isArray(feed.nodes) || feed.nodes.length > this.#limit) throw new SourceError("invalid_record", true);
      let oldest = Number.POSITIVE_INFINITY;
      for (const value of feed.nodes) {
        const group = record(value);
        const head = record(group.headNotification);
        const content = record(head.content);
        const id = head.notificationId;
        if (
          !validText(id, 2048) ||
          !validText(head.timestamp, 64) ||
          !Number.isFinite(Date.parse(String(head.timestamp)))
        )
          throw new SourceError("invalid_record", true);
        if (seen.has(String(id))) throw new SourceError("cursor_gap", true);
        seen.add(String(id));
        const at = Date.parse(String(head.timestamp));
        oldest = Math.min(oldest, at);
        if (at < this.#cutoff) continue;
        const product = (Array.isArray(head.analyticsAttributes) ? head.analyticsAttributes : []).find(
          (a: any) => a?.key === "registrationProduct",
        )?.value;
        const kind = `${product === "confluence" ? "confluence" : "jira"}.notification.${typeof content.type === "string" ? content.type : "item"}`;
        const title = validText(content.entity && record(content.entity).title, 512, true)
          ? String(record(content.entity).title)
          : String(content.message ?? "Notification");
        items.push(
          normalize({
            eventId: String(id),
            revision: hash([head.timestamp, head.readState, content.type, content.message, title]),
            conversationKey: validText(group.groupId, 512) ? String(group.groupId) : String(id),
            occurredAt: new Date(at).toISOString(),
            kind,
            title: title.slice(0, 256),
            excerpt: validText(content.message, 1024, true) ? String(content.message) : "",
            direct: head.category === "direct",
            url: validText(content.url, 2048) ? String(content.url) : undefined,
          }),
        );
      }
      const info = record(feed.pageInfo ?? {});
      const next = typeof info.endCursor === "string" && info.endCursor ? info.endCursor : null;
      if (info.hasNextPage !== true || !next || oldest < this.#cutoff)
        return { items, nextCursor: next ?? "", more: false };
      after = next;
    }
    throw new SourceError("cursor_gap", true);
  }
}
