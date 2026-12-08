import { boundedJson } from "./bounded-json.ts";
import { SourceError } from "../adapter.ts";
import type { AtlassianAttentionClient } from "./atlassian-attention.ts";

const QUERY = "547827b31142410985e7b523f94a1e9afeda892ba68449fa65f2c371d2354519";
export class AtlassianNotificationFeedClient implements AtlassianAttentionClient {
  readonly #site: string;
  readonly #ari: string;
  readonly #auth: string;
  readonly #fetch: typeof fetch;
  constructor(config: { site: string; routingAri: string; authorization: string }, fetchImpl: typeof fetch) {
    if (
      !/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(config.site) ||
      !config.routingAri.startsWith("ari:cloud:") ||
      !/^(Basic|Bearer) \S+$/.test(config.authorization)
    )
      throw new SourceError("invalid_config", true);
    this.#site = config.site;
    this.#ari = config.routingAri;
    this.#auth = config.authorization;
    this.#fetch = fetchImpl;
  }
  async readFeed(
    request: { after: string | null; first: number; product: "jira" | "confluence" | null },
    signal: AbortSignal,
  ): Promise<unknown> {
    const variables = {
      first: request.first,
      after: request.after,
      categoryFilter: null,
      readStateFilter: null,
      productFilter: request.product,
      beforeTimestamp: null,
      afterTimestamp: null,
      includeActor: null,
      excludeActor: null,
      includeContentBody: false,
      collabContextRoutingAri: this.#ari,
      sort: null,
      includeAppliedSort: false,
      includeRankingMetadata: false,
    };
    const url = `${this.#site}/gateway/api/graphql/pq/${QUERY}?operation=notificationGroupsClientFeedQuery&variables=${encodeURIComponent(JSON.stringify(variables))}`;
    const response = await this.#fetch(url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal,
      headers: { Authorization: this.#auth, Accept: "application/json", "Content-Type": "application/json" },
    });
    if (response.status === 401 || response.status === 403) throw new SourceError("unauthorized", true);
    if (response.status === 415) throw new SourceError("unsupported_media_type", true);
    if (response.status === 429) throw new SourceError("rate_limited", false, 60_000);
    if (response.status !== 200) throw new SourceError("read_failed");
    return boundedJson(response, signal);
  }
}
