// Explicit one-shot acquisition. Importing this module does not read config, access
// credentials, install services, call Jira, ring doorbells, or dispatch tasks.
import { createHash } from 'node:crypto';
import { SourceError, validText } from './adapter.ts';
import type { Inbox } from './inbox.ts';
import { JiraCloudReadClient } from './providers/jira-read-client.ts';
import { JiraAdapter } from './providers/jira.ts';
import type { JiraScope } from './providers/jira.ts';

/** Trusted operator configuration, not an authorization mechanism for untrusted callers.
 * The operator must approve the exact origin, tenant, project scope, and metadata retention
 * in this inbox, using a least-privileged identity with verified IANA JQL timezone.
 */
export interface JiraShadowConfig extends JiraScope {
  approval: 'jira-metadata-shadow';
  approvedUntil: string;
  origin: string;
  jqlTimezone: string;
  sourceKey: string;
  policyVersion: string;
  mode: 'list';
  timeoutMs: number;
}
export type JiraShadowResult =
  | { status: 'committed'; inserted: number }
  | { status: 'conflict' | 'held' | 'cancelled' }
  | { status: 'failed'; code: string };
const iso = (v:unknown):v is string => typeof v==='string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v;

/** At most one complete bounded search page per invocation, no automatic retry.
 * Transport is required and must be trusted and honor abort; no global fetch fallback.
 * Credentials are caller-supplied separately, never included in persisted config.
 */
export async function runJiraShadow(inbox:Inbox, config:JiraShadowConfig, authorization:string,
    fetchImpl:typeof fetch, signal:AbortSignal, now:()=>number=Date.now):Promise<JiraShadowResult> {
  const start=now();
  if (!config || config.approval!=='jira-metadata-shadow' || config.mode!=='list' ||
      !iso(config.approvedUntil) || !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(config.timeoutMs) || config.timeoutMs<10 || config.timeoutMs>30000 ||
      start+config.timeoutMs>=Date.parse(config.approvedUntil) || !validText(config.sourceKey,512) ||
      !validText(config.policyVersion,128) || !Number.isInteger(config.pageSize) || config.pageSize<1 || config.pageSize>100) throw new Error('invalid_jira_shadow_config');
  const {origin, tenantId, initialCutoff, overlapMs, maxLookbackMs,pageSize,directAccountId,jqlTimezone,sourceKey,policyVersion,timeoutMs}=config;
  const client=new JiraCloudReadClient({origin,tenantId,projectIds:config.projectIds,authorization,jqlTimezone},fetchImpl);
  const scope={tenantId,projectIds:[...config.projectIds].sort(),initialCutoff,overlapMs,maxLookbackMs,pageSize,directAccountId};
  const adapter=new JiraAdapter(client,scope,()=>start);
  const scopeFingerprint=createHash('sha256').update(JSON.stringify([origin,jqlTimezone,scope])).digest('hex');
  if(signal.aborted) return {status:'cancelled'};
  const s=inbox.registerSource({sourceKey,adapter:'jira-shadow',scopeFingerprint,initialCutoff,mode:'list',policyVersion});
  if(s.error_code && (!s.retry_at || Date.parse(s.retry_at)>start)) return {status:'held'};
  const stop=new AbortController();
  const deadline=AbortSignal.any([signal,stop.signal]);
  let rejectAbort!:()=>void;
  const cancelled=new Promise<never>((_,reject)=>{rejectAbort=()=>reject(new SourceError('jira_shadow_timeout'));});
  deadline.addEventListener('abort',rejectAbort,{once:true});
  const timer=setTimeout(()=>stop.abort(),timeoutMs);
  try {
    const page=await Promise.race([adapter.readPage(s.cursor,deadline),cancelled]);
    deadline.throwIfAborted();
    const completed=now();
    if(!Number.isSafeInteger(completed)||completed<start||completed>=Date.parse(config.approvedUntil)||completed-start>=timeoutMs) throw new SourceError('jira_shadow_timeout');
    if(page.more) throw new SourceError('jira_shadow_incomplete',true);
    const result=inbox.commitPage(sourceKey,s.cursor_version,page);
    return result.advanced?{status:'committed',inserted:result.inserted}:{status:'conflict'};
  } catch(e) {
    if(signal.aborted) return {status:'cancelled'};
    const err=stop.signal.aborted?new SourceError('jira_shadow_timeout'):
      e instanceof SourceError?e:new SourceError('jira_shadow_failed');
    // Only fixed, internal typed error codes ever enter health state. No payload or errors from transport.
    const code=/^[a-z0-9_]{1,80}$/.test(err.code)?err.code:'jira_shadow_failed';
    inbox.recordHealth(sourceKey,s.cursor_version,code,err.permanent?null:new Date(start+Math.max(60000,err.retryAfterMs??0)).toISOString());
    return {status:'failed',code};
  } finally {
    clearTimeout(timer);deadline.removeEventListener('abort',rejectAbort);
  }
}
