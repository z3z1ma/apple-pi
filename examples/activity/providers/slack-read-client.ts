import { SourceError, validText } from '../adapter.ts';
import type { SlackReadClient } from './slack.ts';

export interface SlackReadClientConfig {
  workspaceId: string;
  channelIds: readonly string[];
  /** A bot or user OAuth token, sent as `Authorization: Bearer`. */
  authorization?: string;
  /** A browser session from the signed-in web client: its xoxc token and `d` cookie. */
  session?: { token: string; cookie: string };
}
const sessionToken = (v: unknown): v is string => typeof v === 'string' && /^xoxc-[A-Za-z0-9-]{10,4096}$/.test(v);
const sessionCookie = (v: unknown): v is string => typeof v === 'string' && /^xoxd-[A-Za-z0-9%+/.=_-]{10,8192}$/.test(v);
const workspace = (v: unknown): v is string => typeof v === 'string' && /^T[A-Z0-9]{1,63}$/.test(v);
const channel = (v: unknown): v is string => typeof v === 'string' && /^C[A-Z0-9]{1,63}$/.test(v);
const timestamp = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9]\d{0,10})\.\d{6}$/.test(v);
const micros = (v: string) => BigInt(v.replace('.', ''));
const format = (v: bigint) => `${v / 1000000n}.${String(v % 1000000n).padStart(6,'0')}`;
const cursor = (v: unknown): v is string => validText(v,4096) && /^[!-~]+$/.test(v);
const deny = (): never => { throw new SourceError('forbidden', true); };
const gap = (): never => { throw new SourceError('cursor_gap', true); };
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SourceError('read_failed');
  return v as Record<string, unknown>;
};
async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const reader=response.body?.getReader();
  if(!reader) throw new SourceError('read_failed');
  try {
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let bytes=0, text='';
    const length=response.headers.get('content-length');
    if(length!==null && (!/^\d+$/.test(length) || Number(length)>1048576)) throw new SourceError('read_failed');
    for(;;) {
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>1048576) throw new SourceError('read_failed');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally {
    void reader.cancel().catch(()=>{});reader.releaseLock();
  }
}

