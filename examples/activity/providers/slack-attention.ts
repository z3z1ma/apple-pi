import { normalize, SourceError, validText, type Observation, type Page, type SourceAdapter } from '../adapter.ts';

export interface SlackAttentionConfig {
  workspaceId: string;
  initialCutoff: string;
  pageSize: number;
  maxPages: number;
}
export interface SlackActivityClient {
  readFeed(request: Readonly<{ cursor: string | null; limit: number }>, signal: AbortSignal): Promise<unknown>;
}
const team = (v: unknown): v is string => typeof v === 'string' && /^[TE][A-Z0-9]{2,63}$/.test(v);
const cursorOk = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 4096 && /^[A-Za-z0-9_=+/\-]+$/.test(v);
const ts = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9]\d{0,12})(?:\.\d{1,6})?$/.test(v);
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SourceError('invalid_record', true);
  return v as Record<string, unknown>;
};
const DIRECT = new Set(['at_user','at_user_group','at_channel','at_everyone','keyword','dm','list_user_mentioned','list_record_assigned','code_review_requested','unjoined_channel_mention','internal_channel_invite','external_channel_invite','external_dm_invite']);
export function validSlackAttentionConfig(c: SlackAttentionConfig): boolean {
  return !!c && team(c.workspaceId) && Number.isFinite(Date.parse(c.initialCutoff)) &&
    Number.isInteger(c.pageSize) && c.pageSize >= 1 && c.pageSize <= 50 &&
    Number.isInteger(c.maxPages) && c.maxPages >= 1 && c.maxPages <= 10;
}
function occurred(feedTs: string): string {
  const ms = Math.round(Number(feedTs) * 1000);
  if (!Number.isFinite(ms)) throw new SourceError('invalid_record', true);
  return new Date(ms).toISOString();
}

/** The signed-in user's Activity feed. Slack decides relevance; we only page and persist. */
export class SlackAttentionAdapter implements SourceAdapter {
  readonly #cutoff: number;
  readonly #limit: number;
  readonly #max: number;
  readonly #client: SlackActivityClient;
  constructor(client: SlackActivityClient, config: SlackAttentionConfig) {
    if (!validSlackAttentionConfig(config)) throw new SourceError('invalid_config', true);
    this.#client = client; this.#cutoff = Date.parse(config.initialCutoff); this.#limit = config.pageSize; this.#max = config.maxPages;
  }
  async readPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    signal.throwIfAborted();
    let next = cursor;
    const items: Observation[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < this.#max; page++) {
      signal.throwIfAborted();
      let raw: unknown;
      try { raw = await this.#client.readFeed({ cursor: next, limit: this.#limit }, signal); }
      catch (e) {
        signal.throwIfAborted();
        if (e instanceof SourceError) throw e;
        throw new SourceError('read_failed');
      }
      const body = record(raw);
      if (!Array.isArray(body.items) || body.items.length > this.#limit) throw new SourceError('invalid_record', true);
      let oldest = Number.POSITIVE_INFINITY;
      for (const value of body.items) {
        const row = record(value);
        const item = record(row.item);
        if (typeof row.key !== 'string' || !validText(row.key, 512) || typeof row.version !== 'string' || !validText(row.version, 128) || !ts(row.feed_ts) || typeof item.type !== 'string' || !/^[a-z0-9_]{1,64}$/.test(item.type)) throw new SourceError('invalid_record', true);
        if (seen.has(row.key)) throw new SourceError('cursor_gap', true);
        seen.add(row.key);
        const at = Date.parse(occurred(row.feed_ts));
        oldest = Math.min(oldest, at);
        if (at < this.#cutoff) continue;
        items.push(normalize({
          eventId: row.key, revision: row.version, conversationKey: row.key, occurredAt: occurred(row.feed_ts),
          kind: `slack.activity.${item.type}`, title: `Slack activity · ${item.type.replaceAll('_', ' ')}`,
          excerpt: row.is_unread === true ? 'Unread in your Activity feed.' : 'In your Activity feed.',
          direct: DIRECT.has(item.type) && row.is_bot !== true,
        }));
      }
      const cursor = body.nextCursor;
      const more = cursorOk(cursor);
      if (!more || oldest < this.#cutoff) return { items, nextCursor: JSON.stringify({ v: 1, cursor: more ? cursor : null, cutoff: this.#cutoff }), more: false };
      next = cursor;
    }
    throw new SourceError('cursor_gap', true);
  }
}
