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

const next=(cursor:string)=>`/wiki/api/v2/pages?space-id=100&status=current&limit=100&cursor=${encodeURIComponent(cursor)}`;
const continued=(results:unknown[],cursor:string)=>({...final(results),_links:{next:next(cursor)}});
const old='2024-12-31T00:00:00.000Z';

test('native v2 continuation drained internally using unchanged approved query and credentials',async()=>{
  let calls=0;
  const c=new ConfluenceCloudReadClient(config,async(url,init)=>{
    const u=new URL(String(url));
    assert.equal(u.origin+u.pathname,config.origin+'/wiki/api/v2/pages');
    assert.deepEqual([...u.searchParams],[['space-id','100'],['status','current'],['limit','100'],...(calls?[['cursor',['a+/=','second'][calls-1]]]:[])]);
    assert.equal(init?.signal,signal);assert.equal(init?.redirect,'error');assert.equal(new Headers(init?.headers).get('authorization'),config.authorization);
    switch(calls++){
      case 0:return new Response(JSON.stringify(continued([row('1',old)],'a+/=')),{headers:{Link:`<${config.origin+next('a+/=')}>; rel="next"`}});
      case 1:return new Response(JSON.stringify(final([row('2')])),{headers:{Link:`<${next('second')}>; rel="next"`}});
      default:return response(final([row('3',query.fromInclusive)]));
    }
  });
  const r=await c.readPageMetadata(query,signal);assert.equal(calls,3);assert.equal(r.status,'ok');
  if(r.status==='ok'){assert.equal(r.continuation,null);assert.deepEqual(r.pages.map(p=>p.id),['2','3']);}
});

test('reject unsafe, ambiguous or scope-changing native continuation without second fetch',async()=>{
  const good=next('opaque');
  for(const bad of [null,'',123,good.replace('space-id=100','space-id=200'),good.replace('space-id=100&',''),good+'&space-id=200',good+'&status=current',good+'&limit=1',good+'&cursor=extra',good+'&body-format=storage',good.replace('current','draft'),good.replace('/pages','/blogposts'),good.replace('/pages','/../v2/pages'),good+'#fragment',good.replace('opaque','%0a'),good.replace('opaque','%ZZ'),good.replace('opaque','x'.repeat(8193)),`https://foreign.invalid${good}`,`//${config.origin.slice(8)}${good}`,`https://user@${config.origin.slice(8)}${good}`]){
    let calls=0;
    const c=new ConfluenceCloudReadClient(config,async()=>{calls++;return response({...final([row('1')]),_links:{next:bad}});});
    assert.deepEqual(await c.readPageMetadata(query,signal),{status:'forbidden'});assert.equal(calls,1);
  }
  for(const link of [`<${next('different')}>; rel="next"`,`<${good}>; rel="previous"`,`<${good}>; rel="next", <${good}>; rel="next"`]){
    let calls=0;const c=new ConfluenceCloudReadClient(config,async()=>{calls++;return new Response(JSON.stringify(continued([],'opaque')),{headers:{Link:link}});});
    assert.deepEqual(await c.readPageMetadata(query,signal),{status:'forbidden'});assert.equal(calls,1);
  }
});

test('late failure discards whole scan: duplicate old rows, cycle, excess retained rows, rate limit, abort',async()=>{
  for(const [later,expected] of [
    [()=>response(final([row('1',old)])),{status:'forbidden'}],
    [()=>response(continued([],'same')),{status:'forbidden'}],
    [()=>response(final([row('3'),row('4')])),{status:'forbidden'}],
    [()=>response(final([row('3',old,'200')])),{status:'forbidden'}],
    [()=>new Response('secret',{status:429,headers:{'retry-after':'12'}}),{status:'rate_limited',retryAfterMs:12000}],
    [()=>new Response('secret',{status:500}),{status:'unavailable'}],
  ] as const){
    let calls=0;const c=new ConfluenceCloudReadClient(config,async()=>calls++===0?response(continued([row('1',old),row('2')],'same')):later());
    assert.deepEqual(await c.readPageMetadata(query,signal),expected);assert.equal(calls,2);
  }
  let calls=0;const ac=new AbortController();const c=new ConfluenceCloudReadClient(config,async()=>{if(calls++===0)return response(continued([row('1')],'same'));ac.abort();return response(final([]));});
  assert.deepEqual(await c.readPageMetadata(query,ac.signal),{status:'unavailable'});assert.equal(calls,2);
});

