// Explicit recurring passive runner. Import is inert; no installation or dispatch API.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Inbox } from './inbox.ts';
import { runJiraShadow, type JiraShadowConfig } from './jira-shadow.ts';

export interface JiraShadowServiceConfig extends JiraShadowConfig {
  inboxPath: string;
  intervalMs: number;
  authorizationEnv: string;
}
const fields=new Set(['approval','approvedUntil','origin','jqlTimezone','tenantId','projectIds','initialCutoff',
  'overlapMs','maxLookbackMs','pageSize','directAccountId','sourceKey','mode','policyVersion','timeoutMs',
  'inboxPath','intervalMs','authorizationEnv']);
const invalid=()=>new Error('invalid_jira_shadow_service_config');
function snapshot(raw: unknown): Readonly<JiraShadowServiceConfig> {
  if(!raw || typeof raw!=='object' || Array.isArray(raw) || Object.keys(raw).some(k=>!fields.has(k))) throw invalid();
  const c=raw as JiraShadowServiceConfig;
  if(c.mode!=='list'||c.approval!=='jira-metadata-shadow'||typeof c.approvedUntil!=='string'||
     !Number.isFinite(Date.parse(c.approvedUntil))||new Date(c.approvedUntil).toISOString()!==c.approvedUntil||
     !Number.isSafeInteger(c.timeoutMs)||c.timeoutMs<10||c.timeoutMs>30000||
     !Number.isSafeInteger(c.intervalMs)||c.intervalMs<60000||c.intervalMs>300000||
     typeof c.inboxPath!=='string'||!isAbsolute(c.inboxPath)||c.inboxPath.includes('\0')||
     typeof c.authorizationEnv!=='string'||!/^JIRA_[A-Z0-9_]{1,64}$/.test(c.authorizationEnv)||
     !Array.isArray(c.projectIds)) throw invalid();
  // The one-shot validates the remaining provider/scope fields before each acquisition.
  return Object.freeze({...c,projectIds:Object.freeze([...c.projectIds])});
}
/** Exact approved bytes pinned in the manually installed wrapper, including destination,
 * expiry and credential variable name. This detects edits, not malicious local writers. */
export function parseApprovedJiraShadowServiceConfig(bytes:Buffer, sha256:string):Readonly<JiraShadowServiceConfig> {
  if(bytes.length>16384||!/^[a-f0-9]{64}$/.test(sha256)||createHash('sha256').update(bytes).digest('hex')!==sha256) throw invalid();
  try {return snapshot(JSON.parse(bytes.toString('utf8')));} catch {throw invalid();}
}
interface Clock {
  now:()=>number;
  sleep:(ms:number,signal:AbortSignal)=>Promise<void>;
}
const realClock:Clock={now:Date.now,sleep:(ms,signal)=>delay(ms,undefined,{signal})};
/** Serial bounded acquisitions with no doorbells. Caller owns inbox and transport.
 * Sleep honors cancellation; tests can inject a deterministic clock. */
export async function runJiraShadowService(inbox:Inbox, raw:JiraShadowServiceConfig, authorization:string,
    fetchImpl:typeof fetch, signal:AbortSignal, clock:Clock=realClock):Promise<void> {
  const config=snapshot(raw);
  const lastStart=Date.parse(config.approvedUntil)-config.timeoutMs;
  const active=()=>!signal.aborted&&Number.isSafeInteger(clock.now())&&clock.now()<lastStart;
  while(active()) {
    const result=await runJiraShadow(inbox,config,authorization,fetchImpl,signal,clock.now);
    if(!active()||result.status==='cancelled'||result.status==='conflict') return;
    const source=inbox.getSource(config.sourceKey);
    if(!source || (source.error_code && source.retry_at===null)) return;
    // A timeout may leave an uncooperative transport in flight. Stop instead of overlapping.
    if(result.status==='failed' && result.code==='jira_shadow_timeout') return;
    const wait=Math.max(config.intervalMs,
      Math.min(300000,config.intervalMs*2**Math.min(10,source.consecutive_errors)),
      source.retry_at===null?0:Date.parse(source.retry_at)-clock.now());
    const remaining=lastStart-clock.now();
    if(wait>=remaining) return; // no remaining approved acquisition slot
    try {await clock.sleep(wait,signal);} catch(e) {if(signal.aborted) return;throw e;}
  }
}

async function main() {
  const [path,sha256,...extra]=process.argv.slice(2);
  if(!path||!isAbsolute(path)||!sha256||extra.length) throw invalid();
  const config=parseApprovedJiraShadowServiceConfig(readFileSync(path),sha256);
  if(Date.now()+config.timeoutMs>=Date.parse(config.approvedUntil)) return;
  const authorization=process.env[config.authorizationEnv];
  if(!authorization||!/^(?:Basic|Bearer) [A-Za-z0-9+/=_\-.~]{1,8192}$/.test(authorization)) throw invalid();
  // No descendants and no credential discovery. Avoid leaving the value in our env.
  delete process.env[config.authorizationEnv];
  process.umask(0o077);
  const stop=new AbortController();
  const abort=()=>stop.abort();
  process.on('SIGINT',abort);process.on('SIGTERM',abort);
  try {
    const inbox=new Inbox(config.inboxPath);
    try {await runJiraShadowService(inbox,config,authorization,globalThis.fetch,stop.signal);}
    finally {inbox.close();}
  } finally {process.off('SIGINT',abort);process.off('SIGTERM',abort);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  // Don't surface raw setup/network/DB errors, nor ring a stdout doorbell.
  main().catch(()=>{process.exitCode=1;});
}
