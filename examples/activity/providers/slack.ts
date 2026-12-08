import { createHash } from 'node:crypto';
import { normalize, SourceError, validText, type Page, type SourceAdapter } from '../adapter.ts';

// Offline contract, not an SDK transport. Implementations must restrict reads to
// ordinary public channel history and verify the channel metadata. No enumeration,
// private channels, DMs, threads, mark-read, credentials or network code here.
export interface SlackReadClient {
  readHistory(request: Readonly<{
    workspaceId: string; channelId: string; oldestExclusive: string;
    latestInclusive: string; cursor: string | null; limit: number;
  }>, signal: AbortSignal): Promise<unknown>;
}
export interface SlackConfig {
  workspaceId: string;
  channelIds: readonly string[];
  initialCutoff: string;
  directUserId?: string;
  pageSize?: number;
}
// Fake responses: {workspaceId, channelId, publicChannel: true, messages, nextCursor}.
// Messages: ordinary top-level {type: 'message', ts, user, text}; optional edited.ts.
// Other message subtypes and replies are not collected. History polling cannot
// guarantee discovery of late visibility, edits or deletions in closed windows.
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id = (v: unknown, prefix: RegExp): v is string => typeof v === 'string' && prefix.test(v);
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SourceError('invalid_record', true);
  return v as Record<string, unknown>;
};
const timestamp = (v: unknown): bigint => {
  if (typeof v !== 'string' || !/^(0|[1-9]\d{0,10})\.\d{6}$/.test(v)) throw new SourceError('invalid_record', true);
  return BigInt(v.replace('.', ''));
};
const format = (v: bigint) => `${v / 1000000n}.${String(v % 1000000n).padStart(6, '0')}`;
interface Cursor { scope: string; oldest: string; latest: string; index: number; token: string | null }

export class SlackAdapter implements SourceAdapter {
  private readonly cfg: Readonly<SlackConfig>;
  private readonly scope: string;
  private readonly cutoff: bigint;
  private readonly limit: number;
  private readonly client: SlackReadClient;
  private readonly now: () => number;
  constructor(client: SlackReadClient, cfg: SlackConfig, now = Date.now) {
    this.client = client;
    this.now = now;
    const cutoff = Date.parse(cfg.initialCutoff);
    const limit = cfg.pageSize ?? 100;
    if (!id(cfg.workspaceId, /^T[A-Z0-9]{1,63}$/) || !Array.isArray(cfg.channelIds) ||
        cfg.channelIds.length < 1 || cfg.channelIds.length > 50 ||
        !cfg.channelIds.every(c => id(c, /^C[A-Z0-9]{1,63}$/)) || new Set(cfg.channelIds).size !== cfg.channelIds.length ||
        !Number.isFinite(cutoff) || cutoff < 1 || !Number.isInteger(limit) || limit < 1 || limit > 1000 ||
        (cfg.directUserId !== undefined && !id(cfg.directUserId, /^[UW][A-Z0-9]{1,63}$/))) throw new SourceError('invalid_config', true);
    this.cfg = { ...cfg, channelIds: [...cfg.channelIds] };
    this.cutoff = BigInt(cutoff) * 1000n - 1n;
    this.limit = limit;
    this.scope = hash([cfg.workspaceId, this.cfg.channelIds, cfg.initialCutoff, cfg.directUserId ?? null, limit]);
  }
  async readPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    signal.throwIfAborted();
    let c: Cursor = { scope: this.scope, oldest: format(this.cutoff), latest: format(this.cutoff), index: 0, token: null };
    if (cursor !== null) {
      try {
        if (cursor.length > 8192) throw new Error();
        c = JSON.parse(cursor);
        if (c.scope !== this.scope || timestamp(c.oldest) < this.cutoff || timestamp(c.latest) < timestamp(c.oldest) ||
            !Number.isInteger(c.index) || c.index < 0 || c.index >= this.cfg.channelIds.length ||
            (c.token !== null && !validText(c.token, 4096)) ||
            (c.latest === c.oldest && (c.index !== 0 || c.token !== null))) throw new Error();
      } catch { throw new SourceError('cursor_gap', true); }
    }
    if (c.latest === c.oldest) {
      const clock = this.now();
      if (!Number.isSafeInteger(clock) || clock < 0) throw new SourceError('invalid_clock', true);
      const latest = BigInt(clock) * 1000n;
      if (latest <= timestamp(c.oldest)) return { items: [], nextCursor: JSON.stringify(c), more: false };
      c.latest = format(latest);
    }
    const channelId = this.cfg.channelIds[c.index]!;
    let raw: unknown;
    try {
      raw = await this.client.readHistory({ workspaceId: this.cfg.workspaceId, channelId, oldestExclusive: c.oldest,
        latestInclusive: c.latest, cursor: c.token, limit: this.limit }, signal);
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof SourceError && ['unauthorized', 'forbidden', 'cursor_gap'].includes(e.code)) throw new SourceError(e.code, true);
      if (e instanceof SourceError && e.code === 'rate_limited') {
        const ms = e.retryAfterMs;
        throw new SourceError('rate_limited', false, typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= 86400000 ? ms : undefined);
      }
      throw new SourceError('read_failed');
    }
    signal.throwIfAborted();
    const page = record(raw);
    if (page.workspaceId !== this.cfg.workspaceId || page.channelId !== channelId || page.publicChannel !== true) throw new SourceError('scope_violation', true);
    if (!Array.isArray(page.messages) || page.messages.length > this.limit ||
        (page.nextCursor !== null && !validText(page.nextCursor, 4096))) throw new SourceError('invalid_record', true);
    if (page.nextCursor !== null && page.nextCursor === c.token) throw new SourceError('cursor_gap', true);
    const items = [];
    for (const rawMessage of page.messages) {
      signal.throwIfAborted();
      const m = record(rawMessage);
      if (m.type !== 'message' || m.subtype !== undefined) continue;
      const ts = timestamp(m.ts);
      if (m.thread_ts !== undefined && timestamp(m.thread_ts) !== ts) continue;
      if (ts <= timestamp(c.oldest) || ts > timestamp(c.latest)) throw new SourceError('scope_violation', true);
      if (!id(m.user, /^[UW][A-Z0-9]{1,63}$/) || !validText(m.text, 40000, true)) throw new SourceError('invalid_record', true);
      if ((m.channel !== undefined && m.channel !== channelId) || (m.team !== undefined && m.team !== this.cfg.workspaceId)) throw new SourceError('scope_violation', true);
      const edited = m.edited === undefined ? null : timestamp(record(m.edited).ts);
      if (edited !== null && edited < ts) throw new SourceError('invalid_record', true);
      const eventId = `${this.cfg.workspaceId}:${channelId}:${m.ts}`;
      items.push(normalize({ eventId, revision: hash([edited?.toString() ?? null, m.text, m.user]),
        conversationKey: eventId, occurredAt: new Date(Number(ts / 1000n)).toISOString(),
        kind: 'slack.message', title: `Channel ${channelId}`, excerpt: m.text.slice(0, 8192), actor: m.user,
        direct: this.cfg.directUserId !== undefined && m.text.includes(`<@${this.cfg.directUserId}>`) }));
    }
    if (page.nextCursor !== null) c.token = page.nextCursor as string;
    else if (c.index + 1 < this.cfg.channelIds.length) { c.index++; c.token = null; }
    else { c.oldest = c.latest; c.index = 0; c.token = null; }
    return { items, nextCursor: JSON.stringify(c), more: c.latest !== c.oldest };
  }
}