/** Experimental, injected-only Slack Web API transport. See slack-read-client.md. */
export class SlackWebReadClient implements SlackReadClient {
  readonly #workspace: string;
  readonly #channels: ReadonlySet<string>;
  readonly #authorization: string | null;
  readonly #session: { token: string; cookie: string } | null;
  readonly #fetch: typeof fetch;
  constructor(config: SlackReadClientConfig, fetchImpl: typeof fetch) {
    const oauth = typeof config.authorization === 'string' && /^Bearer [A-Za-z0-9_\-.]{1,8192}$/.test(config.authorization);
    const browser = !!config.session && sessionToken(config.session.token) && sessionCookie(config.session.cookie);
    if(!workspace(config.workspaceId) || !Array.isArray(config.channelIds) || config.channelIds.length<1 || config.channelIds.length>50 ||
       !config.channelIds.every(channel) || new Set(config.channelIds).size!==config.channelIds.length ||
       oauth === browser || typeof fetchImpl!=='function') throw new SourceError('invalid_config',true);
    this.#workspace=config.workspaceId;this.#channels=new Set(config.channelIds);
    this.#authorization=oauth?config.authorization as string:null;
    this.#session=browser?{token:config.session!.token,cookie:config.session!.cookie}:null;
    this.#fetch=fetchImpl;
  }
  async #get(method: 'auth.test'|'conversations.info'|'conversations.history', params: URLSearchParams, signal: AbortSignal) {
    // A browser session authenticates as the signed-in web client does: the xoxc token
    // with the `d` cookie. It is sent exactly like the browser's own requests.
    const url=new URL(`https://slack.com/api/${method}`);url.search=params.toString();
    const session=this.#session;
    if(session) url.searchParams.set('token',session.token);
    const init: RequestInit={method:method==='auth.test'?'POST':'GET',redirect:'error',credentials:'omit',cache:'no-store',signal,
      headers:session?{Cookie:`d=${session.cookie}`, Accept:'application/json'}:{Authorization:this.#authorization!, Accept:'application/json'}};
    if(session && method==='auth.test') {
      init.body=new URLSearchParams({token:session.token}).toString();
      (init.headers as Record<string,string>)['Content-Type']='application/x-www-form-urlencoded; charset=utf-8';
    }
    const response=await this.#fetch(url.href,init);
    if(signal.aborted || response.redirected || (response.url && response.url!==url.href) || response.status!==200) {
      void response.body?.cancel().catch(()=>{});signal.throwIfAborted();
      if(response.redirected || (response.url && response.url!==url.href) || response.status>=300 && response.status<400) deny();
      if(response.status===429) {
        const retry=response.headers.get('retry-after');
        throw new SourceError('rate_limited',false,retry!==null && /^\d{1,5}$/.test(retry) && Number(retry)<=86400?Number(retry)*1000:undefined);
      }
      if(response.status===401) throw new SourceError('unauthorized',true);
      if([400,403,404,405].includes(response.status)) deny();
      throw new SourceError('read_failed');
    }
    const raw=record(await boundedJson(response,signal));signal.throwIfAborted();
    if(raw.ok!==true) {
      if(['invalid_auth','not_authed','token_revoked','account_inactive','token_expired'].includes(raw.error as string)) throw new SourceError('unauthorized',true);
      if(['channel_not_found','not_in_channel','missing_scope','no_permission','not_allowed_token_type','restricted_action','team_access_not_granted'].includes(raw.error as string)) deny();
      if(raw.error==='invalid_cursor') gap();
      if(raw.error==='ratelimited') throw new SourceError('rate_limited');
      throw new SourceError('read_failed');
    }
    return raw;
  }
  async readHistory(request: Parameters<SlackReadClient['readHistory']>[0], signal: AbortSignal): Promise<unknown> {
    try {
      signal.throwIfAborted();
      const {workspaceId,channelId,oldestExclusive,latestInclusive,cursor:token,limit}=request;
      if(workspaceId!==this.#workspace || !this.#channels.has(channelId) || !timestamp(oldestExclusive) || !timestamp(latestInclusive) ||
        micros(oldestExclusive)>=micros(latestInclusive) || (token!==null && !cursor(token)) || !Number.isSafeInteger(limit) || limit<1 || limit>1000) deny();
      const auth=await this.#get('auth.test',new URLSearchParams(),signal);
      if(auth.team_id!==workspaceId || (auth.is_enterprise_install!==undefined && auth.is_enterprise_install!==false)) deny();
      const verifyChannel=async()=>{
        const info=await this.#get('conversations.info',new URLSearchParams({channel:channelId}),signal);
        const c=record(info.channel);
        if(c.id!==channelId || c.is_channel!==true || c.is_private!==false || c.is_im!==false || c.is_mpim!==false || c.is_member!==true ||
          c.is_shared!==false || c.is_ext_shared!==false || c.is_org_shared!==false || c.is_pending_ext_shared!==false ||
          (c.context_team_id!==undefined && c.context_team_id!==workspaceId)) deny();
      };
      await verifyChannel();
      // Slack's inclusive parameter affects BOTH bounds. Advance the lower bound
      // by one microsecond rather than dropping the adapter's inclusive upper bound.
      const requestedLimit=Math.min(limit,15);
      const params=new URLSearchParams({channel:channelId,oldest:format(micros(oldestExclusive)+1n),latest:latestInclusive,inclusive:'true',limit:String(requestedLimit)});
      if(token!==null) params.set('cursor',token);
      const raw=await this.#get('conversations.history',params,signal);
      if(!Array.isArray(raw.messages) || raw.messages.length>requestedLimit || typeof raw.has_more!=='boolean') gap();
      const next=raw.response_metadata===undefined?undefined:record(raw.response_metadata).next_cursor;
      if(next!==undefined && next!=='' && !cursor(next)) gap();
      const nextCursor=next===undefined || next===''?null:next;
      if(raw.has_more && nextCursor===null || nextCursor!==null && nextCursor===token) gap();
      // Fail closed before emitting any messages if channel visibility changed.
      await verifyChannel();
      const messages=[];
      for(const value of raw.messages as unknown[]) {
        const m=record(value);
        if((m.channel!==undefined && m.channel!==channelId) || (m.team!==undefined && m.team!==workspaceId)) deny();
        if(m.type!=='message' || m.subtype!==undefined) continue;
        if(!timestamp(m.ts) || micros(m.ts)<=micros(oldestExclusive) || micros(m.ts)>micros(latestInclusive)) deny();
        if(m.thread_ts!==undefined) {
          if(!timestamp(m.thread_ts)) deny();
          if(m.thread_ts!==m.ts) continue;
        }
        if(typeof m.user!=='string' || !/^[UW][A-Z0-9]{1,63}$/.test(m.user) || !validText(m.text,40000,true)) deny();
        const edited=m.edited===undefined?undefined:record(m.edited).ts;
        if(m.edited!==undefined && (!timestamp(edited) || micros(edited)<micros(m.ts as string))) deny();
        messages.push({type:'message',ts:m.ts,user:m.user,text:m.text,...(edited===undefined?{}:{edited:{ts:edited}})});
      }
      return {workspaceId, channelId, publicChannel:true, messages, nextCursor};
    } catch(e) {
      signal.throwIfAborted();
      if(e instanceof SourceError && ['forbidden','unauthorized','cursor_gap','rate_limited'].includes(e.code)) {
        const ms=e.retryAfterMs;
        throw new SourceError(e.code,e.code!=='rate_limited',typeof ms==='number' && Number.isFinite(ms) && ms>=0 && ms<=86400000?ms:undefined);
      }
      throw new SourceError('read_failed');
    }
  }
}
