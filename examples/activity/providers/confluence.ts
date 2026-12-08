// Offline metadata adapter. No transport, credentials, page-body reads, or mutations.
// The injected client is a semantic read seam, not an HTTP/CQL implementation.
import { createHash } from 'node:crypto';
import { normalize, SourceError, validText } from '../adapter.ts';
import type { Observation, Page, SourceAdapter } from '../adapter.ts';

export interface ConfluenceScope {
  tenantId: string;
  origin: string;
  spaceIds: readonly string[];
  initialCutoff: string;
  overlapMs: number;
  pageSize: number;
}
export interface ConfluenceMetadataQuery {
  readonly tenantId: string;
  readonly spaceIds: readonly string[];
  readonly fromInclusive: string;
  readonly throughInclusive: string;
  readonly type: 'page';
  readonly limit: number;
  readonly continuation: string | null;
}
// Client must return a complete bounded page or an explicit failure. The seam
// does not expose raw response bodies, response URLs, or arbitrary queries.
export interface ConfluenceReadClient {
  readPageMetadata(query: ConfluenceMetadataQuery, signal: AbortSignal): Promise<unknown>;
}
export interface ConfluenceMetadataResult {
  status: 'ok';
  tenantId: string;
  pages: readonly {
    id: string; spaceId: string; type: 'page'; title: string;
    lastModified: string; version?: number;
  }[];
  continuation: string | null;
}
export interface ConfluenceMetadataFailure {
  status: 'rate_limited' | 'forbidden' | 'unauthorized' | 'cursor_expired' | 'unavailable';
  retryAfterMs?: number;
}

const DAY = 86400000;
const MAX_WINDOW = 30 * DAY;
const MAX_PAGES = 1000;
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const token = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_+=./-]{1,1024}$/.test(v) && !v.startsWith('/') && !v.includes('..');
const timestamp = (v: unknown): number => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v)) return NaN;
  const n = Date.parse(v);
  const canonical = v.replace(/(\.\d{1,3})?Z$/, (_, fraction: string | undefined) => (fraction ?? '.').padEnd(4,'0')+'Z');
  return Number.isFinite(n) && new Date(n).toISOString() === canonical ? n : NaN;
};
const iso = (n: number) => new Date(n).toISOString();
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SourceError('invalid_page', true);
  return v as Record<string, unknown>;
};
const badCursor = () => new SourceError('cursor_gap', true);
interface Cursor { binding: string; through: number; from: number; continuation: string | null; pages: number }

/** Metadata only: one current page revision per hit, never deletion/history inference.
 * A fixed [from,through] window survives crashes and continuation pages. Completed
 * windows start again with overlap (inbox dedupes by eventId/revision). Expired or
 * stalled cursors hold for operator review rather than skipping unseen pages.
 * Coverage depends on provider indexing lag and snapshot/pagination behavior;
 * neither actual API semantics nor live permission enforcement is tested here.
 */
