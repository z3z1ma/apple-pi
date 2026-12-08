import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { Inbox } from '../examples/activity/inbox.ts';
import { parseApprovedPassiveServiceConfig, runPassiveService, type PassiveServiceConfig } from '../examples/activity/passive-service.ts';
const start=Date.parse('2026-01-01T00:01:00.000Z');
const iso=(ms:number)=>new Date(ms).toISOString();
const base={sourceKey:'source',mode:'list' as const,policyVersion:'v1',initialCutoff:iso(start-60000),approvedUntil:iso(start+180000),
  timeoutMs:1000,intervalMs:60000,inboxPath:'/private/synthetic.sqlite',pageSize:10};
const confluence={...base,approval:'confluence-metadata-shadow' as const,tenantId:'demo',origin:'https://conf.example.invalid',spaceIds:['42'],overlapMs:1000,authorizationEnv:'CONFLUENCE_SHADOW_AUTHORIZATION'};
const github={...base,approval:'github-notification-shadow' as const,organization:'Acme',repositories:['Acme/plan'],authorizationEnv:'GITHUB_SHADOW_AUTHORIZATION'};
const auth='Bearer synthetic-credential';
function clock() {
  let time=start;
  const waits:number[]=[];
  return {waits,now:()=>time,sleep:async(ms:number)=>{waits.push(ms);time+=ms;}};
}
const run=(inbox:Inbox,c:PassiveServiceConfig,f:typeof fetch,clk=clock(),signal=new AbortController().signal)=>runPassiveService(inbox,c,auth,f,signal,clk);
function pin(raw:unknown){const bytes=Buffer.from(JSON.stringify(raw));return {bytes,digest:createHash('sha256').update(bytes).digest('hex')};}
test('exact pinned config, provider fields and immutable scope',()=>{
  for(const cfg of [confluence,github]){
    const {bytes,digest}=pin(cfg);
    const approved=parseApprovedPassiveServiceConfig(bytes,digest);
    assert.deepEqual(approved,cfg);assert.ok(Object.isFrozen(approved));
    assert.ok(Object.isFrozen(approved.approval==='confluence-metadata-shadow'?approved.spaceIds:approved.repositories));
    assert.throws(()=>parseApprovedPassiveServiceConfig(Buffer.concat([bytes,Buffer.from(' ')]),digest),/invalid_passive_service_config/);
    for(const patch of [{intervalMs:59999},{intervalMs:300001},{mode:'direct'},{approvedUntil:'tomorrow'},
      {inboxPath:'relative.sqlite'},{authorizationEnv:'OTHER_TOKEN'},{authorization:auth},{approval:'unknown'}]){
      const {bytes,digest}=pin({...cfg,...patch});assert.throws(()=>parseApprovedPassiveServiceConfig(bytes,digest),/invalid_passive_service_config/);
    }
  }
});
test('Confluence recurring windows deduplicate, remain passive and stop at expiry; config mutation cannot change scope',async()=>{
  const inbox=new Inbox(':memory:');const clk=clock();let calls=0;
  const cfg={...confluence,spaceIds:['42']};
  const f:typeof fetch=async(input,init)=>{
    calls++;const url=new URL(String(input));assert.equal(url.origin,confluence.origin);assert.equal(init?.method,'GET');assert.equal(new Headers(init?.headers).get('Authorization'),auth);
    cfg.spaceIds[0]='99';cfg.approvedUntil=iso(start+9999999);cfg.origin='https://other.invalid';
    return Response.json({results:[{id:'1',spaceId:'42',status:'current',title:'Synthetic page',version:{number:1,createdAt:base.initialCutoff},body:'discard me'}],_links:{}});
  };
  try{
    await run(inbox,cfg,f,clk);assert.equal(calls,3);assert.deepEqual(clk.waits,[60000,60000]);
    assert.equal(inbox.getSource(base.sourceKey)?.cursor_version,3);assert.deepEqual(inbox.listPending(),[]);
    const [item]=inbox.getConversation(base.sourceKey,'confluence:demo:1');assert.equal(item.title,'Synthetic page');assert.equal(item.eligible,0);assert.equal(item.excerpt,'');
    assert.doesNotMatch(JSON.stringify([item,inbox.status()]),/discard me|synthetic-credential/);
  }finally{inbox.close();}
});
test('GitHub recurring reads commit only passive ordinary collaboration titles',async()=>{
  const inbox=new Inbox(':memory:');const clk=clock();let calls=0;
  const f:typeof fetch=async(input,init)=>{
    calls++;const url=new URL(String(input));assert.equal(url.origin,'https://api.github.com');assert.equal(url.pathname,'/repos/acme/plan/notifications');assert.equal(init?.method,'GET');
    return Response.json([{id:'42',updated_at:'2026-01-01T00:00:30Z',repository:{full_name:'acme/plan'},subject:{type:'Issue',title:'Meeting agenda',url:'https://example.invalid/private'},reason:'mention'}]);
  };
  try{
    // Fake server returns rows only in first window, respecting the adapter time bounds.
    await run(inbox,github,async(i,n)=>calls===0?f(i,n):(calls++,Response.json([])),clk);
    assert.equal(calls,3);assert.deepEqual(clk.waits,[60000,60000]);assert.equal(inbox.getSource(base.sourceKey)?.cursor_version,3);
    const [row]=inbox.getConversation(base.sourceKey,'acme/plan:42');assert.equal(row.direct,1);assert.equal(row.eligible,0);assert.equal(row.url,null);assert.deepEqual(inbox.listPending(),[]);
  }finally{inbox.close();}
});
test('durable rate-limit retry time survives startup; exponential backoff and success reset cadence',async()=>{
  const inbox=new Inbox(':memory:');const clk=clock();const c={...github,approvedUntil:iso(start+900000)};let calls=0;
  const f:typeof fetch=async()=>++calls<=2?new Response('secret',{status:429,headers:{'Retry-After':'180'}}):Response.json([]);
  const stop=new AbortController();
  try{
    await run(inbox,c,async()=>new Response('secret',{status:429,headers:{'Retry-After':'180'}}),{...clk,sleep:async()=>stop.abort()},stop.signal);
    assert.equal(inbox.getSource(base.sourceKey)?.retry_at,iso(start+180000));
    await run(inbox,c,f,clk);
    assert.deepEqual(clk.waits,[180000,240000,300000,60000,60000]);
    assert.equal(calls,5);assert.equal(inbox.getSource(base.sourceKey)?.consecutive_errors,0);
  }finally{inbox.close();}
});
test('permanent hold, timeout, expired slot and cancellation never retry or commit',async()=>{
  for(const cfg of [confluence,github]){
    const inbox=new Inbox(':memory:');const clk=clock();let calls=0;
    const f:typeof fetch=async()=>{calls++;return new Response('private',{status:401});};
    try{
      await run(inbox,{...cfg,approvedUntil:iso(start+cfg.timeoutMs)},f,clk);assert.equal(calls,0);
      const stop=new AbortController();stop.abort();await run(inbox,cfg,f,clk,stop.signal);assert.equal(calls,0);
      await run(inbox,cfg,f,clk);await run(inbox,cfg,f,clk);assert.equal(calls,1);assert.deepEqual(clk.waits,[]);
      assert.equal(inbox.getSource(base.sourceKey)?.retry_at,null);
      await run(inbox,{...cfg,sourceKey:'timeout',timeoutMs:10},async()=>{calls++;return new Promise<Response>(()=>{});},clk);
      assert.equal(calls,2);assert.deepEqual(clk.waits,[]);assert.match(inbox.getSource('timeout')?.error_code??'',/_timeout$/);
      assert.equal(inbox.status().counts?.total,0);
    }finally{inbox.close();}
  }
});
test('abort during sleep does not start another acquisition',async()=>{
  const inbox=new Inbox(':memory:');const ctl=new AbortController();let calls=0;
  try{
    await run(inbox,github,async()=>{calls++;return Response.json([]);},{...clock(),sleep:async()=>{ctl.abort();throw Error('cancelled');}},ctl.signal);
    assert.equal(calls,1);
  }finally{inbox.close();}
});
test('source drift throws before reads and CAS conflict is terminal',async()=>{
  const inbox=new Inbox(':memory:');const clk=clock();let calls=0;
  try{
    await run(inbox,{...confluence,approvedUntil:iso(start+2000)},async()=>Response.json({results:[],_links:{}}),clk);
    await assert.rejects(run(inbox,{...confluence,spaceIds:['43']},async()=>{calls++;return Response.json({});},clk),/source_config_changed/);
    assert.equal(calls,0);
    await run(inbox,confluence,async()=>{
      calls++;const existing=inbox.getSource(base.sourceKey)!;
      inbox.commitPage(base.sourceKey,existing.cursor_version,{items:[],nextCursor:existing.cursor!,more:false});
      return Response.json({results:[],_links:{}});
    },clk);
    assert.equal(calls,1);assert.deepEqual(clk.waits,[]);assert.equal(inbox.getSource(base.sourceKey)?.cursor_version,2);
  }finally{inbox.close();}
});