test('aggregate request, raw-row and decoded byte caps cannot advance partial scan',async()=>{
  let calls=0;
  const c=new ConfluenceCloudReadClient(config,async()=>response(continued([],String(++calls))));
  assert.deepEqual(await c.readPageMetadata(query,signal),{status:'forbidden'});assert.equal(calls,20);
  calls=0;
  const rows=new ConfluenceCloudReadClient(config,async()=>response(continued(Array.from({length:100},(_,i)=>row(String(100*calls+i+1),old)),String(++calls))));
  assert.deepEqual(await rows.readPageMetadata(query,signal),{status:'forbidden'});assert.equal(calls,10);
  calls=0;
  const bytes=new ConfluenceCloudReadClient(config,async()=>response({...++calls===1?continued([row('1')],'same'):final([]),padding:'x'.repeat(600000)}));
  assert.deepEqual(await bytes.readPageMetadata(query,signal),{status:'unavailable'});assert.equal(calls,2);
});

test('multi-space native link may reorder but not omit or duplicate approved filters',async()=>{
  const multi={...query,spaceIds:['200','100']};
  for(const [filters,ok] of [['space-id=200&space-id=100',true],['space-id=200',false],['space-id=200&space-id=100&space-id=100',false]] as const){
    let calls=0;
    const c=new ConfluenceCloudReadClient(config,async(url)=>{
      assert.deepEqual(new URL(String(url)).searchParams.getAll('space-id'),['100','200']);
      return calls++===0?response({...final([row('1')]),_links:{next:`/wiki/api/v2/pages?limit=100&cursor=next&status=current&${filters}`}}):response(final([row('2',undefined,'200')]));
    });
    const result=await c.readPageMetadata(multi,signal);assert.equal(result.status,ok?'ok':'forbidden');assert.equal(calls,ok?2:1);
  }
});

test('Cloud Link header next plus base and final base-only relation',async()=>{
  let calls=0;
  const c=new ConfluenceCloudReadClient(config,async(url)=>{
    const u=new URL(String(url));
    assert.equal(u.origin+u.pathname,config.origin+'/wiki/api/v2/pages');
    assert.equal(u.searchParams.get('cursor'),calls===0?null:'opaque');
    return calls++===0?new Response(JSON.stringify(continued([row('1')],'opaque')),{headers:{Link:`<${config.origin+next('opaque')}>; rel="next", <${config.origin}/wiki>; rel="base"`}}):new Response(JSON.stringify(final([row('2')])),{headers:{Link:`<${config.origin}/wiki>; rel="base"`}});
  });
  const result=await c.readPageMetadata(query,signal);assert.equal(calls,2);assert.equal(result.status,'ok');
  if(result.status==='ok')assert.deepEqual(result.pages.map(p=>p.id),['1','2']);
});

test('base relation is advisory only, reject unapproved base, duplicates or other relations',async()=>{
  for(const link of [
    `<${next('opaque')}>; rel="next", <https://foreign.invalid/wiki>; rel="base"`,
    `<${next('opaque')}>; rel="next", <${config.origin}/wiki?extra=1>; rel="base"`,
    `<${config.origin}/wiki>; rel="base", <${config.origin}/wiki>; rel="base"`,
    `<${config.origin}/wiki>; rel="base", <${next('opaque')}>; rel="last"`,
  ]){
    let calls=0;const c=new ConfluenceCloudReadClient(config,async()=>{calls++;return new Response(JSON.stringify(final([])),{headers:{Link:link}});});
    assert.deepEqual(await c.readPageMetadata(query,signal),{status:'forbidden'});assert.equal(calls,1);
  }
});
