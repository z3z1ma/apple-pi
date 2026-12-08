import { SourceError, validText } from '../adapter.ts';
import { githubRecord, githubTime, MAX_GITHUB_PAGES, ordinaryNotification, scopedRepositories, type GitHubReadClient } from './github.ts';

export interface GitHubReadClientConfig {
  organization: string;
  repositories: readonly string[];
  authorization: string;
}
const gap=():never=>{throw new SourceError('cursor_gap',true);};
const deny=():never=>{throw new SourceError('forbidden',true);};
export async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const reader=response.body?.getReader();
  if(!reader) throw new SourceError('read_failed');
  try {
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let text='', bytes=0;
    const length=response.headers.get('content-length');
    if(length!==null && (!/^\d+$/.test(length) || Number(length)>1048576)) throw new SourceError('read_failed');
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>1048576) throw new SourceError('read_failed');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally {void reader.cancel().catch(()=>{});reader.releaseLock();}
}
// Only recognize page-number continuation; never follow a response URL.
export function hasNext(header: string | null, current: URL, page: number): boolean {
  if(header===null) return false;
  if(header.length>8192 || !header) return gap();
  const seen=new Set<string>();
  for(const part of header.split(',')) {
    const m=/^\s*<([^<>]+)>;\s*rel="(next|prev|first|last)"\s*$/.exec(part);
    if(!m || seen.has(m[2]!)) return gap();
    seen.add(m[2]!);
    let target: URL;
    try {target=new URL(m[1]!);} catch{return gap();}
    if(target.origin!==current.origin || target.pathname!==current.pathname || target.username || target.password || target.hash) return gap();
    const p=target.searchParams.get('page');
    if(!p || !/^[1-9]\d{0,8}$/.test(p)) return gap();
    const expect=new URLSearchParams(current.search);expect.set('page',p);
    expect.sort();target.searchParams.sort();
    if(expect.toString()!==target.searchParams.toString()) return gap();
    if(m[2]==='next' && (Number(p)!==page+1 || page>=MAX_GITHUB_PAGES)) return gap();
  }
  return seen.has('next');
}

/** Inert, explicit injected read-only GitHub REST API transport. */
export class GitHubRestReadClient implements GitHubReadClient {
  readonly #repositories: ReadonlySet<string>;
  readonly #authorization: string;
  readonly #fetch: typeof fetch;
  constructor(cfg: GitHubReadClientConfig, fetchImpl: typeof fetch) {
    if(!scopedRepositories(cfg.organization,cfg.repositories) || typeof cfg.authorization!=='string' || !/^Bearer [A-Za-z0-9_.-]{1,8192}$/.test(cfg.authorization) || typeof fetchImpl!=='function') throw new SourceError('invalid_config',true);
    this.#repositories=new Set(cfg.repositories.map(r=>r.toLowerCase()));this.#authorization=cfg.authorization;this.#fetch=fetchImpl;
  }
  async readNotifications(request: Parameters<GitHubReadClient['readNotifications']>[0], signal: AbortSignal): Promise<unknown> {
    try {
      signal.throwIfAborted();
      const {repository,since,before,page,limit}=request;
      if(!this.#repositories.has(repository) || !githubTime(since) || !githubTime(before) || since>=before || !Number.isSafeInteger(page) || page<1 || page>MAX_GITHUB_PAGES || !Number.isSafeInteger(limit) || limit<1 || limit>100) return deny();
      const url=new URL(`https://api.github.com/repos/${repository}/notifications`);
      url.search=new URLSearchParams({all:'true',since,before,page:String(page),per_page:String(limit)}).toString();
      const response=await this.#fetch(url.href,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal,headers:{Authorization:this.#authorization,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});
      if(signal.aborted || response.redirected || (response.url && response.url!==url.href) || response.status!==200){
        void response.body?.cancel().catch(()=>{});signal.throwIfAborted();
        if(response.redirected || (response.url && response.url!==url.href) || response.status>=300 && response.status<400) return deny();
        if(response.status===429 || response.status===403 && (response.headers.has('retry-after') || response.headers.get('x-ratelimit-remaining')==='0')){
          const retry=response.headers.get('retry-after');
          throw new SourceError('rate_limited',false,retry!==null && /^\d{1,5}$/.test(retry) && Number(retry)<=86400?Number(retry)*1000:undefined);
        }
        if(response.status===401) throw new SourceError('unauthorized',true);
        if([400,403,404,405].includes(response.status)) return deny();
        throw new SourceError('read_failed');
      }
      const raw=await boundedJson(response,signal);signal.throwIfAborted();
      if(!Array.isArray(raw) || raw.length>limit) return gap();
      const more=hasNext(response.headers.get('link'),url,page);
      if(more && !raw.length) return gap();
      const notifications=[];
      for(const value of raw){
        const n=githubRecord(value),repo=githubRecord(n.repository),subject=githubRecord(n.subject);
        if(typeof repo.full_name!=='string' || repo.full_name.toLowerCase()!==repository) return deny();
        if(!ordinaryNotification(subject.type,n.reason)) continue;
        if(typeof n.id!=='string' || !/^\d{1,32}$/.test(n.id) || !githubTime(n.updated_at) || n.updated_at<=since || n.updated_at>=before || !validText(subject.title,1024)) throw new SourceError('invalid_record',true);
        notifications.push({id:n.id,updated_at:n.updated_at,reason:n.reason,repository:{full_name:repository},subject:{type:subject.type,title:subject.title}});
      }
      return {repository,notifications,more};
    } catch(e){
      signal.throwIfAborted();
      if(e instanceof SourceError && ['forbidden','unauthorized','cursor_gap','invalid_record','rate_limited'].includes(e.code)) throw new SourceError(e.code,e.permanent,e.retryAfterMs);
      throw new SourceError('read_failed');
    }
  }
}
