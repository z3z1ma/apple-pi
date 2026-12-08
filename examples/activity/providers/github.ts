import { createHash } from 'node:crypto';
import { normalize, SourceError, validText, type Page, type SourceAdapter } from '../adapter.ts';

export interface GitHubReadClient {
  readNotifications(request: Readonly<{ repository: string; since: string; before: string; page: number; limit: number }>, signal: AbortSignal): Promise<unknown>;
}
export interface GitHubConfig {
  organization: string;
  repositories: readonly string[]; // Full names, within organization.
  initialCutoff: string;
  pageSize?: number;
}
export const repositoryName = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(v) && !/\/(?:\.|\.\.)$/.test(v);
export function scopedRepositories(organization: string, repositories: readonly string[]): boolean {
  return typeof organization === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(organization) && Array.isArray(repositories) && repositories.length >= 1 && repositories.length <= 50 &&
    repositories.every(r => repositoryName(r) && r.split('/')[0]!.toLowerCase() === organization.toLowerCase()) && new Set(repositories.map(r=>r.toLowerCase())).size === repositories.length;
}
export const githubTime = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(Date.parse(v)).toISOString().replace('.000Z','Z') === v;
const time = (ms: number) => new Date(ms).toISOString().replace('.000Z','Z');
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const MAX_GITHUB_PAGES = 100;
export const githubRecord = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SourceError('invalid_record', true);
  return v as Record<string, unknown>;
};
export const ordinaryNotification = (type: unknown, reason: unknown): boolean => typeof type==='string' && typeof reason==='string' &&
  ['Issue','PullRequest','Discussion'].includes(type) && ['assign','author','comment','mention','review_requested','subscribed','team_mention'].includes(reason);
interface Cursor { scope: string; since: string; before: string; index: number; page: number }

export class GitHubAdapter implements SourceAdapter {
  readonly #scope: string;
  readonly #repositories: readonly string[];
  readonly #cutoff: string;
  readonly #limit: number;
  readonly #client: GitHubReadClient;
  readonly #now: () => number;
  constructor(client: GitHubReadClient, cfg: GitHubConfig, now = Date.now) {
    this.#client=client;this.#now=now;
    const cutoff = Date.parse(cfg.initialCutoff);
    const limit = cfg.pageSize ?? 50;
    if (!scopedRepositories(cfg.organization, cfg.repositories) || !Number.isFinite(cutoff) || cutoff < 1000 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new SourceError('invalid_config', true);
    this.#repositories = cfg.repositories.map(r=>r.toLowerCase());
    this.#cutoff = time(Math.floor(cutoff / 1000)*1000 - 1000);
    this.#limit = limit;
    this.#scope = hash([this.#repositories, cfg.initialCutoff, limit]);
  }
  async readPage(cursor: string | null, signal: AbortSignal): Promise<Page> {
    signal.throwIfAborted();
    let c: Cursor = {scope:this.#scope, since:this.#cutoff, before:this.#cutoff, index:0, page:1};
    if (cursor !== null) {
      try {
        if (cursor.length > 1024) throw new Error();
        const parsed = githubRecord(JSON.parse(cursor));
        if (parsed.scope !== this.#scope || !githubTime(parsed.since) || !githubTime(parsed.before) || parsed.since < this.#cutoff || parsed.before < parsed.since ||
          !Number.isInteger(parsed.index) || Number(parsed.index)<0 || Number(parsed.index)>=this.#repositories.length ||
          !Number.isInteger(parsed.page) || Number(parsed.page)<1 || Number(parsed.page)>MAX_GITHUB_PAGES ||
          (parsed.since===parsed.before && (parsed.index!==0 || parsed.page!==1))) throw new Error();
        c = {scope:this.#scope, since:parsed.since, before:parsed.before, index:Number(parsed.index), page:Number(parsed.page)};
      } catch { throw new SourceError('cursor_gap',true); }
    }
    if (c.since===c.before) {
      const clock = this.#now();
      if (!Number.isSafeInteger(clock) || clock<0 || clock>253402300799000) throw new SourceError('invalid_clock',true);
      const until=time(Math.floor(clock/1000)*1000);
      if (Date.parse(until)-Date.parse(c.since)<=1000) return {items:[],nextCursor:JSON.stringify(c),more:false};
      c.before=until;
    }
    const repository=this.#repositories[c.index]!;
    let raw: unknown;
    try { raw=await this.#client.readNotifications({repository,since:c.since,before:c.before,page:c.page,limit:this.#limit},signal); }
    catch(e) {
      signal.throwIfAborted();
      if(e instanceof SourceError && ['forbidden','unauthorized','cursor_gap','scope_violation','invalid_record'].includes(e.code)) throw new SourceError(e.code,true);
      if(e instanceof SourceError && e.code==='rate_limited') throw new SourceError('rate_limited',false,typeof e.retryAfterMs==='number' && Number.isFinite(e.retryAfterMs) && e.retryAfterMs>=0 && e.retryAfterMs<=86400000?e.retryAfterMs:undefined);
      throw new SourceError('read_failed');
    }
    signal.throwIfAborted();
    const result=githubRecord(raw);
    if(result.repository!==repository) throw new SourceError('scope_violation',true);
    if(!Array.isArray(result.notifications) || result.notifications.length>this.#limit || typeof result.more!=='boolean') throw new SourceError('invalid_record',true);
    if(result.more && c.page===MAX_GITHUB_PAGES) throw new SourceError('cursor_gap',true);
    const items=[];
    for(const rawNotification of result.notifications) {
      signal.throwIfAborted();
      const n=githubRecord(rawNotification);
      const repo=githubRecord(n.repository);
      if(typeof repo.full_name!=='string' || repo.full_name.toLowerCase()!==repository) throw new SourceError('scope_violation',true);
      const subject=githubRecord(n.subject);
      // Only ordinary collaboration notifications; no subject dereferencing.
      if(!ordinaryNotification(subject.type,n.reason)) continue;
      if(typeof n.id!=='string' || !/^\d{1,32}$/.test(n.id) || !githubTime(n.updated_at) || n.updated_at<=c.since || n.updated_at>=c.before || !validText(subject.title,1024)) throw new SourceError('invalid_record',true);
      const eventId=`${repository}:${n.id}`;
      items.push(normalize({eventId,revision:hash([n.updated_at,subject.type,subject.title,n.reason]),conversationKey:eventId,occurredAt:n.updated_at,kind:'github.notification',title:subject.title,excerpt:`${repository} · ${subject.type} · ${n.reason}`,direct:['assign','mention','review_requested'].includes(String(n.reason))}));
    }
    if(result.more) c.page++;
    else if(c.index+1<this.#repositories.length){c.index++;c.page=1;}
    else {c.since=time(Date.parse(c.before)-1000);c.before=c.since;c.index=0;c.page=1;}
    return {items,nextCursor:JSON.stringify(c),more:c.before!==c.since};
  }
}
