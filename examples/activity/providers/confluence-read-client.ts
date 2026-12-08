import { validText } from '../adapter.ts';
import type { ConfluenceReadClient, ConfluenceMetadataQuery, ConfluenceMetadataResult, ConfluenceMetadataFailure } from './confluence.ts';

/** Experimental Confluence Cloud v2 transport; see confluence-read-client.md. */
export interface ConfluenceReadClientConfig {
  origin: string;
  tenantId: string;
  spaceIds: readonly string[];
  authorization: string;
}
const MAX_BYTES = 1024*1024;
const MAX_PAGES = 20;
const MAX_ROWS = 1000;
const MAX_CURSOR = 8192;
const MAX_WINDOW = 30*86400000;
const id = (v:unknown):v is string => typeof v==='string' && /^[1-9][0-9]{0,19}$/.test(v);
const timestamp = (v:unknown):string|null => {
  if(typeof v!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) || !Number.isFinite(Date.parse(v))) return null;
  const canonical=new Date(v).toISOString();
  return canonical===v.replace(/(\.\d{1,3})?Z$/,(_,fraction:string|undefined)=>(fraction??'.').padEnd(4,'0')+'Z')?canonical:null;
};
const object = (v:unknown):Record<string,unknown> => {
  if(!v || typeof v!=='object' || Array.isArray(v)) throw new Error('invalid_response');
  return v as Record<string,unknown>;
};
async function boundedJson(response:Response,signal:AbortSignal,budget:number):Promise<{raw:unknown;bytes:number}> {
  const reader=response.body?.getReader();
  if(!reader) throw new Error('invalid_response');
  try {
    const length=response.headers.get('content-length');
    if(length!==null && (!/^\d+$/.test(length) || Number(length)>budget)) throw new Error('invalid_response');
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let text='',bytes=0;
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>budget) throw new Error('invalid_response');
      text+=decoder.decode(value,{stream:true});
    }
    return {raw:JSON.parse(text+decoder.decode()),bytes};
  } finally {
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

// Accept only the documented next-link shape, with exactly the original scope
// and a single opaque cursor. Reconstruct the URL instead of fetching the link.
function nextCursor(value:unknown,base:URL):string|null {
  if(typeof value!=='string' || value.length>MAX_CURSOR*3+2048 || !/^[!-~]+$/.test(value) || /[#\\]/.test(value)) return null;
  const path=base.pathname+'?';
  if(!value.startsWith(path) && !value.startsWith(base.origin+path)) return null;
  if(/%(?![0-9a-fA-F]{2})/.test(value)) return null;
  const target=new URL(value,base.origin);
  if(target.origin!==base.origin || target.pathname!==base.pathname || target.username || target.password || target.hash) return null;
  const cursors=target.searchParams.getAll('cursor');
  if(cursors.length!==1 || cursors[0].length>MAX_CURSOR || !/^[A-Za-z0-9_+.~=/\-]+$/.test(cursors[0])) return null;
  target.searchParams.delete('cursor');
  // Compare the multiset, preserving duplicate space filters and rejecting
  // changed/missing filters, unknown parameters or extra duplicate controls.
  const pairs=(u:URL)=>JSON.stringify([...u.searchParams].map(pair=>JSON.stringify(pair)).sort());
  return pairs(target)===pairs(base)?cursors[0]:null;
}

export class ConfluenceCloudReadClient implements ConfluenceReadClient {
  readonly #origin:string;
  readonly #tenant:string;
  readonly #spaces:ReadonlySet<string>;
  readonly #authorization:string;
  readonly #fetch:typeof fetch;
  constructor(config:ConfluenceReadClientConfig,fetchImpl:typeof fetch){
    let origin:URL;
    try{origin=new URL(config.origin);}catch{throw new Error('invalid_confluence_read_config');}
    if(origin.protocol!=='https:' || origin.origin!==config.origin || typeof config.tenantId!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(config.tenantId) ||
      !Array.isArray(config.spaceIds) || config.spaceIds.length<1 || config.spaceIds.length>32 || !config.spaceIds.every(id) || new Set(config.spaceIds).size!==config.spaceIds.length ||
      typeof config.authorization!=='string' || !/^(?:Basic|Bearer) [A-Za-z0-9+/=_\-.~]{1,8192}$/.test(config.authorization) || typeof fetchImpl!=='function') throw new Error('invalid_confluence_read_config');
    this.#origin=origin.origin;this.#tenant=config.tenantId;this.#spaces=new Set(config.spaceIds);this.#authorization=config.authorization;this.#fetch=fetchImpl;
  }
  async readPageMetadata(query:ConfluenceMetadataQuery,signal:AbortSignal):Promise<ConfluenceMetadataResult|ConfluenceMetadataFailure>{
    try{
      signal.throwIfAborted();
      const {tenantId,spaceIds,type,limit,continuation}=query;
      const from=timestamp(query.fromInclusive),through=timestamp(query.throughInclusive);
      if(tenantId!==this.#tenant || type!=='page' || !Array.isArray(spaceIds) || !spaceIds.length || spaceIds.length>this.#spaces.size ||
        !spaceIds.every(s=>this.#spaces.has(s)) || new Set(spaceIds).size!==spaceIds.length || !from || !through || from>through ||
        Date.parse(through)-Date.parse(from)>MAX_WINDOW || !Number.isSafeInteger(limit) || limit<1 || limit>100) return {status:'forbidden'};
      if(continuation!==null) return {status:'cursor_expired'};
      const spaces=[...spaceIds].sort();
      // v2 exposes metadata (including version.createdAt) without specifying body-format.
      // It has no updated-time filter; scan ONLY a complete bounded set of current pages.
      const url=new URL(this.#origin+'/wiki/api/v2/pages');
      for(const space of spaces) url.searchParams.append('space-id',space);
      url.searchParams.set('status','current');url.searchParams.set('limit','100');
      const pages:Array<ConfluenceMetadataResult['pages'][number]>=[],seen=new Set<string>(),cursors=new Set<string>();
      let bytes=0,cursor:string|undefined;
      for(let page=1;page<=MAX_PAGES;page++){
        signal.throwIfAborted();
        const scoped=new URL(url);
        if(cursor!==undefined) scoped.searchParams.set('cursor',cursor);
        const endpoint=scoped.toString();
        const response=await this.#fetch(endpoint,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal,
          headers:{Authorization:this.#authorization,Accept:'application/json'}});
        if(signal.aborted || response.redirected || (response.url && response.url!==endpoint) || response.status!==200){
          void response.body?.cancel().catch(()=>{});
          signal.throwIfAborted();
          if(response.redirected || (response.url && response.url!==endpoint)) return {status:'forbidden'};
          if(response.status===429){
            const retry=response.headers.get('retry-after');
            return {status:'rate_limited',...(retry!==null && /^\d{1,5}$/.test(retry) && Number(retry)<=86400?{retryAfterMs:Number(retry)*1000}:{})};
          }
          if(response.status===401) return {status:'unauthorized'};
          if([400,403,404,405].includes(response.status) || (response.status>=300 && response.status<400)) return {status:'forbidden'};
          return {status:'unavailable'};
        }
        const parsed=await boundedJson(response,signal,MAX_BYTES-bytes);
        bytes+=parsed.bytes;
        const body=object(parsed.raw);
        signal.throwIfAborted();
        const links=object(body._links);
        if(!Array.isArray(body.results) || body.results.length>100) return {status:'unavailable'};
        if(seen.size+body.results.length>MAX_ROWS) return {status:'forbidden'};
        for(const value of body.results){
          const row=object(value),version=object(row.version);
          if(!id(row.id) || seen.has(row.id) || !id(row.spaceId) || !spaces.includes(row.spaceId) || row.status!=='current' ||
            !validText(row.title,1024,true) || typeof version.number!=='number' || !Number.isSafeInteger(version.number) || version.number<1) return {status:'forbidden'};
          const lastModified=timestamp(version.createdAt);
          if(!lastModified) return {status:'unavailable'};
          seen.add(row.id);
          if(lastModified>=from && lastModified<=through) pages.push({id:row.id,spaceId:row.spaceId,type:'page',title:row.title,lastModified,version:version.number});
        }
        if(pages.length>limit) return {status:'forbidden'};
        const header=response.headers.get('link');
        let headerCursor:string|null=null,bodyCursor:string|null=null;
        if(header!==null){
          // Cloud may include a base relation alongside next (or on the final
          // page). Permit only those two relations, each at most once.
          let baseSeen=false;
          for(const part of header.split(',')){
            const match=/^<([^<>]+)>;[ \t]*rel="(next|base)"$/.exec(part.trim());
            if(!match) return {status:'forbidden'};
            if(match[2]==='next'){
              if(headerCursor!==null || !(headerCursor=nextCursor(match[1],url))) return {status:'forbidden'};
            }else{
              if(baseSeen || ![url.origin,url.origin+'/',url.origin+'/wiki',url.origin+'/wiki/'].includes(match[1])) return {status:'forbidden'};
              baseSeen=true;
            }
          }
        }
        if(links.next!==undefined && !(bodyCursor=nextCursor(links.next,url))) return {status:'forbidden'};
        if(headerCursor!==null && bodyCursor!==null && headerCursor!==bodyCursor) return {status:'forbidden'};
        const next=headerCursor??bodyCursor;
        if(next===null) return {status:'ok',tenantId:this.#tenant,pages,continuation:null};
        if(cursors.has(next) || page===MAX_PAGES || bytes>=MAX_BYTES || seen.size>=MAX_ROWS) return {status:'forbidden'};
        cursors.add(next);cursor=next;
      }
      return {status:'forbidden'};
    }catch{
      // No raw error, response, URL, authorization, or partial results escape.
      return {status:'unavailable'};
    }
  }
}
