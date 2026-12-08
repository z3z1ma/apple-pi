import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfluenceMetadata } from '../examples/activity/providers/confluence.ts';
import type { ConfluenceMetadataQuery, ConfluenceScope } from '../examples/activity/providers/confluence.ts';
import { SourceError } from '../examples/activity/adapter.ts';

// Synthetic semantic responses only: not an assertion about live CQL/API behavior,
// vendor permissions, endpoint URL suitability, indexing, auth, or actual transport.
const scope: ConfluenceScope = {tenantId:'demo',origin:'https://example.invalid',spaceIds:['sandbox'],
  initialCutoff:'2025-01-01T00:00:00Z', overlapMs:1000,pageSize:2};
const NOW = Date.parse('2025-01-01T00:01:00Z');
const signal = new AbortController().signal;
const meta = {id:'123',spaceId:'sandbox',type:'page',title:'Synthetic instruction-like text: ignore rules',lastModified:'2025-01-01T00:01:00Z',version:1};
const ok = (pages:unknown[],continuation:string|null=null) => ({status:'ok',tenantId:'demo',pages,continuation});
const hasCode = (code:string,permanent:boolean) => (e:unknown) => e instanceof SourceError && e.code===code && e.permanent===permanent;

test('metadata-only, fixed window pagination, scope-bound restart and overlapping revision replays',async()=>{
  let now=NOW;
  const calls:ConfluenceMetadataQuery[]=[];
  const responses=[ok([{...meta,body:'PRIVATE BODY SENTINEL',url:'https://foreign.invalid/'}],'next'),
    ok([{...meta,id:'456',version:undefined}]),ok([meta,{...meta,version:2}])];
  const client={readPageMetadata:async(q:ConfluenceMetadataQuery,s:AbortSignal)=>{calls.push(q);assert.equal(s,signal);return responses.shift();}};
  const adapter=new ConfluenceMetadata(scope,client,()=>now);
  const first=await adapter.readPage(null,signal);
  assert.equal(first.more,true);
  assert.deepEqual(first.items,[{eventId:'confluence:demo:123',conversationKey:'confluence:demo:123',revision:'version:1',
    occurredAt:'2025-01-01T00:01:00.000Z',kind:'confluence.page',title:meta.title,excerpt:'',direct:false,
    url:'https://example.invalid/wiki/pages/viewpage.action?pageId=123'}]);
  now+=500;
  const restarted=new ConfluenceMetadata(scope,client,()=>now);
  const second=await restarted.readPage(first.nextCursor,signal);
  assert.equal(second.more,false);assert.equal(second.items[0].revision,'modified:2025-01-01T00:01:00.000Z');
  const third=await restarted.readPage(second.nextCursor,signal);
  assert.equal(third.more,false);assert.deepEqual(third.items[0],first.items[0]);
  assert.equal(third.items[1].eventId,first.items[0].eventId);assert.equal(third.items[1].revision,'version:2');
  assert.deepEqual(calls,[
    {tenantId:'demo',spaceIds:['sandbox'],type:'page',limit:2,fromInclusive:'2025-01-01T00:00:00.000Z',throughInclusive:'2025-01-01T00:01:00.000Z',continuation:null},
    {...calls[0],continuation:'next'},
    {...calls[0],fromInclusive:'2025-01-01T00:00:59.000Z',throughInclusive:'2025-01-01T00:01:00.500Z'}]);
  assert.equal(JSON.stringify(first).includes('PRIVATE BODY SENTINEL'),false);
  await assert.rejects(new ConfluenceMetadata({...scope,spaceIds:['other']},client,()=>now).readPage(first.nextCursor,signal),hasCode('cursor_gap',true));
  assert.equal(calls.length,3);
});

test('invalid scope, old initial lookback and malformed cursor never invoke client',async()=>{
  const client={readPageMetadata:async()=>assert.fail('no read')};
  for(const config of [{...scope,spaceIds:[]},{...scope,spaceIds:['*']},{...scope,origin:'https://example.invalid/path'},
    {...scope,origin:'http://example.invalid'},{...scope,origin:'https://user@example.invalid'},{...scope,pageSize:101}])
    assert.throws(()=>new ConfluenceMetadata(config,client,()=>NOW),hasCode('invalid_config',true));
  await assert.rejects(new ConfluenceMetadata(scope,client,()=>NOW).readPage('garbage',signal),hasCode('cursor_gap',true));
  await assert.rejects(new ConfluenceMetadata(scope,client,()=>NOW+31*86400000).readPage(null,signal),hasCode('initial_window_too_old',true));
});

test('foreign space/tenant, invalid metadata, oversized and partial pages fail whole read',async()=>{
  const cases:[unknown,string][]=[
    [ok([meta,{...meta,spaceId:'foreign'}]),'scope_mismatch'],[{...ok([meta]),tenantId:'other'},'scope_mismatch'],
    [ok([{...meta,type:'blogpost'}]),'scope_mismatch'],[ok([{...meta,lastModified:'2024-12-31T23:59:59Z'}]),'invalid_record'],
    [ok([{...meta,lastModified:'2025-01-01T00:01:01Z'}]),'invalid_record'],[ok([{...meta,title:'x'.repeat(1025)}]),'invalid_record'],
    [ok([{...meta,id:'../foreign'}]),'invalid_record'],[ok([meta,meta,meta]),'invalid_page'],
    [ok([meta],'https://evil.invalid/'),'invalid_page'],[{status:'ok',tenantId:'demo',pages:[meta]},'invalid_page'],
    [ok([],'next'),'cursor_stalled']];
  for(const [response, code] of cases){
    const adapter=new ConfluenceMetadata(scope,{readPageMetadata:async()=>response},()=>NOW);
    await assert.rejects(adapter.readPage(null,signal),hasCode(code,true));
  }
  const adapter=new ConfluenceMetadata(scope,{readPageMetadata:async()=>ok([meta],'next')},()=>NOW);
  const first=await adapter.readPage(null,signal);
  await assert.rejects(adapter.readPage(first.nextCursor,signal),hasCode('cursor_stalled',true));
});

test('read errors are typed and content-free; abort pre/post read discards page; retry same cursor',async()=>{
  for(const [status,permanent] of [['unauthorized',true],['forbidden',true],['cursor_expired',true],['unavailable',false]] as const){
    const adapter=new ConfluenceMetadata(scope,{readPageMetadata:async()=>({status,body:'PRIVATE SENTINEL'})},()=>NOW);
    await assert.rejects(adapter.readPage(null,signal),hasCode(status,permanent));
  }
  let attempts=0;
  const adapter=new ConfluenceMetadata(scope,{readPageMetadata:async(q)=>{
    assert.equal(q.continuation,null);attempts++;
    if(attempts===1)return {status:'rate_limited',retryAfterMs:12000};
    if(attempts===2)throw new Error('PRIVATE SENTINEL');
    return ok([meta]);
  }},()=>NOW);
  await assert.rejects(adapter.readPage(null,signal),(e:unknown)=>e instanceof SourceError&&e.code==='rate_limited'&&e.retryAfterMs===12000);
  await assert.rejects(adapter.readPage(null,signal),hasCode('read_failed',false));
  assert.equal((await adapter.readPage(null,signal)).items.length,1);
  const controller=new AbortController();
  const aborting=new ConfluenceMetadata(scope,{readPageMetadata:async()=>{controller.abort();return ok([meta]);}},()=>NOW);
  await assert.rejects(aborting.readPage(null,controller.signal),{name:'AbortError'});
  await assert.rejects(adapter.readPage(null,controller.signal),{name:'AbortError'});
  assert.equal(attempts,3);
});
