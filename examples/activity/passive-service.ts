// Recurring read-only collaboration metadata shadows. Import is inert; no installation or dispatch API.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Inbox } from './inbox.ts';
import { runConfluenceShadow, type ConfluenceShadowConfig } from './confluence-shadow.ts';
import { runGitHubShadow, type GitHubShadowConfig } from './github-shadow.ts';
import { runGitHubAttention, type GitHubAttentionShadowConfig } from './github-attention.ts';
import { validGitHubAttentionConfig } from './providers/github-attention.ts';
import { validatePassive } from './passive-shadow.ts';

interface ServiceSettings {
  inboxPath: string;
  intervalMs: number;
  authorizationEnv: string;
}
export type PassiveServiceConfig = (ConfluenceShadowConfig | GitHubShadowConfig | GitHubAttentionShadowConfig) & ServiceSettings;
const common=['approval','sourceKey','policyVersion','mode','initialCutoff','approvedUntil','timeoutMs','pageSize',
  'inboxPath','intervalMs','authorizationEnv'];
const confFields=new Set([...common,'tenantId','origin','spaceIds','overlapMs']);
const githubFields=new Set([...common,'organization','repositories']);
const attentionFields=new Set([...common,'accountKey','maxPages']);
const invalid=()=>new Error('invalid_passive_service_config');
function snapshot(raw:unknown):Readonly<PassiveServiceConfig> {
  if(!raw || typeof raw!=='object' || Array.isArray(raw)) throw invalid();
  const c=raw as PassiveServiceConfig;
  const fields=c.approval==='confluence-metadata-shadow'?confFields:c.approval==='github-notification-shadow'?githubFields:c.approval==='github-personal-notifications'?attentionFields:null;
  if(!fields || Object.keys(c).some(k=>!fields.has(k)) || [...fields].some(k=>!Object.hasOwn(c,k)) ||
     typeof c.approvedUntil!=='string' || !Number.isFinite(Date.parse(c.approvedUntil)) ||
     // Validate common static fields independent of wall clock, allowing expired configs to exit quietly.
     !validatePassive(c,Date.parse(c.approvedUntil)-c.timeoutMs-1) ||
     !Number.isSafeInteger(c.intervalMs)||c.intervalMs<60000||c.intervalMs>300000 ||
     typeof c.inboxPath!=='string'||!isAbsolute(c.inboxPath)||c.inboxPath.includes('\0') ||
     typeof c.authorizationEnv!=='string'||!(c.approval==='confluence-metadata-shadow'?/^CONFLUENCE_[A-Z0-9_]{1,64}$/:/^GITHUB_[A-Z0-9_]{1,64}$/).test(c.authorizationEnv)) throw invalid();
  // Provider-specific scope validation is performed by the one-shot before acquisition.
  if(c.approval==='confluence-metadata-shadow') {
    if(!Array.isArray(c.spaceIds)||!c.spaceIds.every(v=>typeof v==='string')) throw invalid();
    return Object.freeze({...c,spaceIds:Object.freeze([...c.spaceIds])});
  }
  if(c.approval==='github-personal-notifications') {
    if(!validGitHubAttentionConfig(c)) throw invalid();
    return Object.freeze({...c});
  }
  if(!Array.isArray(c.repositories)||!c.repositories.every(v=>typeof v==='string')) throw invalid();
  return Object.freeze({...c,repositories:Object.freeze([...c.repositories])});
}
/** Exact approved bytes include destination, expiry and credential variable name.
 * Detects edits, not malicious local writers. No config reload. */
export function parseApprovedPassiveServiceConfig(bytes:Buffer,sha256:string):Readonly<PassiveServiceConfig> {
  if(bytes.length>16384||!/^[a-f0-9]{64}$/.test(sha256)||createHash('sha256').update(bytes).digest('hex')!==sha256) throw invalid();
  try{return snapshot(JSON.parse(bytes.toString('utf8')));}catch{throw invalid();}
}
interface Clock {
  now:()=>number;
  sleep:(ms:number,signal:AbortSignal)=>Promise<void>;
}
const realClock:Clock={now:Date.now,sleep:(ms,signal)=>delay(ms,undefined,{signal})};
function validAuthorization(config:PassiveServiceConfig,authorization:unknown):authorization is string {
  return typeof authorization==='string' && (config.approval!=='confluence-metadata-shadow'
    ?/^Bearer [A-Za-z0-9_.-]{1,8192}$/:/^(?:Basic|Bearer) [A-Za-z0-9+/=_\-.~]{1,8192}$/).test(authorization);
}
/** Serial bounded acquisitions with durable health, no doorbells. Caller owns inbox and
 * transport; if calling directly, caller must establish approval and destination binding. */
export async function runPassiveService(inbox:Inbox,raw:PassiveServiceConfig,authorization:string,
    fetchImpl:typeof fetch,signal:AbortSignal,clock:Clock=realClock):Promise<void> {
  const config=snapshot(raw);
  if(!validAuthorization(config,authorization)) throw invalid();
  const lastStart=Date.parse(config.approvedUntil)-config.timeoutMs;
  while(!signal.aborted) {
    const start=clock.now();
    if(!Number.isSafeInteger(start)||start>=lastStart) return;
    const result=config.approval==='confluence-metadata-shadow'
      ?await runConfluenceShadow(inbox,config,authorization,fetchImpl,signal,clock.now)
      :config.approval==='github-personal-notifications'
        ?await runGitHubAttention(inbox,config,authorization,fetchImpl,signal,clock.now)
        :await runGitHubShadow(inbox,config,authorization,fetchImpl,signal,clock.now);
    if(signal.aborted||result.status==='cancelled'||result.status==='conflict') return;
    // A timeout may leave a noncooperative transport in flight. Never overlap it.
    if(result.status==='failed' && result.code.endsWith('_timeout')) return;
    const source=inbox.getSource(config.sourceKey);
    if(!source || (source.error_code && source.retry_at===null)) return;
    const completed=clock.now();
    if(!Number.isSafeInteger(completed)||completed<start) return;
    const wait=Math.max(config.intervalMs,
      Math.min(300000,config.intervalMs*2**Math.min(10,source.consecutive_errors)),
      source.retry_at===null?0:Date.parse(source.retry_at)-completed);
    if(!Number.isFinite(wait)||wait>=lastStart-completed) return; // no remaining approved slot
    try{await clock.sleep(wait,signal);}catch(e){if(signal.aborted) return;throw e;}
    // Do not speed up acquisition after a premature wake or backward clock change.
    if(clock.now()<completed+wait) return;
  }
}

async function main() {
  const [path,sha256,...extra]=process.argv.slice(2);
  if(!path||!isAbsolute(path)||!sha256||extra.length) throw invalid();
  const config=parseApprovedPassiveServiceConfig(readFileSync(path),sha256);
  if(Date.now()+config.timeoutMs>=Date.parse(config.approvedUntil)) return;
  const authorization=process.env[config.authorizationEnv];
  if(!validAuthorization(config,authorization)) throw invalid();
  delete process.env[config.authorizationEnv];
  process.umask(0o077);
  const stop=new AbortController();
  const abort=()=>stop.abort();
  process.on('SIGINT',abort);process.on('SIGTERM',abort);
  try {
    const inbox=new Inbox(config.inboxPath);
    try{await runPassiveService(inbox,config,authorization,globalThis.fetch,stop.signal);}
    finally{inbox.close();}
  } finally{process.off('SIGINT',abort);process.off('SIGTERM',abort);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  // No raw setup/network/DB errors or stdout doorbells.
  main().catch(()=>{process.exitCode=1;});
}
