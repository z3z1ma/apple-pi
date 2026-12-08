import { SourceError } from '../adapter.ts';
import { githubTime } from './github.ts';
import { boundedJson, hasNext } from './github-read-client.ts';
import type { GitHubAttentionClient } from './github-attention.ts';

/** Inert injected official REST notifications transport. Never follows provider URLs. */
export class GitHubAttentionRestClient implements GitHubAttentionClient {
  readonly #authorization:string;
  readonly #fetch:typeof fetch;
  constructor(cfg:{authorization:string},fetchImpl:typeof fetch) {
    if(typeof cfg?.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{1,8192}$/.test(cfg.authorization)||typeof fetchImpl!=='function') throw new SourceError('invalid_config',true);
    this.#authorization=cfg.authorization;this.#fetch=fetchImpl;
  }
  async readNotifications(request:Parameters<GitHubAttentionClient['readNotifications']>[0],signal:AbortSignal):Promise<unknown> {
    try {
      signal.throwIfAborted();
      const {since,before,page,limit}=request;
      if(!githubTime(since)||!githubTime(before)||since>=before||!Number.isInteger(page)||page<1||page>10||!Number.isInteger(limit)||limit<1||limit>100) throw new SourceError('forbidden',true);
      const url=new URL('https://api.github.com/notifications');
      url.search=new URLSearchParams({all:'false',participating:'false',since,before,page:String(page),per_page:String(limit)}).toString();
      const response=await this.#fetch(url.href,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal,headers:{Authorization:this.#authorization,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});
      if(signal.aborted||response.redirected||(response.url&&response.url!==url.href)||response.status!==200){
        void response.body?.cancel().catch(()=>{});signal.throwIfAborted();
        if(response.redirected||(response.url&&response.url!==url.href)||response.status>=300&&response.status<400) throw new SourceError('forbidden',true);
        if(response.status===429||response.status===403&&(response.headers.has('retry-after')||response.headers.get('x-ratelimit-remaining')==='0')) {
          const retry=response.headers.get('retry-after');
          throw new SourceError('rate_limited',false,retry!==null&&/^\d{1,5}$/.test(retry)&&Number(retry)<=86400?Number(retry)*1000:undefined);
        }
        if(response.status===401) throw new SourceError('unauthorized',true);
        if([400,403,404,405].includes(response.status)) throw new SourceError('forbidden',true);
        throw new SourceError('read_failed');
      }
      const raw=await boundedJson(response,signal);signal.throwIfAborted();
      if(!Array.isArray(raw)||raw.length>limit) throw new SourceError('invalid_record',true);
      const more=hasNext(response.headers.get('link'),url,page);
      if(more&&!raw.length) throw new SourceError('cursor_gap',true);
      return {notifications:raw,more};
    } catch(e){
      signal.throwIfAborted();
      if(e instanceof SourceError&&['forbidden','unauthorized','cursor_gap','invalid_record','rate_limited'].includes(e.code)) throw new SourceError(e.code,e.permanent,e.retryAfterMs);
      throw new SourceError('read_failed');
    }
  }
}
