import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfluenceCloudReadClient } from '../examples/activity/providers/confluence-read-client.ts';
import type { ConfluenceReadClientConfig } from '../examples/activity/providers/confluence-read-client.ts';
import { ConfluenceMetadata } from '../examples/activity/providers/confluence.ts';
import type { ConfluenceMetadataQuery } from '../examples/activity/providers/confluence.ts';
const config:ConfluenceReadClientConfig={origin:'https://confluence.example.invalid',tenantId:'demo',spaceIds:['100','200'],authorization:'Bearer synthetic'};
const query:ConfluenceMetadataQuery={tenantId:'demo',spaceIds:['100'],type:'page',fromInclusive:'2025-01-01T00:00:00.001Z',throughInclusive:'2025-01-01T00:01:00.000Z',limit:2,continuation:null};
const signal=new AbortController().signal;
const row=(id:string,createdAt=query.throughInclusive,spaceId='100')=>({id,status:'current',spaceId,title:'synthetic',version:{number:2,createdAt,authorId:'private'},body:'private'});
const final=(results:unknown[])=>({results,_links:{base:config.origin+'/wiki'}});
const response=(body:unknown)=>new Response(JSON.stringify(body));

test('bounded current-page metadata scan queries only approved spaces, inclusive exact window',async()=>{
  let observed=false;
  const c=new ConfluenceCloudReadClient(config,async(url,init)=>{
    const u=new URL(String(url));assert.equal(u.origin,config.origin);assert.equal(u.pathname,'/wiki/api/v2/pages');
    assert.deepEqual([...u.searchParams],[['space-id','100'],['status','current'],['limit','100']]);
    assert.equal(init?.method,'GET');assert.equal(init?.body,undefined);assert.equal(init?.redirect,'error');assert.equal(init?.credentials,'omit');assert.equal(init?.signal,signal);
    assert.equal(new Headers(init?.headers).get('authorization'),config.authorization);observed=true;
    return response(final([row('1'),row('2',query.fromInclusive),row('3','2025-01-01T00:00:00Z'),row('4','2025-01-01T00:01:00.001Z')]));
  });
  assert.deepEqual(await c.readPageMetadata(query,signal),{status:'ok',tenantId:'demo',continuation:null,pages:[
    {id:'1',spaceId:'100',type:'page',title:'synthetic',lastModified:query.throughInclusive,version:2},
    {id:'2',spaceId:'100',type:'page',title:'synthetic',lastModified:query.fromInclusive,version:2}]});assert.equal(observed,true);
});

test('reject invalid configuration, unknown scope or unsupported continuation before fetch',async()=>{
  let calls=0;const fetchImpl:typeof fetch=async()=>{calls++;return response(final([]));};
  for(const bad of [{origin:'http://example.invalid'},{origin:config.origin+'/wiki'},{origin:'https://user:password@example.invalid'},{spaceIds:['*']},{spaceIds:[]},{authorization:'Bearer x\nInjected:y'}]) assert.throws(()=>new ConfluenceCloudReadClient({...config,...bad},fetchImpl),/invalid_confluence_read_config/);
  const c=new ConfluenceCloudReadClient(config,fetchImpl);
  for(const bad of [{tenantId:'foreign'},{spaceIds:['300']},{spaceIds:['100','100']},{spaceIds:[]},{fromInclusive:'2025-01-01 00:00'},{fromInclusive:'2025-02-01T00:00:00Z'},{limit:101},{throughInclusive:'2025-04-01T00:00:00Z'}]) assert.deepEqual(await c.readPageMetadata({...query,...bad},signal),{status:'forbidden'});
  assert.deepEqual(await c.readPageMetadata({...query,continuation:'opaque'},signal),{status:'cursor_expired'});
  const ac=new AbortController();ac.abort('secret');assert.deepEqual(await c.readPageMetadata(query,ac.signal),{status:'unavailable'});assert.equal(calls,0);
});

test('adapter never advances cursor for incomplete or over-limit scans',async()=>{
  let res:Response=response({...final([row('1')]),_links:{next:'/wiki/api/v2/pages?cursor=opaque'}});
  const c=new ConfluenceCloudReadClient(config,async()=>res);
  const adapter=new ConfluenceMetadata({...config,initialCutoff:query.fromInclusive,overlapMs:1000,pageSize:1},c,()=>Date.parse(query.throughInclusive));
  await assert.rejects(adapter.readPage(null,signal),{code:'forbidden',permanent:true});
  res=new Response(JSON.stringify(final([row('1')])),{headers:{Link:'<https://foreign.invalid/>; rel="next"'}});
  await assert.rejects(adapter.readPage(null,signal),{code:'forbidden',permanent:true});
  res=response(final([row('1'),row('2')]));await assert.rejects(adapter.readPage(null,signal),{code:'forbidden',permanent:true});
  res=response(final([row('1')]));const page=await adapter.readPage(null,signal);assert.equal(page.more,false);assert.equal(page.items[0].eventId,'confluence:demo:1');assert.equal(page.items[0].excerpt,'');
});

test('malformed, oversized or out-of-scope results fail whole read without leaking fields',async()=>{
  for(const body of [{results:[]},final([row('1'),row('2',undefined,'300')]),final([row('1'),row('1')]),final([{...row('1'),status:'draft'}]),final([row('1','garbage')]),final(Array.from({length:101},(_,i)=>row(String(i+1)))),{...final([]),padding:'x'.repeat(1024*1024)}]){
    const c=new ConfluenceCloudReadClient(config,async()=>response(body));const result=await c.readPageMetadata(query,signal);
    assert.ok(result.status==='forbidden'||result.status==='unavailable');assert.deepEqual(Object.keys(result),['status']);
  }
  const oversized=new ConfluenceCloudReadClient(config,async()=>new Response('{}',{headers:{'content-length':'999999999'}}));assert.deepEqual(await oversized.readPageMetadata(query,signal),{status:'unavailable'});
});

test('sanitized access failures, rate limit, malformed or aborted transport',async()=>{
  const c=new ConfluenceCloudReadClient(config,async()=>{throw new Error('private URL and authorization');});assert.deepEqual(await c.readPageMetadata(query,signal),{status:'unavailable'});
  for(const [status,expected] of [[301,'forbidden'],[400,'forbidden'],[401,'unauthorized'],[403,'forbidden'],[429,'rate_limited'],[500,'unavailable']] as const){
    const c=new ConfluenceCloudReadClient(config,async()=>new Response('private',{status,headers:{'retry-after':'12'}}));
    assert.deepEqual(await c.readPageMetadata(query,signal),{status:expected,...(status===429?{retryAfterMs:12000}:{})});
  }
  const ac=new AbortController();const aborting=new ConfluenceCloudReadClient(config,async()=>{ac.abort();return response(final([row('1')]));});assert.deepEqual(await aborting.readPageMetadata(query,ac.signal),{status:'unavailable'});
});
