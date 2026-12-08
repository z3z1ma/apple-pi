import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { runSlackShadow, type SlackShadowConfig } from '../examples/activity/slack-shadow.ts';
import { runConfluenceShadow, type ConfluenceShadowConfig } from '../examples/activity/confluence-shadow.ts';
const start=Date.parse('2026-01-01T00:00:01.000Z');
const common={initialCutoff:'2026-01-01T00:00:00.000Z',approvedUntil:'2026-01-01T00:10:00.000Z',mode:'list' as const,policyVersion:'v1',timeoutMs:1000,pageSize:10};
const slack:SlackShadowConfig={...common,sourceKey:'slack',approval:'slack-public-history-shadow',workspaceId:'TDEMO',channelIds:['CONE'],directUserId:'UDEMO'};
const conf:ConfluenceShadowConfig={...common,sourceKey:'conf',approval:'confluence-metadata-shadow',tenantId:'demo',origin:'https://conf.example.invalid',spaceIds:['42'],overlapMs:1000};
const authorization='Bearer synthetic-credential';
const signal=new AbortController().signal;
const info={id:'CONE',is_channel:true,is_private:false,is_im:false,is_mpim:false,is_member:true,is_shared:false,is_ext_shared:false,is_org_shared:false,is_pending_ext_shared:false,context_team_id:'TDEMO'};
const history={ok:true,messages:[{type:'message',ts:'1767225600.000000',user:'UAUTHOR',text:'Synthetic <@UDEMO>'}],has_more:false,response_metadata:{next_cursor:''}};
const metadata={results:[{id:'1',spaceId:'42',status:'current',title:'Synthetic page',version:{number:1,createdAt:common.initialCutoff},body:'discard me'}],_links:{}};
function slackFetch(historyResponse:()=>Response=()=>Response.json(history)) {
  const calls:string[]=[];
  const f:typeof fetch=async(input,init)=>{const url=new URL(String(input));calls.push(url.pathname);assert.equal(url.origin,'https://slack.com');assert.equal(new Headers(init?.headers).get('Authorization'),authorization);
    if(url.pathname==='/api/auth.test') return Response.json({ok:true,team_id:'TDEMO'});
    if(url.pathname==='/api/conversations.info') return Response.json({ok:true,channel:info});
    assert.equal(url.pathname,'/api/conversations.history');return historyResponse();};
  return {calls,f};
}
const runS=(inbox:Inbox,f:typeof fetch,c=slack,s=signal,clock=()=>start)=>runSlackShadow(inbox,c,authorization,f,s,clock);
const runC=(inbox:Inbox,f:typeof fetch,c=conf,s=signal,clock=()=>start)=>runConfluenceShadow(inbox,c,authorization,f,s,clock);
test('Slack one-shot commits public history passively; repeated windows never duplicate or activate direct mentions',async()=>{
  const inbox=new Inbox(':memory:');const {calls,f}=slackFetch();
  try {
    assert.deepEqual(await runS(inbox,f),{status:'committed',inserted:1});
    assert.deepEqual(calls,['/api/auth.test','/api/conversations.info','/api/conversations.history','/api/conversations.info']);
    assert.deepEqual(await runS(inbox,f),{status:'committed',inserted:0});
    assert.equal(inbox.getSource('slack')?.cursor_version,2);assert.deepEqual(inbox.listPending(),[]);
    const [item]=inbox.getConversation('slack','TDEMO:CONE:1767225600.000000');assert.equal(item.direct,1);assert.equal(item.eligible,0);assert.equal(item.excerpt,'Synthetic <@UDEMO>');
    await assert.rejects(runS(inbox,f,{...slack,channelIds:['CTWO']}),/source_config_changed/);assert.equal(calls.length,4);
    assert.doesNotMatch(JSON.stringify([item,inbox.getSource('slack')]),/synthetic-credential/);
  } finally {inbox.close();}
});
test('Confluence one-shot commits metadata only; overlap dedupes and origin drift is refused',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;
  const f:typeof fetch=async(input,init)=>{calls++;const url=new URL(String(input));assert.equal(url.origin,conf.origin);assert.equal(url.pathname,'/wiki/api/v2/pages');assert.equal(init?.method,'GET');assert.equal(url.searchParams.has('body-format'),false);return Response.json(metadata);};
  try {
    assert.deepEqual(await runC(inbox,f),{status:'committed',inserted:1});assert.deepEqual(await runC(inbox,f),{status:'committed',inserted:0});
    assert.equal(inbox.getSource('conf')?.cursor_version,2);assert.deepEqual(inbox.listPending(),[]);
    const [item]=inbox.getConversation('conf','confluence:demo:1');assert.equal(item.title,'Synthetic page');assert.equal(item.excerpt,'');assert.equal(item.eligible,0);
    assert.doesNotMatch(JSON.stringify([item,inbox.getSource('conf')]),/discard me|synthetic-credential/);
    await assert.rejects(runC(inbox,f,{...conf,origin:'https://other.invalid'}),/source_config_changed/);assert.equal(calls,2);
  } finally {inbox.close();}
});
test('passive runners reject invalid approvals, scope, mode and expired windows without calls or registration',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;const f:typeof fetch=async()=>{calls++;throw Error('unexpected');};
  try {
    for(const mode of ['all','direct','off'] as const) for(const adapter of ['slack-shadow','confluence-shadow'] as const)
      assert.throws(()=>inbox.registerSource({...common,sourceKey:'invalid',adapter,scopeFingerprint:'test',mode}),/invalid_config/);
    for(const patch of [{approval:'wrong'},{mode:'all'},{approvedUntil:common.initialCutoff},{timeoutMs:30001},{channelIds:['CONE','CTWO']},{pageSize:16}])
      await assert.rejects(runS(inbox,f,{...slack,...patch} as SlackShadowConfig),/invalid_slack_shadow_config/);
    for(const patch of [{approval:'wrong'},{mode:'direct'},{approvedUntil:common.initialCutoff},{timeoutMs:30001}])
      await assert.rejects(runC(inbox,f,{...conf,...patch} as ConfluenceShadowConfig),/invalid_confluence_shadow_config/);
    assert.equal(calls,0);assert.deepEqual(inbox.status().sources,[]);
  } finally {inbox.close();}
});
test('incomplete windows hold with no items or cursor; retryable failures respect backoff and sanitize transport errors',async()=>{
  const inbox=new Inbox(':memory:');const {calls,f}=slackFetch(()=>Response.json({...history,has_more:true,response_metadata:{next_cursor:'private-cursor'}}));
  try {
    assert.deepEqual(await runS(inbox,f),{status:'failed',code:'slack_shadow_incomplete'});assert.deepEqual(await runS(inbox,f),{status:'held'});assert.equal(calls.length,4);
    assert.deepEqual(await runC(inbox,async()=>Response.json({...metadata,_links:{next:'https://secret.invalid'}})),{status:'failed',code:'forbidden'});
    assert.deepEqual(await runC(inbox,async()=>{throw Error('unexpected');}),{status:'held'});
    assert.equal(inbox.status().counts?.total,0);assert.equal(inbox.getSource('slack')?.cursor,null);assert.equal(inbox.getSource('conf')?.cursor,null);
    assert.doesNotMatch(JSON.stringify(inbox.status()),/private-cursor|secret.invalid/);
    assert.deepEqual(await runC(inbox,async()=>{throw Error('secret credential');},{...conf,sourceKey:'retry'}),{status:'failed',code:'unavailable'});
    assert.deepEqual(await runC(inbox,async()=>{throw Error('unexpected');},{...conf,sourceKey:'retry'}),{status:'held'});
    assert.equal(inbox.getSource('retry')?.retry_at,new Date(start+60000).toISOString());
  } finally {inbox.close();}
});
test('cancelled or timed-out runners cannot advance cursors even against an unresponsive transport',async()=>{
  const inbox=new Inbox(':memory:');const controller=new AbortController();controller.abort();let calls=0;
  const f:typeof fetch=async()=>{calls++;return new Promise<Response>(()=>{});};
  try {
    assert.deepEqual(await runS(inbox,f,slack,controller.signal),{status:'cancelled'});assert.deepEqual(await runC(inbox,f,conf,controller.signal),{status:'cancelled'});
    assert.equal(calls,0);assert.deepEqual(inbox.status().sources,[]);
    assert.deepEqual(await runS(inbox,f,{...slack,timeoutMs:10}),{status:'failed',code:'slack_shadow_timeout'});
    assert.deepEqual(await runC(inbox,f,{...conf,timeoutMs:10}),{status:'failed',code:'confluence_shadow_timeout'});
    assert.equal(calls,2);assert.equal(inbox.getSource('slack')?.cursor,null);assert.equal(inbox.getSource('conf')?.cursor,null);
  } finally {inbox.close();}
});
