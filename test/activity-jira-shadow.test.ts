import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { runJiraShadow, type JiraShadowConfig } from '../examples/activity/jira-shadow.ts';
const start=Date.parse('2025-01-01T12:31:00.000Z');
const config:JiraShadowConfig={approval:'jira-metadata-shadow',approvedUntil:'2025-01-01T13:00:00.000Z',origin:'https://jira.example.invalid',jqlTimezone:'America/Los_Angeles',tenantId:'demo',projectIds:['100'],initialCutoff:'2025-01-01T12:30:00.000Z',overlapMs:60000,maxLookbackMs:120000,pageSize:10,sourceKey:'shadow',mode:'list',policyVersion:'demo-v1',timeoutMs:100};
const auth='Bearer syntheticSecret';
const signal=new AbortController().signal;
const row={id:'1',key:'TEST-1',fields:{project:{id:'100'},updated:'2025-01-01T12:30:10.000Z',summary:'synthetic',status:{name:'Done'},assignee:null,description:'discard this'}};
function run(inbox:Inbox, f:typeof fetch, c=config, s=signal) {return runJiraShadow(inbox,c,auth,f,s,()=>start);}
test('explicit Jira shadow acquisition commits passive metadata; replay dedupes and config drift fails closed',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;
  try {
    const f:typeof fetch=async (url,init)=>{calls++;assert.equal(url,config.origin+'/rest/api/3/search/jql');assert.equal(new Headers(init?.headers).get('authorization'),auth);assert.equal(JSON.parse(String(init?.body)).jql,'project in (100) AND updated >= "2025-01-01 04:30" AND updated < "2025-01-01 04:31" ORDER BY updated ASC');return Response.json({isLast:true,issues:[row]});};
    assert.deepEqual(await run(inbox,f),{status:'committed',inserted:1});
    assert.deepEqual(await run(inbox,f),{status:'committed',inserted:0});
    assert.equal(inbox.getSource('shadow')?.cursor_version,2);
    assert.deepEqual(inbox.listPending(),[]);
    assert.equal(inbox.status().counts?.passive,1);
    assert.equal(inbox.getConversation('shadow','demo:1')[0].title,'TEST-1: synthetic');
    assert.doesNotMatch(JSON.stringify([inbox.getSource('shadow'),inbox.getConversation('shadow','demo:1')]),/syntheticSecret|discard this/);
    await assert.rejects(run(inbox,f,{...config,origin:'https://other.example.invalid'}),/source_config_changed/);
    await assert.rejects(run(inbox,f,{...config,jqlTimezone:'UTC'}),/source_config_changed/);
    assert.equal(calls,2);
  } finally {inbox.close();}
});
test('Jira shadow refuses unapproved, expired or active configuration before acquisition',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;const f:typeof fetch=async()=>{calls++;return Response.json({isLast:true,issues:[]});};
  try {
    for(const bad of [{approval:'missing'},{approvedUntil:new Date(start).toISOString()},{mode:'direct'},{mode:'all'},{timeoutMs:30001},{pageSize:101}]) await assert.rejects(run(inbox,f,{...config,...bad} as JiraShadowConfig),/invalid_jira_shadow_config/);
    for(const mode of ['all','direct','off'] as const) assert.throws(()=>inbox.registerSource({sourceKey:'shadow',adapter:'jira-shadow',scopeFingerprint:'example',initialCutoff:config.initialCutoff,mode,policyVersion:'1'}),/invalid_config/);
    await assert.rejects(run(inbox,f,{...config,jqlTimezone:'invalid'}),/invalid_jira_read_config/);
    assert.equal(calls,0);assert.equal(inbox.getSource('shadow'),undefined);
  } finally {inbox.close();}
});
test('Jira shadow incomplete result holds without item or cursor progress',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;
  try {
    const f:typeof fetch=async()=>{calls++;return Response.json({isLast:false,nextPageToken:'private-token',issues:[row]});};
    assert.deepEqual(await run(inbox,f),{status:'failed',code:'jira_denied'});
    assert.equal(inbox.getSource('shadow')?.cursor,null);assert.equal(inbox.status().counts?.total,0);
    assert.deepEqual(await run(inbox,f),{status:'held'});assert.equal(calls,1);
    assert.doesNotMatch(JSON.stringify(inbox.status()),/private-token/);
  } finally {inbox.close();}
});
test('Jira shadow timeout bounds unresponsive transport and does not advance; cancellation does not register',async()=>{
  const inbox=new Inbox(':memory:');const controller=new AbortController();controller.abort(new Error('secret'));
  let calls=0;const f:typeof fetch=async()=>{calls++;return new Promise<Response>(()=>{});};
  try {
    assert.deepEqual(await run(inbox,f,config,controller.signal),{status:'cancelled'});
    assert.equal(inbox.getSource('shadow'),undefined);assert.equal(calls,0);
    assert.deepEqual(await run(inbox,f,{...config,timeoutMs:10}),{status:'failed',code:'jira_shadow_timeout'});
    assert.equal(inbox.getSource('shadow')?.cursor,null);assert.equal(calls,1);
    assert.deepEqual(await run(inbox,f),{status:'held'});
  } finally {inbox.close();}
});
