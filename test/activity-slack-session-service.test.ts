import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { writeSlackSession } from '../examples/activity/slack-session.ts';
import { parseApprovedSlackSessionServiceConfig, runSlackSessionService, type SlackSessionServiceConfig } from '../examples/activity/slack-session-service.ts';
import { tempDir } from './harness.ts';

const start=Date.parse('2026-01-01T00:01:00.000Z');
const at=(ms:number)=>new Date(start+ms).toISOString();
const session={version:1 as const, workspaceId:'TDEMO', token:'xoxc-synthetic-token-value', cookie:'xoxd-synthetic-cookie-value', capturedAt:at(-60000)};
const base:SlackSessionServiceConfig={approval:'slack-session-history-shadow',sourceKey:'slack-session',policyVersion:'v1',mode:'list',initialCutoff:at(-60000),approvedUntil:at(600000),timeoutMs:1000,workspaceId:'TDEMO',channelIds:['CONE'],pageSize:10,inboxPath:'/private/inbox.sqlite',sessionPath:'/private/session.json',browserProfilePath:'/private/profile',intervalMs:60000};
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
function fixture(){
  const config={...base,sessionPath:join(tempDir('slack-session-service-'),'session.json')};
  writeSlackSession(session,config.sessionPath);
  return config;
}
function clock(onSleep?:(ms:number)=>void){let t=start;const waits:number[]=[];return {waits,now:()=>t,sleep:async(ms:number)=>{waits.push(ms);t+=ms;onSleep?.(ms);}};}
const info={id:'CONE',is_channel:true,is_private:false,is_im:false,is_mpim:false,is_member:true,is_shared:false,is_ext_shared:false,is_org_shared:false,is_pending_ext_shared:false,context_team_id:'TDEMO'};
function browser(config:SlackSessionServiceConfig, f:typeof fetch){
  let opens=0, closes=0;
  return {get opens(){return opens;},get closes(){return closes;},open:async(path:string,profile:string)=>{
    assert.equal(path,config.sessionPath);assert.equal(profile,config.browserProfilePath);assert.equal(opens,closes);opens++;
    return Object.assign(f,{close:async()=>{closes++;}});
  }};
}

test('strict pinned immutable configuration, no credential fields or implicit paths',()=>{
  const bytes=Buffer.from(JSON.stringify(base));
  const actual=parseApprovedSlackSessionServiceConfig(bytes,digest(bytes));
  assert.deepEqual(actual,base);assert(Object.isFrozen(actual));assert(Object.isFrozen(actual.channelIds));
  assert.throws(()=>parseApprovedSlackSessionServiceConfig(Buffer.concat([bytes,Buffer.from('\n')]),digest(bytes)),/invalid_slack_session_service_config/);
  for(const bad of [{...base,token:session.token},{...base,mode:'all'},{...base,sessionPath:'relative'},{...base,browserProfilePath:''},{...base,channelIds:['CONE','CTWO']},{...base,intervalMs:59999},{...base,intervalMs:300001},{...base,pageSize:16},{...base,approvedUntil:'2026-01-01'}]){
    const b=Buffer.from(JSON.stringify(bad));assert.throws(()=>parseApprovedSlackSessionServiceConfig(b,digest(b)),/invalid_slack_session_service_config/);
  }
});
test('serial recurrence snapshots config, closes each browser, commits list-only and expires',async()=>{
  const c={...fixture(),channelIds:['CONE'],approvedUntil:at(150000)};const inbox=new Inbox(':memory:');
  let histories=0;
  const b=browser({...c},async(input,init)=>{
    const url=new URL(String(input));assert.equal(url.searchParams.get('token'),session.token);assert.equal(new Headers(init?.headers).get('cookie'),`d=${session.cookie}`);
    if(url.pathname==='/api/auth.test')return Response.json({ok:true,team_id:'TDEMO'});
    assert.equal(url.searchParams.get('channel'),'CONE');
    if(url.pathname==='/api/conversations.info')return Response.json({ok:true,channel:info});
    assert.equal(url.pathname,'/api/conversations.history');histories++;
    return Response.json({ok:true,has_more:false,messages:histories===1?[{type:'message',ts:'1767225600.000000',text:'synthetic',user:'UFAKE'}]:[]});
  });
  const t=clock(()=>{assert.equal(b.opens,b.closes);c.channelIds[0]='CTWO';c.approvedUntil=at(999999);c.sessionPath='/wrong';});
  try{
    await runSlackSessionService(inbox,c,b.open,new AbortController().signal,t);
    assert.equal(b.opens,3);assert.equal(b.closes,3);assert.deepEqual(t.waits,[60000,60000]);assert.equal(histories,3);
    assert.equal(inbox.getSource(base.sourceKey)?.cursor_version,3);assert.equal(inbox.status().counts?.passive,1);assert.deepEqual(inbox.listPending(),[]);
    assert.doesNotMatch(JSON.stringify(inbox.status()),/xoxc-|xoxd-/);
  }finally{inbox.close();}
});
test('exponential backoff honors retry-after, recovers and cancels without another browser',async()=>{
  const c=fixture(), inbox=new Inbox(':memory:'), stop=new AbortController();let attempts=0;
  const b=browser(c,async(input)=>{
    switch(new URL(String(input)).pathname){
      case '/api/auth.test':attempts++;if(attempts===1)return new Response(null,{status:429,headers:{'retry-after':'180'}});if(attempts===2)return new Response(null,{status:503});return Response.json({ok:true,team_id:'TDEMO'});
      case '/api/conversations.info':return Response.json({ok:true,channel:info});
      default:return Response.json({ok:true,has_more:false,messages:[]});
    }
  });
  const t=clock(()=>{if(attempts===3)stop.abort();});
  try {await runSlackSessionService(inbox,c,b.open,stop.signal,t);assert.deepEqual(t.waits,[180000,240000,60000]);assert.equal(b.opens,3);assert.equal(b.closes,3);assert.equal(inbox.getSource(base.sourceKey)?.error_code,null);}finally{inbox.close();}
});
test('expiry, permanent hold and mismatched session never open a browser',async()=>{
  const c=fixture(), inbox=new Inbox(':memory:');const b=browser(c,async()=>new Response(null,{status:401}));const t=clock();
  const run=(cfg=c)=>runSlackSessionService(inbox,cfg,b.open,new AbortController().signal,t);
  try{await run({...c,approvedUntil:at(c.timeoutMs),sessionPath:'/absent'});assert.equal(b.opens,0);await assert.rejects(run({...c,workspaceId:'TOTHER'}));assert.equal(b.opens,0);await run();await run();assert.equal(b.opens,1);assert.equal(b.closes,1);assert.equal(inbox.getSource(base.sourceKey)?.retry_at,null);assert.deepEqual(t.waits,[]);}finally{inbox.close();}
});
test('timeout closes browser and stops; late launch never sends API request',async()=>{
  for(const late of [false,true]){
    const c={...fixture(),timeoutMs:10};const inbox=new Inbox(':memory:');let opens=0,closes=0,calls=0;
    const f=Object.assign(async()=>{calls++;return new Promise<Response>(()=>{});},{close:async()=>{closes++;}});
    try{await runSlackSessionService(inbox,c,async()=>{opens++;if(late)await new Promise(r=>setTimeout(r,30));return f;},new AbortController().signal,clock());assert.equal(opens,1);assert.equal(closes,1);assert.equal(calls,late?0:1);assert.equal(inbox.getSource(base.sourceKey)?.error_code,'slack_shadow_timeout');}finally{inbox.close();}
  }
});
