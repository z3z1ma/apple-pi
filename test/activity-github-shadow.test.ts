import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Inbox } from '../examples/activity/inbox.ts';
import { runGitHubShadow, type GitHubShadowConfig } from '../examples/activity/github-shadow.ts';
const c:GitHubShadowConfig={sourceKey:'github',mode:'list',policyVersion:'v1',initialCutoff:'2026-01-01T00:00:00.000Z',approvedUntil:'2026-01-02T01:00:00.000Z',timeoutMs:1000,organization:'Acme',repositories:['Acme/plan','Acme/design'],pageSize:2,approval:'github-notification-shadow'};
const start=Date.parse('2026-01-02T00:00:00.000Z');
const auth='Bearer synthetic-credential';
const signal=new AbortController().signal;
const run=(inbox:Inbox,f:typeof fetch,config=c,s=signal,now=()=>start)=>runGitHubShadow(inbox,config,auth,f,s,now);
function item(repo:string,id='42'){return {id,updated_at:'2026-01-01T01:00:00Z',repository:{full_name:repo},subject:{type:'Issue',title:'Meeting agenda',url:'https://example.invalid/private'},reason:'mention',extra:'discard-me'};}
function response(url:URL,data:unknown[],more=false){const next=new URL(url);next.searchParams.set('page',String(Number(url.searchParams.get('page'))+1));return Response.json(data,{headers:more?{link:`<${next.href}>; rel="next"`}:{}});}
test('complete multi-repository paginated window commits once, passive even for mentions',async()=>{
  const inbox=new Inbox(':memory:');const calls:string[]=[];
  const f:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));const repo=url.pathname.slice(7,-14);calls.push(repo+':'+url.searchParams.get('page'));
    assert.equal(url.origin,'https://api.github.com');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');assert.equal(new Headers(init?.headers).get('Authorization'),auth);
    assert.equal(url.searchParams.get('before'),'2026-01-02T00:00:00Z');
    if(calls.length===1) return response(url,[item(repo)],true);
    return response(url,[item(repo,calls.length===2?'43':'42')]);
  };
  try {
    assert.deepEqual(await run(inbox,f),{status:'committed',inserted:3});
    assert.deepEqual(calls,['acme/design:1','acme/design:2','acme/plan:1']);
    assert.equal(inbox.getSource('github')?.cursor_version,1);
    assert.deepEqual(await run(inbox,f,{...c,repositories:['acme/design','acme/plan']}),{status:'committed',inserted:0});
    assert.equal(calls.length,3);assert.deepEqual(inbox.listPending(),[]);
    const [row]=inbox.getConversation('github','acme/design:42');assert.equal(row.direct,1);assert.equal(row.eligible,0);assert.equal(row.url,null);
    assert.doesNotMatch(JSON.stringify([row,inbox.getSource('github')]),/private|discard-me|synthetic-credential/);
    await assert.rejects(run(inbox,f,{...c,repositories:['acme/plan']}),/source_config_changed/);assert.equal(calls.length,3);
  }finally{inbox.close();}
});
test('no partial items or cursor when continuation exceeds cap or a later repository fails',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;
  const f:typeof fetch=async(input)=>{calls++;const url=new URL(String(input));return response(url,[item('acme/design',String(calls))],true);};
  try {
    assert.deepEqual(await run(inbox,f),{status:'failed',code:'github_shadow_incomplete'});assert.equal(calls,10);
    assert.deepEqual(await run(inbox,f),{status:'held'});assert.equal(calls,10);
    const f2:typeof fetch=async(input)=>{const url=new URL(String(input));return url.pathname.includes('/design/')?response(url,[item('acme/design')]):Response.json({private:'secret'},{status:401});};
    assert.deepEqual(await run(inbox,f2,{...c,sourceKey:'later'}),{status:'failed',code:'unauthorized'});
    for(const key of ['github','later']) {assert.equal(inbox.getSource(key)?.cursor,null);assert.equal(inbox.getSource(key)?.cursor_version,0);}
    assert.equal(inbox.status().counts?.total,0);
  }finally{inbox.close();}
});
test('approval, expiry and passive mode enforced before reads; timeout and cancellation never commit',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;const f:typeof fetch=async()=>{calls++;return new Promise<Response>(()=>{});};
  try {
    for(const patch of [{mode:'all'},{mode:'direct'},{mode:'off'},{approvedUntil:c.initialCutoff},{approval:'wrong'},{pageSize:21},{repositories:['other/plan']},{initialCutoff:'2026-01-01T00:00:00.123Z'}])
      await assert.rejects(run(inbox,f,{...c,...patch} as GitHubShadowConfig),/invalid_github_shadow_config/);
    for(const mode of ['all','direct','off'] as const)assert.throws(()=>inbox.registerSource({...c,adapter:'github-shadow',scopeFingerprint:'test',mode}),/invalid_config/);
    const ctl=new AbortController();ctl.abort();assert.deepEqual(await run(inbox,f,c,ctl.signal),{status:'cancelled'});
    assert.equal(calls,0);assert.deepEqual(inbox.status().sources,[]);
    assert.deepEqual(await run(inbox,f,{...c,timeoutMs:10}),{status:'failed',code:'github_shadow_timeout'});assert.equal(calls,1);
    assert.equal(inbox.getSource('github')?.cursor,null);assert.equal(inbox.status().counts?.total,0);
  }finally{inbox.close();}
});
test('rate limit after earlier page holds all items, respects retry delay and sanitizes errors',async()=>{
  const inbox=new Inbox(':memory:');let calls=0;
  const f:typeof fetch=async(input)=>{calls++;return calls===1?response(new URL(String(input)),[item('acme/design')],true):new Response('secret payload',{status:429,headers:{'Retry-After':'120'}});};
  try {
    assert.deepEqual(await run(inbox,f),{status:'failed',code:'rate_limited'});
    assert.equal(inbox.getSource('github')?.retry_at,new Date(start+120000).toISOString());
    assert.deepEqual(await run(inbox,f),{status:'held'});assert.equal(calls,2);
    assert.equal(inbox.getSource('github')?.cursor,null);assert.equal(inbox.status().counts?.total,0);
    assert.doesNotMatch(JSON.stringify(inbox.status()),/secret payload|synthetic-credential/);
  }finally{inbox.close();}
});
