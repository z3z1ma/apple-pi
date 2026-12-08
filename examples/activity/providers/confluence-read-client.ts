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
async function boundedJson(response:Response,signal:AbortSignal):Promise<unknown> {
  const reader=response.body?.getReader();
  if(!reader) throw new Error('invalid_response');
  try {
    const length=response.headers.get('content-length');
    if(length!==null && (!/^\d+$/.test(length) || Number(length)>MAX_BYTES)) throw new Error('invalid_response');
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let text='',bytes=0;
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>MAX_BYTES) throw new Error('invalid_response');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally {
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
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
      const endpoint=url.toString();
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
      const body=object(await boundedJson(response,signal));
      signal.throwIfAborted();
      // v2 documents continuation via Link and _links.next. Never follow links or
      // translate them to semantic cursors; any pagination indicator holds the window.
      const links=object(body._links);
      if(response.headers.has('link') || links.next!==undefined) return {status:'forbidden'};
      if(!Array.isArray(body.results) || body.results.length>100) return {status:'unavailable'};
      const pages:Array<ConfluenceMetadataResult['pages'][number]>=[],seen=new Set<string>();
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
      return {status:'ok',tenantId:this.#tenant,pages,continuation:null};
    }catch{
      // No raw error, response, URL, authorization, or partial results escape.
      return {status:'unavailable'};
    }
  }
}
