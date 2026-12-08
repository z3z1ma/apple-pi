import { createHash } from 'node:crypto';
import { normalize, SourceError, validText } from '../adapter.ts';
import type { Page, SourceAdapter } from '../adapter.ts';

// Offline contract only. The injected client must already be approved for the exact
// tenant/projects and perform a bounded metadata-only read. No transport is supplied.
export interface JiraScope {
  tenantId: string;
  projectIds: readonly string[];
  initialCutoff: string;
  overlapMs: number;
  maxLookbackMs: number;
  pageSize: number;
  directAccountId?: string;
}
export interface JiraPosition { updatedAt: string; issueId: string }
export interface JiraReadRequest {
  tenantId: string;
  projectIds: readonly string[];
  fromInclusive: string;
  untilExclusive: string;
  after: JiraPosition | null;
  limit: number;
}
export interface JiraReadClient {
  // All matching issues, including closed issues, ordered by (updatedAt, issueId),
  // ascending with lexical ID ordering; after is exclusive. Dates in UTC ISO format.
  readIssues(request: JiraReadRequest, signal: AbortSignal): Promise<unknown>;
}
export interface JiraIssueMetadata {
  id: string; key: string; projectId: string; updatedAt: string;
  summary: string; status: string; assigneeId?: string | null;
}
export interface JiraReadResult { issues: JiraIssueMetadata[]; more: boolean }
// Semantic errors only; transport details, URLs, raw exceptions and headers never escape.
export class JiraReadError extends Error {
  readonly reason: 'rate_limited'|'denied'|'unavailable';
  readonly retryAfterMs?: number;
  constructor(reason: JiraReadError['reason'], retryAfterMs?:number) { super('jira_read_failed'); this.reason=reason; this.retryAfterMs=retryAfterMs; }
}
interface Cursor { v:1; scope:string; from:string; until:string; after:JiraPosition|null }
const digest = (x:unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const id = (x:unknown):x is string => typeof x==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(x);
const date = (x:unknown):x is string => typeof x==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString()===x;
const iso = (n:number) => new Date(n).toISOString();
const integer = (x:number,min:number,max:number) => Number.isSafeInteger(x) && x>=min && x<=max;
const compare = (a:JiraPosition,b:JiraPosition) => a.updatedAt<b.updatedAt?-1:a.updatedAt>b.updatedAt?1:a.issueId<b.issueId?-1:a.issueId>b.issueId?1:0;
const invalidCursor = () => new SourceError('jira_cursor_invalid',true);

export class JiraAdapter implements SourceAdapter {
  readonly #scope: Readonly<JiraScope>;
  readonly #fingerprint: string;
  readonly #client:JiraReadClient;
  readonly #clock:()=>number;
  constructor(client:JiraReadClient, scope:JiraScope, clock:()=>number=Date.now) {
    this.#client=client; this.#clock=clock;
    if (!id(scope.tenantId) || !Array.isArray(scope.projectIds) || scope.projectIds.length<1 || scope.projectIds.length>100 ||
        !scope.projectIds.every(id) || new Set(scope.projectIds).size!==scope.projectIds.length || !date(scope.initialCutoff) ||
        !integer(scope.maxLookbackMs,1,31*86400000) || !integer(scope.overlapMs,1,scope.maxLookbackMs) ||
        !integer(scope.pageSize,1,1000) || (scope.directAccountId!==undefined && !validText(scope.directAccountId,256))) throw new Error('invalid_jira_scope');
    this.#scope=Object.freeze({...scope,projectIds:Object.freeze([...scope.projectIds].sort())});
    this.#fingerprint=digest([scope.tenantId,this.#scope.projectIds,scope.initialCutoff,scope.maxLookbackMs,scope.overlapMs,scope.pageSize,scope.directAccountId??null]);
  }
  async readPage(cursor:string|null, signal:AbortSignal):Promise<Page> {
    signal.throwIfAborted();
    const s=this.#scope, now=this.#clock();
    if (!integer(now,0,253402300799999)) throw new SourceError('jira_clock_invalid',true);
    const upper=iso(now), first=s.initialCutoff;
    let from=first, until=upper, after:JiraPosition|null=null;
    if (cursor!==null) {
      if(!validText(cursor,4096)) throw invalidCursor();
      let c:Cursor;
      try {c=JSON.parse(cursor);} catch {throw invalidCursor();}
      if (!c || c.v!==1 || c.scope!==this.#fingerprint || !date(c.from) || !date(c.until) || c.from<first || c.from>c.until || c.until>upper ||
          (c.after!==null && (!c.after || !date(c.after.updatedAt) || !id(c.after.issueId) || c.after.updatedAt<c.from || c.after.updatedAt>=c.until))) throw invalidCursor();
      if(c.after!==null) {from=c.from;until=c.until;after={updatedAt:c.after.updatedAt,issueId:c.after.issueId};}
      else {from=iso(Math.max(Date.parse(first),Date.parse(c.until)-s.overlapMs));}
    }
    // Never silently discard a gap on an expired initial cutoff or stale cursor.
    if(from>until || now-Date.parse(from)>s.maxLookbackMs) throw new SourceError('jira_lookback_exceeded',true);
    let raw:unknown;
    try { raw=await this.#client.readIssues({tenantId:s.tenantId,projectIds:[...s.projectIds],fromInclusive:from,untilExclusive:until,after:after?{...after}:null,limit:s.pageSize},signal); }
    catch(e) {
      signal.throwIfAborted();
      if(e instanceof JiraReadError && e.reason==='denied') throw new SourceError('jira_denied',true);
      if(e instanceof JiraReadError && e.reason==='rate_limited') throw new SourceError('jira_rate_limited',false,integer(e.retryAfterMs??0,0,86400000)?e.retryAfterMs:undefined);
      throw new SourceError('jira_read_failed');
    }
    signal.throwIfAborted();
    const r=raw as JiraReadResult;
    if (!r || !Array.isArray(r.issues) || r.issues.length>s.pageSize || typeof r.more!=='boolean' || (r.more && r.issues.length===0)) throw new SourceError('jira_invalid_page',true);
    let last=after;
    const items=r.issues.map(issue=>{
      if (!issue || !id(issue.id) || !id(issue.key) || !id(issue.projectId) || !s.projectIds.includes(issue.projectId) ||
          !date(issue.updatedAt) || issue.updatedAt<from || issue.updatedAt>=until || !validText(issue.summary,4096,true) || !validText(issue.status,128) ||
          (issue.assigneeId!=null && !validText(issue.assigneeId,256))) throw new SourceError('jira_invalid_record',true);
      const position={updatedAt:issue.updatedAt,issueId:issue.id};
      if(last && compare(last,position)>=0) throw new SourceError('jira_order_invalid',true);
      last=position;
      const stableId=`${s.tenantId}:${issue.id}`;
      const title=`${issue.key}: ${issue.summary.slice(0,256)}`;
      const excerpt=`Status: ${issue.status}`;
      const direct=s.directAccountId!==undefined && issue.assigneeId===s.directAccountId;
      // A metadata snapshot, not a per-change audit record. Hash only retained fields;
      // if different retained metadata shares an update timestamp it gets a distinct revision.
      const revision=`${issue.updatedAt}:${digest([title,excerpt,direct])}`;
      return normalize({eventId:stableId,conversationKey:stableId,revision,occurredAt:issue.updatedAt,kind:'jira.issue.updated',title,excerpt,direct});
    });
    // Continuations retain the fixed upper bound. Once drained, replay bounded overlap
    // to tolerate ties/short search lag. No claim of complete history or arbitrary lag recovery.
    return {items,more:r.more,nextCursor:JSON.stringify({v:1,scope:this.#fingerprint,from,until,after:r.more?last:null})};
  }
}
