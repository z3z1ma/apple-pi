import { setTimeout as delay } from 'node:timers/promises';
import { SourceError } from './adapter.ts';
import type { SourceAdapter, SourceConfig } from './adapter.ts';
import type { Inbox } from './inbox.ts';

export interface PollConfig extends SourceConfig {
  intervalMs?:number; reminderMs?:number; maxPages?:number; timeoutMs?:number;
}
export interface PollHooks {
  ring?: (line:string)=>void;
  afterCommit?: ()=>void; // synthetic fault test seam only
}
function runnable(inbox:Inbox,key:string) {
  const intents = inbox.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='triage_intents'").get();
  return inbox.db.prepare(`SELECT 1 FROM items i WHERE eligible=1 AND source_key=? AND NOT EXISTS(SELECT 1 FROM decisions d WHERE d.source_key=i.source_key AND d.event_id=i.event_id AND d.revision=i.revision) ${intents ? 'AND NOT EXISTS(SELECT 1 FROM triage_intents t WHERE t.source_key=i.source_key AND t.event_id=i.event_id AND t.revision=i.revision)' : ''} LIMIT 1`).get(key)!==undefined;
}
export async function poll(inbox:Inbox,adapter:SourceAdapter,config:PollConfig,signal:AbortSignal,hooks:PollHooks={}) {
  const interval=config.intervalMs??60000, reminder=config.reminderMs??900000, maxPages=config.maxPages??10, timeout=config.timeoutMs??10000;
  if (![interval,reminder,timeout].every(n=>Number.isSafeInteger(n)&&n>=10&&n<=86400000) || !Number.isInteger(maxPages)||maxPages<1||maxPages>100) throw new Error('invalid_config');
  inbox.registerSource(config);
  if(config.mode==='off') return;
  const ring=hooks.ring??console.log;
  let lastRing=0;
  const remind=()=>{if(Date.now()-lastRing>=reminder && runnable(inbox,config.sourceKey)){ring('activity: pending synthetic');lastRing=Date.now();}};
  remind();
  while(!signal.aborted) {
    let wait=interval, fresh=0;
    for(let n=0;n<maxPages&&!signal.aborted;n++) {
      const s=inbox.getSource(config.sourceKey)!;
      if(s.error_code && s.retry_at===null) return; // permanent until explicit operator repair
      if(s.retry_at && Date.parse(s.retry_at)>Date.now()) {wait=Math.max(interval,Date.parse(s.retry_at)-Date.now());break;}
      let page, result;
      try {
        const deadline=AbortSignal.any([signal,AbortSignal.timeout(timeout)]);
        page=await adapter.readPage(s.cursor,deadline);
        deadline.throwIfAborted();
        result=inbox.commitPage(config.sourceKey,s.cursor_version,page);
      } catch(e) {
        if(signal.aborted) return;
        const err=e instanceof SourceError?e:new SourceError('read_or_commit_failed');
        const code=/^[a-z0-9_]{1,80}$/.test(err.code)?err.code:'source_error';
        wait=Math.max(interval,Math.min(300000,interval*2**Math.min(10,s.consecutive_errors+1)),err.retryAfterMs??0);
        inbox.recordHealth(config.sourceKey,s.cursor_version,code,err.permanent?null:new Date(Date.now()+wait).toISOString());
        if(s.error_code!==code) {ring('activity: synthetic source health changed');lastRing=Date.now();}
        break;
      }
      if(result.advanced) {fresh+=result.eligible;hooks.afterCommit?.();}
      if(!page.more) break;
    }
    if(fresh){ring(`activity: ${fresh} new synthetic`);lastRing=Date.now();}
    remind();
    const s=inbox.getSource(config.sourceKey)!;
    if(s.error_code && s.retry_at===null) return;
    try { await delay(Math.min(wait,reminder),undefined,{signal}); } catch(e) {if(signal.aborted) return;throw e;}
  }
}
