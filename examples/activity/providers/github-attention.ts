import { createHash } from "node:crypto";
import { SourceError, normalize, validText, type Observation, type Page, type SourceAdapter } from "../adapter.ts";
const repositoryName = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(v) &&
  !/\/(?:\.|\.\.)$/.test(v);
export const githubTime = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(Date.parse(v)).toISOString().replace(".000Z", "Z") === v;
const githubRecord = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new SourceError("invalid_record", true);
  return v as Record<string, unknown>;
};
const ordinaryNotification = (type: unknown, reason: unknown): boolean =>
  typeof type === "string" &&
  typeof reason === "string" &&
  ["Issue", "PullRequest", "Discussion"].includes(type) &&
  ["assign", "author", "comment", "mention", "review_requested", "subscribed", "team_mention"].includes(reason);

export interface GitHubAttentionConfig {
  accountKey: string; // Operator-attested identity label (not a credential).
  initialCutoff: string;
  pageSize: number;
  maxPages: number;
}
export interface GitHubAttentionClient {
  readNotifications(
    request: Readonly<{ since: string; before: string; page: number; limit: number }>,
    signal: AbortSignal,
  ): Promise<unknown>;
}
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const time = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
function validGitHubAttentionConfig(c: GitHubAttentionConfig): boolean {
  return (
    !!c &&
    typeof c.accountKey === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(c.accountKey) &&
    typeof c.initialCutoff === "string" &&
    Number.isFinite(Date.parse(c.initialCutoff)) &&
    Date.parse(c.initialCutoff) >= 1000 &&
    Number.isInteger(c.pageSize) &&
    c.pageSize >= 1 &&
    c.pageSize <= 100 &&
    Number.isInteger(c.maxPages) &&
    c.maxPages >= 1 &&
    c.maxPages <= 10
  );
}
/** Atomic bounded read of the authenticated user's unread notification inbox.
 * No repository scope, resource lookup, mutation, or per-page checkpoint. */
export class GitHubAttentionAdapter implements SourceAdapter {
  readonly #scope: string;
  readonly #initial: number;
  readonly #limit: number;
  readonly #maxPages: number;
  readonly #client: GitHubAttentionClient;
  readonly #now: () => number;
  constructor(client: GitHubAttentionClient, c: GitHubAttentionConfig, now = Date.now) {
    if (!validGitHubAttentionConfig(c)) throw new SourceError("invalid_config", true);
    this.#client = client;
    this.#now = now;
    this.#limit = c.pageSize;
    this.#maxPages = c.maxPages;
    this.#initial = Date.parse(c.initialCutoff);
    this.#scope = hash(["github-personal-notifications-v1", c.accountKey, c.initialCutoff, c.pageSize, c.maxPages]);
  }
  async readPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    signal.throwIfAborted();
    let watermark = Math.floor(this.#initial / 1000) * 1000;
    if (cursor !== null) {
      try {
        if (cursor.length > 512) throw new Error();
        const c = githubRecord(JSON.parse(cursor));
        if (c.scope !== this.#scope || !githubTime(c.watermark) || Date.parse(c.watermark) < watermark)
          throw new Error();
        watermark = Date.parse(c.watermark);
      } catch {
        throw new SourceError("cursor_gap", true);
      }
    }
    const now = this.#now();
    if (!Number.isSafeInteger(now) || now < this.#initial || now > 253402300799000 || now < watermark)
      throw new SourceError("invalid_clock", true);
    const until = Math.floor(now / 1000) * 1000;
    const checkpoint = (ms: number) => JSON.stringify({ scope: this.#scope, watermark: time(ms) });
    if (until <= watermark) return { items: [], nextCursor: checkpoint(watermark), more: false };
    const since = time(watermark - 1000),
      before = time(until);
    const items: Observation[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= this.#maxPages; page++) {
      signal.throwIfAborted();
      let raw: unknown;
      try {
        raw = await this.#client.readNotifications({ since, before, page, limit: this.#limit }, signal);
      } catch (e) {
        signal.throwIfAborted();
        if (e instanceof SourceError && ["forbidden", "unauthorized", "cursor_gap", "invalid_record"].includes(e.code))
          throw new SourceError(e.code, true);
        if (e instanceof SourceError && e.code === "rate_limited")
          throw new SourceError(
            "rate_limited",
            false,
            typeof e.retryAfterMs === "number" &&
              Number.isFinite(e.retryAfterMs) &&
              e.retryAfterMs >= 0 &&
              e.retryAfterMs <= 86400000
              ? e.retryAfterMs
              : undefined,
          );
        throw new SourceError("read_failed");
      }
      signal.throwIfAborted();
      const result = githubRecord(raw);
      if (
        !Array.isArray(result.notifications) ||
        result.notifications.length > this.#limit ||
        typeof result.more !== "boolean" ||
        (result.more && !result.notifications.length)
      )
        throw new SourceError("invalid_record", true);
      for (const entry of result.notifications) {
        signal.throwIfAborted();
        const n = githubRecord(entry),
          subject = githubRecord(n.subject);
        if (typeof n.id !== "string" || !/^\d{1,32}$/.test(n.id) || seen.has(n.id))
          throw new SourceError("cursor_gap", true);
        seen.add(n.id);
        // GitHub can return a thread whose updated_at predates the requested since.
        // Keep late revisions within the approved lookback; the inbox deduplicates replays.
        if (typeof n.unread !== "boolean" || !githubTime(n.updated_at) || n.updated_at > before)
          throw new SourceError("invalid_record", true);
        // Native provider relevance, not inferred from searched repositories. Drop nonordinary reasons/types.
        if (
          !n.unread ||
          !ordinaryNotification(subject.type, n.reason) ||
          Date.parse(n.updated_at) < this.#initial ||
          n.updated_at === before
        )
          continue;
        const repo = githubRecord(n.repository);
        if (!repositoryName(repo.full_name) || !validText(subject.title, 1024))
          throw new SourceError("invalid_record", true);
        const repository = repo.full_name.toLowerCase();
        const eventId = `notification:${n.id}`;
        items.push(
          normalize({
            eventId,
            revision: hash([n.updated_at, repository, subject.type, subject.title, n.reason]),
            conversationKey: eventId,
            occurredAt: n.updated_at,
            kind: "github.notification",
            title: subject.title,
            excerpt: `${repository} · ${subject.type} · ${n.reason}`,
            direct: ["assign", "mention", "review_requested", "team_mention"].includes(String(n.reason)),
          }),
        );
      }
      if (!result.more) return { items, nextCursor: checkpoint(until), more: false };
    }
    throw new SourceError("cursor_gap", true);
  }
}
