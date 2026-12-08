import { validText } from '../adapter.ts';
import { JiraReadError } from './jira.ts';
import type { JiraIssueMetadata, JiraReadClient, JiraReadRequest, JiraReadResult } from './jira.ts';

/** Experimental Jira Cloud enhanced search transport. See jira-read-client.md. */
export interface JiraReadClientConfig {
  origin: string;
  tenantId: string;
  projectIds: readonly string[];
  authorization: string;
  /** Operator-verified IANA timezone used by the authenticated account for JQL. */
  jqlTimezone: string;
}
const MAX_BYTES = 1024 * 1024;
const MAX_RESULTS = 100;
const MAX_WINDOW_MS = 31 * 86400000;
const numericId = (v: unknown): v is string => typeof v === 'string' && /^[1-9][0-9]{0,19}$/.test(v);
const tenantId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const utcDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new JiraReadError('unavailable');
  return v as Record<string, unknown>;
};
const deny = (): never => { throw new JiraReadError('denied'); };
function timezoneFormatter(zone: unknown): Intl.DateTimeFormat {
  // Intl also accepts fixed offset strings; require a named IANA zone instead.
  if(typeof zone!=='string' || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone) || zone.length>128) throw new Error('invalid_jira_read_config');
  try {
    return new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longOffset'});
  } catch { throw new Error('invalid_jira_read_config'); }
}
function offsetMinutes(formatter: Intl.DateTimeFormat, ms: number): number {
  const offset=formatter.formatToParts(ms).find(p=>p.type==='timeZoneName')?.value;
  if(offset==='GMT') return 0;
  const match=/^GMT([+-])(\d\d):(\d\d)$/.exec(offset??'');
  // Historical sub-minute offsets cannot be represented by UTC minute rounding.
  if(!match) return deny();
  return (match[1]==='-'?-1:1)*(Number(match[2])*60+Number(match[3]));
}
function localBounds(formatter: Intl.DateTimeFormat, from: number, until: number): [string,string] {
  const offset=offsetMinutes(formatter,from);
  // Require a constant offset across the query plus a conservative 48h guard
  // on either side. This avoids ambiguous repeated wall times at either bound,
  // skips nonexistent local times, and refuses historical date-line transitions.
  // Hourly samples suffice for IANA tzdb's separated offset transitions.
  const guard=48*3600000;
  for(let t=from-guard;t<=until+guard;t+=3600000) if(offsetMinutes(formatter,t)!==offset) deny();
  if(offsetMinutes(formatter,until+guard)!==offset || offsetMinutes(formatter,until)!==offset) deny();
  const minute=(ms:number)=>{
    const local=new Date(ms+offset*60000);
    if(local.getUTCFullYear()<1 || local.getUTCFullYear()>9999) deny();
    return local.toISOString().slice(0,16).replace('T',' ');
  };
  return [minute(from),minute(until)];
}
function parseUpdated(v: unknown): string {
  // Jira emits an ISO timestamp with a numeric offset (often without colon).
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(?:Z|[+-]\d\d:?\d\d)$/.test(v) || !Number.isFinite(Date.parse(v))) throw new JiraReadError('unavailable');
  return new Date(v).toISOString();
}
async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new JiraReadError('unavailable');
  try {
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length)>MAX_BYTES)) throw new JiraReadError('unavailable');
    const decoder = new TextDecoder('utf-8', {fatal:true});
    let text='', bytes=0;
    for (;;) {
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>MAX_BYTES) throw new JiraReadError('unavailable');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally {
    // Do not await potentially unbounded transport cleanup.
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export class JiraCloudReadClient implements JiraReadClient {
  readonly #endpoint: string;
  readonly #tenant: string;
  readonly #projects: ReadonlySet<string>;
  readonly #authorization: string;
  readonly #fetch: typeof fetch;
  readonly #timezone: Intl.DateTimeFormat;
  constructor(config: JiraReadClientConfig, fetchImpl: typeof fetch) {
    let origin: URL;
    try { origin = new URL(config.origin); } catch { throw new Error('invalid_jira_read_config'); }
    if (origin.protocol !== 'https:' || config.origin !== origin.origin || !tenantId(config.tenantId) ||
      !Array.isArray(config.projectIds) || !config.projectIds.length || config.projectIds.length>100 ||
      !config.projectIds.every(numericId) || new Set(config.projectIds).size!==config.projectIds.length ||
      typeof config.authorization!=='string' || !/^(?:Basic|Bearer) [A-Za-z0-9+/=_\-.~]{1,8192}$/.test(config.authorization) ||
      typeof fetchImpl!=='function') throw new Error('invalid_jira_read_config');
    this.#timezone=timezoneFormatter(config.jqlTimezone);
    this.#endpoint=origin.origin+'/rest/api/3/search/jql';this.#tenant=config.tenantId;
    this.#projects=new Set(config.projectIds);this.#authorization=config.authorization;this.#fetch=fetchImpl;
  }
  async readIssues(request: JiraReadRequest, signal: AbortSignal): Promise<JiraReadResult> {
    try {
      signal.throwIfAborted();
      const {projectIds,fromInclusive,untilExclusive,after,limit}=request;
      if(request.tenantId!==this.#tenant || !Array.isArray(projectIds) || !projectIds.length || projectIds.length>this.#projects.size ||
        !projectIds.every(p=>this.#projects.has(p)) || new Set(projectIds).size!==projectIds.length ||
        !utcDate(fromInclusive) || !utcDate(untilExclusive) || fromInclusive>untilExclusive ||
        Date.parse(untilExclusive)-Date.parse(fromInclusive)>MAX_WINDOW_MS || after!==null ||
        !Number.isSafeInteger(limit) || limit<1 || limit>1000) deny();
      if(fromInclusive===untilExclusive) return {issues:[],more:false};
      const from=Math.floor(Date.parse(fromInclusive)/60000)*60000;
      const until=Math.ceil(Date.parse(untilExclusive)/60000)*60000;
      if(new Date(from).getUTCFullYear()<1 || new Date(until).getUTCFullYear()>9999) deny();
      const [localFrom,localUntil]=localBounds(this.#timezone,from,until);
      const jql=`project in (${[...projectIds].sort().join(',')}) AND updated >= "${localFrom}" AND updated < "${localUntil}" ORDER BY updated ASC`;
      const response=await this.#fetch(this.#endpoint,{
        method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal,
        headers:{Authorization:this.#authorization,Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify({jql,maxResults:MAX_RESULTS,fields:['project','updated','summary','status','assignee']})
      });
      if(signal.aborted || response.redirected || (response.url && response.url!==this.#endpoint) || response.status!==200) {
        void response.body?.cancel().catch(()=>{});
        signal.throwIfAborted();
        if(response.redirected || (response.url && response.url!==this.#endpoint)) deny();
        if(response.status===429) {
          const retry=response.headers.get('retry-after');
          throw new JiraReadError('rate_limited',retry!==null && /^\d{1,5}$/.test(retry) && Number(retry)<=86400?Number(retry)*1000:undefined);
        }
        if([400,401,403,404,405].includes(response.status) || (response.status>=300 && response.status<400)) deny();
        throw new JiraReadError('unavailable');
      }
      const raw=object(await boundedJson(response,signal));
      signal.throwIfAborted();
      // Search tokens do not implement the adapter's lexical timestamp/id keyset.
      // Only a demonstrably final single response can be translated safely.
      if(raw.isLast!==true || raw.nextPageToken!==undefined) deny();
      if(!Array.isArray(raw.issues) || raw.issues.length>MAX_RESULTS) throw new JiraReadError('unavailable');
      const issues:JiraIssueMetadata[]=[];const seen=new Set<string>();
      for(const value of raw.issues) {
        const row=object(value), fields=object(row.fields), project=object(fields.project), status=object(fields.status);
        if(!numericId(row.id) || seen.has(row.id) || !validText(row.key,128) || !/^[A-Za-z0-9_-]+$/.test(row.key) ||
          !numericId(project.id) || !projectIds.includes(project.id) || !validText(fields.summary,4096,true) || !validText(status.name,128)) throw new JiraReadError('unavailable');
        seen.add(row.id);
        const updatedAt=parseUpdated(fields.updated);
        if(Date.parse(updatedAt)<from || Date.parse(updatedAt)>=until) throw new JiraReadError('unavailable');
        const assigneeId=fields.assignee===null?null:object(fields.assignee).accountId;
        if(assigneeId!==null && !validText(assigneeId,256)) throw new JiraReadError('unavailable');
        if(updatedAt>=fromInclusive && updatedAt<untilExclusive) issues.push({id:row.id,key:row.key,projectId:project.id,updatedAt,summary:fields.summary,status:status.name,assigneeId});
      }
      if(issues.length>limit) deny();
      issues.sort((a,b)=>a.updatedAt<b.updatedAt?-1:a.updatedAt>b.updatedAt?1:a.id<b.id?-1:a.id>b.id?1:0);
      return {issues,more:false};
    } catch(e) {
      // Never propagate transport errors (which may contain authorization or URLs).
      if(signal.aborted) throw new JiraReadError('unavailable');
      if(e instanceof JiraReadError) throw new JiraReadError(e.reason,e.retryAfterMs);
      throw new JiraReadError('unavailable');
    }
  }
}
