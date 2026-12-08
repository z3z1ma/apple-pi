import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SlackWebReadClient } from '../examples/activity/providers/slack-read-client.ts';
import { SlackAdapter } from '../examples/activity/providers/slack.ts';
import { SourceError } from '../examples/activity/adapter.ts';
const config={workspaceId:'TROOM',channelIds:['CONE'],authorization:'Bearer synthetic-only'};
const req={workspaceId:'TROOM',channelId:'CONE',oldestExclusive:'1767225599.999999',latestInclusive:'1767225601.000000',cursor:null,limit:100};
const signal=new AbortController().signal;
const metadata={id:'CONE',is_channel:true,is_private:false,is_im:false,is_mpim:false,is_member:true,is_shared:false,is_ext_shared:false,is_org_shared:false,is_pending_ext_shared:false,context_team_id:'TROOM'};
const message={type:'message',ts:'1767225600.000000',user:'UAUTHOR',text:'Hello'};
const page={ok:true,messages:[message],has_more:false,response_metadata:{next_cursor:''}};
const json=(v:unknown)=>new Response(JSON.stringify(v));
const error=(code:string,permanent=true)=>(e:unknown)=>e instanceof SourceError && e.code===code && e.permanent===permanent;
function mock(history:()=>Response=()=>json(page), info:(n:number)=>unknown=()=>metadata, auth:unknown={ok:true,team_id:'TROOM'}) {
  const calls: URL[]=[]; let count=0;
  const fetchImpl:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));calls.push(url);
    assert.equal(url.origin,'https://slack.com');assert.equal(init?.method,url.pathname==='/api/auth.test'?'POST':'GET');assert.equal(init?.redirect,'error');assert.equal(init?.credentials,'omit');
    assert.equal(new Headers(init?.headers).get('authorization'),config.authorization);assert.equal(init?.signal,signal);
    if(url.pathname==='/api/auth.test') return json(auth);
    if(url.pathname==='/api/conversations.info') { assert.equal(url.searchParams.get('channel'),'CONE'); return json({ok:true,channel:info(++count)}); }
    assert.equal(url.pathname,'/api/conversations.history');return history();
  };
  return {client:new SlackWebReadClient(config,fetchImpl),calls};
}
test('Slack injected client verifies workspace and channel, maps inclusive microsecond bounds and opaque pagination',async()=>{
  const {client,calls}=mock(()=>json({...page,has_more:true,response_metadata:{next_cursor:'opaque+/='},messages:[message,{...message,subtype:'bot_message'},{...message,ts:'1767225600.000001',thread_ts:message.ts}]}));
  const result=await client.readHistory(req,signal);
  assert.deepEqual(result,{workspaceId:'TROOM',channelId:'CONE',publicChannel:true,messages:[message],nextCursor:'opaque+/='});
  assert.deepEqual(calls.map(c=>c.pathname),['/api/auth.test','/api/conversations.info','/api/conversations.history','/api/conversations.info']);
  assert.deepEqual(Object.fromEntries(calls[2]!.searchParams),{channel:'CONE',oldest:'1767225600.000000',latest:req.latestInclusive,inclusive:'true',limit:'15'});
  await assert.rejects(client.readHistory({...req,cursor:'opaque+/='},signal),error('cursor_gap'));
  assert.equal(calls[6]!.searchParams.get('cursor'),'opaque+/=');
});
test('Slack injected client integrates with semantic adapter',async()=>{
  const {client}=mock();const adapter=new SlackAdapter(client,{workspaceId:'TROOM',channelIds:['CONE'],initialCutoff:'2026-01-01T00:00:00Z'},()=>1767225601000);
  const result=await adapter.readPage(null,signal);assert.equal(result.items[0]!.eventId,'TROOM:CONE:1767225600.000000');assert.equal(result.more,false);
});
test('Slack injected client denies scope before collecting history',async()=>{
  const {client,calls}=mock();for(const r of [{...req,workspaceId:'TOTHER'},{...req,channelId:'COTHER'},{...req,oldestExclusive:req.latestInclusive}]) await assert.rejects(client.readHistory(r,signal),error('forbidden'));
  assert.equal(calls.length,0);
  for(const patch of [{is_private:true},{is_shared:true},{is_channel:false},{is_member:false},{is_org_shared:true},{context_team_id:'TOTHER'},{is_private:undefined}]) {
    const {client,calls}=mock(undefined,()=>({...metadata,...patch}));await assert.rejects(client.readHistory(req,signal),error('forbidden'));assert.equal(calls.length,2);
  }
  const wrong=mock(undefined,undefined,{ok:true,team_id:'TOTHER'});await assert.rejects(wrong.client.readHistory(req,signal),error('forbidden'));assert.equal(wrong.calls.length,1);
  await assert.rejects(mock(undefined,n=>({...metadata,is_private:n===2})).client.readHistory(req,signal),error('forbidden'));
});
test('Slack injected client rejects untranslatable pages and sanitizes errors',async()=>{
  for(const patch of [{has_more:true},{has_more:undefined},{response_metadata:{next_cursor:null}}]) await assert.rejects(mock(()=>json({...page,...patch})).client.readHistory(req,signal),error('cursor_gap'));
  await assert.rejects(mock(()=>json({...page,messages:[{...message,ts:req.oldestExclusive}]})).client.readHistory(req,signal),error('forbidden'));
  await assert.rejects(mock(()=>json({ok:false,error:'invalid_auth'})).client.readHistory(req,signal),error('unauthorized'));
  await assert.rejects(mock(()=>new Response('',{status:429,headers:{'Retry-After':'60'}})).client.readHistory(req,signal),e=>error('rate_limited',false)(e)&&(e as SourceError).retryAfterMs===60000);
  await assert.rejects(mock(()=>new Response('x'.repeat(1048577))).client.readHistory(req,signal),error('read_failed',false));
  const client=new SlackWebReadClient(config,async()=>{throw new Error('secret synthetic credential');});await assert.rejects(client.readHistory(req,signal),error('read_failed',false));
  const abort=new AbortController();abort.abort();await assert.rejects(client.readHistory(req,abort.signal),{name:'AbortError'});
});