export class ConfluenceMetadata implements SourceAdapter {
  private readonly scope: ConfluenceScope;
  private readonly binding: string;
  private readonly cutoff: number;
  private readonly client: ConfluenceReadClient;
  private readonly clock: () => number;
  constructor(scope: ConfluenceScope, client: ConfluenceReadClient, clock: () => number = Date.now) {
    let origin: URL;
    try { origin = new URL(scope.origin); } catch { throw new SourceError('invalid_config', true); }
    if (!id(scope.tenantId) || origin.protocol !== 'https:' || origin.origin !== scope.origin ||
        !Array.isArray(scope.spaceIds) || scope.spaceIds.length < 1 || scope.spaceIds.length > 32 ||
        !scope.spaceIds.every(id) || new Set(scope.spaceIds).size !== scope.spaceIds.length ||
        !Number.isInteger(scope.pageSize) || scope.pageSize < 1 || scope.pageSize > 100 ||
        !Number.isInteger(scope.overlapMs) || scope.overlapMs < 0 || scope.overlapMs > DAY) throw new SourceError('invalid_config', true);
    const cutoff = timestamp(scope.initialCutoff), now = clock();
    if (!Number.isSafeInteger(now) || !Number.isFinite(cutoff) || cutoff > now) throw new SourceError('invalid_config', true);
    this.scope = Object.freeze({tenantId:scope.tenantId, origin:scope.origin, spaceIds:Object.freeze([...scope.spaceIds].sort()),
      initialCutoff:iso(cutoff), overlapMs:scope.overlapMs, pageSize:scope.pageSize});
    this.binding = createHash('sha256').update(JSON.stringify(this.scope)).digest('hex');
    this.cutoff = cutoff;
    this.client = client;
    this.clock = clock;
  }
  async readPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    signal.throwIfAborted();
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < this.cutoff) throw new SourceError('clock_invalid', true);
    let c: Cursor;
    if (cursor === null) {
      if (now-this.cutoff > MAX_WINDOW) throw new SourceError('initial_window_too_old',true);
      c = {binding:this.binding, from:this.cutoff, through:Math.min(now,this.cutoff+MAX_WINDOW), continuation:null, pages:0};
    } else {
      try {
        if (!validText(cursor,4096)) throw badCursor();
        c = JSON.parse(cursor);
        if (!c || c.binding !== this.binding || !Number.isSafeInteger(c.from) || !Number.isSafeInteger(c.through) ||
            c.from < this.cutoff || c.through < c.from || c.through > now || c.through-c.from > MAX_WINDOW ||
            !Number.isInteger(c.pages) || c.pages < 0 || c.pages >= MAX_PAGES ||
            (c.continuation === null ? c.pages !== 0 : !token(c.continuation) || c.pages === 0)) throw badCursor();
      } catch { throw badCursor(); }
      if (c.continuation === null) {
        const from = Math.max(this.cutoff, c.through-this.scope.overlapMs);
        c = {binding:this.binding, from, through:Math.min(now,from+MAX_WINDOW), continuation:null, pages:0};
      }
    }
    const query: ConfluenceMetadataQuery = Object.freeze({tenantId:this.scope.tenantId, spaceIds:this.scope.spaceIds,
      fromInclusive:iso(c.from), throughInclusive:iso(c.through), type:'page', limit:this.scope.pageSize, continuation:c.continuation});
    let raw: unknown;
    try { raw = await this.client.readPageMetadata(query,signal); }
    catch { signal.throwIfAborted(); throw new SourceError('read_failed'); }
    signal.throwIfAborted();
    const result = record(raw);
    switch (result.status) {
      case 'rate_limited': {
        const ms = result.retryAfterMs;
        throw new SourceError('rate_limited', false, typeof ms === 'number' && Number.isSafeInteger(ms) && ms >= 0 && ms <= DAY ? ms : undefined);
      }
      case 'unauthorized': case 'forbidden': case 'cursor_expired': throw new SourceError(result.status,true);
      case 'unavailable': throw new SourceError('unavailable');
      case 'ok': break;
      default: throw new SourceError('invalid_page',true);
    }
    if (result.tenantId !== this.scope.tenantId) throw new SourceError('scope_mismatch',true);
    if (!Array.isArray(result.pages) || result.pages.length > query.limit ||
        (result.continuation !== null && !token(result.continuation))) throw new SourceError('invalid_page',true);
    if (result.continuation !== null && (result.continuation === c.continuation || !result.pages.length || c.pages+1 >= MAX_PAGES)) throw new SourceError('cursor_stalled',true);
    const items: Observation[] = [];
    for (const rawPage of result.pages) {
      const page = record(rawPage);
      if (typeof page.spaceId !== 'string' || !this.scope.spaceIds.includes(page.spaceId) || page.type !== 'page') throw new SourceError('scope_mismatch',true);
      const modified = timestamp(page.lastModified);
      if (!id(page.id) || !validText(page.title,1024,true) || !Number.isFinite(modified) || modified < c.from || modified > c.through ||
          (page.version !== undefined && (typeof page.version !== 'number' || !Number.isSafeInteger(page.version) || page.version < 1))) throw new SourceError('invalid_record',true);
      const key = `confluence:${this.scope.tenantId}:${page.id}`;
      items.push(normalize({eventId:key, conversationKey:key, revision:page.version === undefined ? `modified:${iso(modified)}` : `version:${page.version}`,
        occurredAt:iso(modified), kind:'confluence.page', title:page.title, excerpt:'', direct:false,
        // Build provenance from the approved origin and validated ID, never payload links.
        url:`${this.scope.origin}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(page.id)}`}));
    }
    const next = {...c, continuation:result.continuation, pages:result.continuation === null ? 0 : c.pages+1};
    return {items,nextCursor:JSON.stringify(next),more:result.continuation !== null || (c.through-c.from === MAX_WINDOW && c.through < now)};
  }
}
