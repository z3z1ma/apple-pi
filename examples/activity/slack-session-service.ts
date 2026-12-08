// Explicit recurring passive acquisition. Import is inert; no dispatch or installation API.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Inbox } from './inbox.ts';
import { validText } from './adapter.ts';
import { readSlackSession } from './slack-session.ts';
import { runSlackSessionShadow, type SlackSessionShadowConfig } from './slack-session-shadow.ts';
import { openSlackBrowserTransport, type BrowserFetch } from './slack-browser-transport.ts';

export interface SlackSessionServiceConfig extends SlackSessionShadowConfig {
  inboxPath: string;
  sessionPath: string;
  browserProfilePath: string;
  intervalMs: number;
}
const fields = new Set(['approval','approvedUntil','sourceKey','policyVersion','mode','initialCutoff','timeoutMs',
  'workspaceId','channelIds','pageSize','directUserId','inboxPath','sessionPath','browserProfilePath','intervalMs']);
const invalid = () => new Error('invalid_slack_session_service_config');
const iso = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const path = (v: unknown) => typeof v === 'string' && isAbsolute(v) && !v.includes('\0');
const id = (v: unknown, re: RegExp) => typeof v === 'string' && re.test(v);
function snapshot(raw: unknown): Readonly<SlackSessionServiceConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(k => !fields.has(k))) throw invalid();
  const c = raw as SlackSessionServiceConfig;
  if (c.approval !== 'slack-session-history-shadow' || c.mode !== 'list' || !iso(c.approvedUntil) || !iso(c.initialCutoff) ||
      Date.parse(c.initialCutoff) < 1 || Date.parse(c.initialCutoff) >= Date.parse(c.approvedUntil) ||
      !Number.isSafeInteger(c.timeoutMs) || c.timeoutMs < 10 || c.timeoutMs > 30000 ||
      !Number.isSafeInteger(c.intervalMs) || c.intervalMs < 60000 || c.intervalMs > 300000 ||
      !path(c.inboxPath) || !path(c.sessionPath) || !path(c.browserProfilePath) ||
      !validText(c.sourceKey,512) || !validText(c.policyVersion,128) || !id(c.workspaceId,/^T[A-Z0-9]{1,63}$/) ||
      !Array.isArray(c.channelIds) || c.channelIds.length !== 1 || !id(c.channelIds[0],/^C[A-Z0-9]{1,63}$/) ||
      !Number.isInteger(c.pageSize) || c.pageSize < 1 || c.pageSize > 15 ||
      (c.directUserId !== undefined && !id(c.directUserId,/^[UW][A-Z0-9]{1,63}$/))) throw invalid();
  return Object.freeze({...c, channelIds:Object.freeze([...c.channelIds])});
}
export function parseApprovedSlackSessionServiceConfig(bytes: Buffer, sha256: string): Readonly<SlackSessionServiceConfig> {
  if (bytes.length > 16384 || !/^[a-f0-9]{64}$/.test(sha256) || createHash('sha256').update(bytes).digest('hex') !== sha256) throw invalid();
  try { return snapshot(JSON.parse(bytes.toString('utf8'))); } catch { throw invalid(); }
}
interface Clock {
  now: () => number;
  sleep: (ms:number, signal:AbortSignal) => Promise<void>;
}
const realClock:Clock = {now:Date.now,sleep:(ms,signal)=>delay(ms,undefined,{signal})};
/** Caller owns inbox; transport factory is trusted and must use the pinned profile.
 * Open lazily after the one-shot's scope/health checks. Close before sleeping, including
 * a context that finishes opening after acquisition cancellation. No overlapping opens. */
export async function runSlackSessionService(inbox:Inbox, raw:SlackSessionServiceConfig,
    open:(sessionPath:string, browserProfilePath:string)=>Promise<BrowserFetch>, signal:AbortSignal, clock:Clock=realClock):Promise<void> {
  const config = snapshot(raw);
  const lastStart = Date.parse(config.approvedUntil)-config.timeoutMs;
  const active = () => !signal.aborted && Number.isSafeInteger(clock.now()) && clock.now()<lastStart;
  if (!active()) return;
  // Hold one session snapshot for recurrence. Operator must not edit jar/profile while running.
  const session = readSlackSession(config.sessionPath);
  if (session.workspaceId !== config.workspaceId) throw invalid();
  while (active()) {
    let opening:Promise<BrowserFetch>|undefined;
    let openFailed = false;
    const fetchImpl:typeof fetch = async (input,init) => {
      init?.signal?.throwIfAborted();
      if (signal.aborted || clock.now() >= Date.parse(config.approvedUntil)) throw invalid();
      opening ??= Promise.resolve().then(()=>open(config.sessionPath,config.browserProfilePath)).catch(e=>{openFailed=true;throw e;});
      const transport = await opening;
      init?.signal?.throwIfAborted();
      if (signal.aborted || clock.now() >= Date.parse(config.approvedUntil)) throw invalid();
      return transport(input,init);
    };
    const result = await (async()=>{
      try { return await runSlackSessionShadow(inbox,config,session,fetchImpl,signal,clock.now); }
      finally {
        if (opening) {
          const transport = await opening.catch(()=>undefined);
          if (transport) await transport.close();
        }
      }
    })();
    if (!active() || openFailed || result.status==='cancelled' || result.status==='conflict' ||
        (result.status==='failed' && result.code==='slack_shadow_timeout')) return;
    const source = inbox.getSource(config.sourceKey);
    if (!source || (source.error_code && source.retry_at===null)) return;
    const wait = Math.max(config.intervalMs,
      Math.min(300000,config.intervalMs*2**Math.min(10,source.consecutive_errors)),
      source.retry_at===null?0:Date.parse(source.retry_at)-clock.now());
    if (!Number.isFinite(wait) || wait>=lastStart-clock.now()) return;
    try { await clock.sleep(wait,signal); } catch(e) { if(signal.aborted)return;throw e; }
  }
}
async function main() {
  const [configPath,sha256,...extra] = process.argv.slice(2);
  if (!configPath || !isAbsolute(configPath) || !sha256 || extra.length) throw invalid();
  const config = parseApprovedSlackSessionServiceConfig(readFileSync(configPath),sha256);
  if (Date.now()+config.timeoutMs>=Date.parse(config.approvedUntil)) return;
  process.umask(0o077);
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.on('SIGINT',abort);process.on('SIGTERM',abort);
  try {
    const inbox = new Inbox(config.inboxPath);
    try {
      await runSlackSessionService(inbox,config,(sessionPath,profilePath)=>{
        process.env.SLACK_BROWSER_PROFILE=profilePath;
        return openSlackBrowserTransport(sessionPath,true);
      },stop.signal);
    } finally { inbox.close(); }
  } finally { process.off('SIGINT',abort);process.off('SIGTERM',abort); }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main().catch(()=>{process.exitCode=1;});
