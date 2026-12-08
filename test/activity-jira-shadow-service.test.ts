import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { parseApprovedJiraShadowServiceConfig, runJiraShadowService, type JiraShadowServiceConfig } from '../examples/activity/jira-shadow-service.ts';

const start=Date.parse('2025-01-01T12:31:00.000Z');
const config:JiraShadowServiceConfig={approval:'jira-metadata-shadow',approvedUntil:new Date(start+600000).toISOString(),origin:'https://jira.example.invalid',jqlTimezone:'UTC',tenantId:'fake',projectIds:['100'],initialCutoff:new Date(start-60000).toISOString(),overlapMs:60000,maxLookbackMs:900000,pageSize:10,sourceKey:'shadow',mode:'list',policyVersion:'fake-v1',timeoutMs:100,inboxPath:'/private/example.sqlite',intervalMs:60000,authorizationEnv:'JIRA_TEST_AUTH'};
const authorization='Bearer fakeSecret';
const row={id:'1',key:'FAKE-1',fields:{project:{id:'100'},updated:new Date(start-10000).toISOString(),summary:'fake metadata',status:{name:'Done'},assignee:null}};
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
function fakeClock(onSleep?:(wait:number)=>void) {
  let t=start;const waits:number[]=[];
  return {waits,now:()=>t,sleep:async(ms:number)=>{waits.push(ms);t+=ms;onSleep?.(ms);}};
}
test('service approves exact immutable config bytes; rejects changes, secrets and unsafe cadence',()=>{
  const bytes=Buffer.from(JSON.stringify(config));
  const good=parseApprovedJiraShadowServiceConfig(bytes,digest(bytes));
  assert.deepEqual(good,config);assert(Object.isFrozen(good));assert(Object.isFrozen(good.projectIds));
  assert.throws(()=>parseApprovedJiraShadowServiceConfig(Buffer.concat([bytes,Buffer.from('\n')]),digest(bytes)),/invalid_jira_shadow_service_config/);
  for(const bad of [{...config,authorization},{...config,mode:'all'},{...config,intervalMs:59999},{...config,intervalMs:300001},{...config,authorizationEnv:'PATH'},{...config,inboxPath:'relative.sqlite'},{...config,approvedUntil:'2025-01-01'}]) {
    const b=Buffer.from(JSON.stringify(bad));assert.throws(()=>parseApprovedJiraShadowServiceConfig(b,digest(b)),/invalid_jira_shadow_service_config/);
  }
});
test('serial recurrence snapshots scope, commits passive metadata only, exits before another slot',async()=>{
  const inbox=new Inbox(':memory:');const c={...config,projectIds:['100'],approvedUntil:new Date(start+150000).toISOString()};
  const clock=fakeClock(()=>{c.projectIds[0]='200';c.origin='https://wrong.invalid';c.approvedUntil=new Date(start+900000).toISOString();});
  let calls=0;
  const f:typeof fetch=async(url,init)=>{calls++;assert.equal(url,config.origin+'/rest/api/3/search/jql');assert.equal(new Headers(init?.headers).get('authorization'),authorization);assert.match(JSON.parse(String(init?.body)).jql,/project in \(100\)/);return Response.json({isLast:true,issues:calls<=2?[row]:[]});};
  try {
    await runJiraShadowService(inbox,c,authorization,f,new AbortController().signal,clock);
    assert.equal(calls,3);assert.deepEqual(clock.waits,[60000,60000]);
    assert.equal(inbox.getSource('shadow')?.cursor_version,3);assert.equal(inbox.status().counts?.passive,1);assert.equal(inbox.status().counts?.decided,0);assert.deepEqual(inbox.listPending(),[]);
    assert.doesNotMatch(JSON.stringify(inbox.status()),/fakeSecret/);
  }finally{inbox.close();}
});
test('transient failures back off, honor longer Retry-After, recover and stop at cancellation',async()=>{
  const inbox=new Inbox(':memory:');const stop=new AbortController();let calls=0;
  const clock=fakeClock(()=>{if(calls===3)stop.abort();});
  const f:typeof fetch=async()=>{calls++;if(calls===1) return new Response(null,{status:429,headers:{'retry-after':'180'}});if(calls===2)return new Response(null,{status:503});return Response.json({isLast:true,issues:[]});};
  try {
    await runJiraShadowService(inbox,config,authorization,f,stop.signal,clock);
    assert.equal(calls,3);assert.deepEqual(clock.waits,[180000,240000,60000]);assert.equal(inbox.getSource('shadow')?.cursor_version,1);assert.equal(inbox.getSource('shadow')?.error_code,null);
  }finally{inbox.close();}
});
test('permanent hold, prior retry and expired approval do not generate new requests',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;const clock=fakeClock();
  const f:typeof fetch=async()=>{calls++;return new Response(null,{status:403});};
  const run=(c=config)=>runJiraShadowService(inbox,c,authorization,f,new AbortController().signal,clock);
  try {
    await run({...config,approvedUntil:new Date(start+100).toISOString()});assert.equal(calls,0);assert.equal(inbox.getSource('shadow'),undefined);
    await run();assert.equal(calls,1);assert.equal(inbox.getSource('shadow')?.retry_at,null);
    await run();assert.equal(calls,1);assert.deepEqual(clock.waits,[]);
    inbox.recordHealth('shadow',0,'jira_rate_limited',new Date(start+3600000).toISOString());
    await run();assert.equal(calls,1);assert.deepEqual(clock.waits,[]);
  }finally{inbox.close();}
});
test('unresponsive transport times out without another attempt',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;const clock=fakeClock();
  try {
    await runJiraShadowService(inbox,{...config,timeoutMs:10},authorization,async()=>{calls++;return new Promise<Response>(()=>{});},new AbortController().signal,clock);
    assert.equal(calls,1);assert.deepEqual(clock.waits,[]);assert.equal(inbox.getSource('shadow')?.error_code,'jira_shadow_timeout');assert.equal(inbox.getSource('shadow')?.cursor,null);
  }finally{inbox.close();}
});
