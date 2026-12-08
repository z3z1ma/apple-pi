// Shared one-shot acquisition mechanics. No config discovery, services, dispatch or default fetch.
import { createHash } from 'node:crypto';
import { SourceError, validText, type SourceAdapter, type SourceConfig } from './adapter.ts';
import type { Inbox } from './inbox.ts';

export interface PassiveShadowConfig {
  sourceKey: string;
  policyVersion: string;
  mode: 'list';
  initialCutoff: string;
  approvedUntil: string;
  timeoutMs: number;
}
export type PassiveShadowResult =
  | {status:'committed';inserted:number}
  | {status:'conflict'|'held'|'cancelled'}
  | {status:'failed';code:string};
type Provider = 'slack-shadow'|'confluence-shadow'|'github-shadow'|'github-attention';
const iso=(v:unknown):v is string=>typeof v==='string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v;
export function validatePassive(config:PassiveShadowConfig,start:number):boolean {
  return !!config && config.mode==='list' && iso(config.initialCutoff) && Date.parse(config.initialCutoff)<=start &&
    iso(config.approvedUntil) && Number.isSafeInteger(start) && Number.isSafeInteger(config.timeoutMs) &&
    config.timeoutMs>=10 && config.timeoutMs<=30000 && start+config.timeoutMs<Date.parse(config.approvedUntil) &&
    validText(config.sourceKey,512) && validText(config.policyVersion,128);
}

/** Internal helper for provider-specific runners. Only a complete bounded window can commit.
 * The provider adapter and injected transport are trusted; transport must honor abort.
 */
export async function acquirePassive(inbox:Inbox,provider:Provider,config:PassiveShadowConfig,scope:unknown,
    adapter:SourceAdapter,signal:AbortSignal,start:number,now:()=>number):Promise<PassiveShadowResult> {
  const {sourceKey,policyVersion,initialCutoff,approvedUntil,timeoutMs}=config;
  const registration:SourceConfig={sourceKey,policyVersion,initialCutoff,mode:'list',adapter:provider,
    scopeFingerprint:createHash('sha256').update(JSON.stringify(scope)).digest('hex')};
  if(signal.aborted) return {status:'cancelled'};
  const s=inbox.registerSource(registration);
  if(s.error_code && (!s.retry_at || Date.parse(s.retry_at)>start)) return {status:'held'};
  const prefix=provider.replace('-','_');
  const stop=new AbortController();
  const deadline=AbortSignal.any([signal,stop.signal]);
  let rejectAbort!:()=>void;
  const cancellation=new Promise<never>((_,reject)=>{rejectAbort=()=>reject(new SourceError(`${prefix}_timeout`));});
  deadline.addEventListener('abort',rejectAbort,{once:true});
  const timer=setTimeout(()=>stop.abort(),timeoutMs);
  try {
    const page=await Promise.race([adapter.readPage(s.cursor,deadline),cancellation]);
    deadline.throwIfAborted();
    const completed=now();
    if(!Number.isSafeInteger(completed) || completed<start || completed>=Date.parse(approvedUntil) || completed-start>=timeoutMs)
      throw new SourceError(`${prefix}_timeout`);
    if(page.more) throw new SourceError(`${prefix}_incomplete`,true);
    const result=inbox.commitPage(sourceKey,s.cursor_version,page);
    return result.advanced?{status:'committed',inserted:result.inserted}:{status:'conflict'};
  } catch(e) {
    if(signal.aborted) return {status:'cancelled'};
    const err=stop.signal.aborted?new SourceError(`${prefix}_timeout`):e instanceof SourceError?e:new SourceError(`${prefix}_failed`);
    // Allow only known adapter/inbox error codes, never a transport error message.
    const code=['unauthorized','forbidden','cursor_gap','rate_limited','read_failed','scope_violation','invalid_record',
      'invalid_clock','clock_invalid','initial_window_too_old','cursor_expired','unavailable','invalid_page','scope_mismatch','cursor_stalled',
      'revision_conflict',`${prefix}_timeout`,`${prefix}_incomplete`].includes(err.code)?err.code:`${prefix}_failed`;
    inbox.recordHealth(sourceKey,s.cursor_version,code,err.permanent?null:new Date(start+Math.max(60000,err.retryAfterMs??0)).toISOString());
    return {status:'failed',code};
  } finally {
    clearTimeout(timer);deadline.removeEventListener('abort',rejectAbort);
  }
}
