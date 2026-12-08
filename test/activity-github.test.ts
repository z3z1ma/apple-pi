import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubAdapter } from '../examples/activity/providers/github.ts';
import { GitHubRestReadClient } from '../examples/activity/providers/github-read-client.ts';
const cfg={organization:'Acme',repositories:['Acme/planning','Acme/design'],initialCutoff:'2026-01-01T00:00:00Z',pageSize:2,authorization:'Bearer synthetic'};
const signal=new AbortController().signal;
const clock=()=>Date.parse('2026-01-02T00:00:00Z');
const fixture=(repository='acme/planning',type='Issue',reason='mention')=>({id:'42',updated_at:'2026-01-01T01:00:00Z',repository:{full_name:repository},subject:{type,title:'Meeting agenda',url:'https://example.invalid/never-follow'},reason});
const json=(value:unknown,headers?:HeadersInit)=>new Response(JSON.stringify(value),{headers});

test('GitHub scoped GET, ordinary mapping, bounded continuation and next repository',async()=>{
  const seen: URL[]=[];
  const client=new GitHubRestReadClient(cfg,async(input,init)=>{
    const url=new URL(String(input));seen.push(url);
    assert.equal(url.origin,'https://api.github.com');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');assert.equal(init?.credentials,'omit');assert.equal(init?.signal,signal);
    assert.equal(url.searchParams.get('since'),'2025-12-31T23:59:59Z');assert.equal(url.searchParams.get('before'),'2026-01-02T00:00:00Z');
    if(seen.length===1){const next=new URL(url);next.searchParams.set('page','2');return json([fixture('Acme/planning','Release','subscribed')],{link:`<${next.href}>; rel="next"`});}
    if(seen.length===2)return json([fixture()]);
    return json([fixture('acme/design','PullRequest','review_requested')]);
  });
  const adapter=new GitHubAdapter(client,cfg,clock);
  const first=await adapter.readPage(null,signal);assert.deepEqual(first.items,[]);assert.equal(first.more,true);
  const second=await adapter.readPage(first.nextCursor,signal);assert.equal(second.items[0]?.title,'Meeting agenda');assert.equal(second.items[0]?.direct,true);assert.equal(second.items[0]?.url,undefined);assert.equal(second.more,true);
  const third=await adapter.readPage(second.nextCursor,signal);assert.equal(third.items[0]?.eventId,'acme/design:42');assert.equal(third.more,false);
  assert.deepEqual(seen.map(u=>[u.pathname,u.searchParams.get('page')]),[['/repos/acme/planning/notifications','1'],['/repos/acme/planning/notifications','2'],['/repos/acme/design/notifications','1']]);
  const idle=await adapter.readPage(third.nextCursor,signal);assert.deepEqual(idle.items,[]);assert.equal(seen.length,3);
  await assert.rejects(new GitHubAdapter(client,{...cfg,repositories:['Acme/design']},clock).readPage(first.nextCursor,signal),{code:'cursor_gap'});
});

test('GitHub rejects cross-scope, malformed bounds and foreign or nonadvancing continuation',async()=>{
  for(const [value,link,code] of [
    [fixture('elsewhere/planning'),undefined,'forbidden'],
    [{...fixture(),updated_at:'2026-01-03T00:00:00Z'},undefined,'invalid_record'],
    [fixture(),'<https://example.invalid/next>; rel="next"','cursor_gap'],
    [fixture(),'same','cursor_gap'],
  ] as const){
    const client=new GitHubRestReadClient(cfg,async(input)=>json([value],link?{link:link==='same'?`<${String(input)}>; rel="next"`:link}:{}));
    await assert.rejects(new GitHubAdapter(client,cfg,clock).readPage(null,signal),{code});
  }
  const client=new GitHubRestReadClient(cfg,async()=>assert.fail('no fetch'));
  await assert.rejects(client.readNotifications({repository:'other/repo',since:'2026-01-01T00:00:00Z',before:'2026-01-02T00:00:00Z',page:1,limit:2},signal),{code:'forbidden'});
  assert.throws(()=>new GitHubRestReadClient({...cfg,repositories:['other/repo']},async()=>assert.fail()),{code:'invalid_config'});
});

test('GitHub errors are sanitized, throttling bounded, and redirects rejected',async()=>{
  for(const [response,code] of [[new Response('private detail',{status:401}),'unauthorized'],[new Response('private detail',{status:403,headers:{'retry-after':'5'}}),'rate_limited'],[new Response('',{status:302}),'forbidden'],[new Response('x'.repeat(1048577)),'read_failed']] as const){
    const client=new GitHubRestReadClient(cfg,async()=>response);
    await assert.rejects(new GitHubAdapter(client,cfg,clock).readPage(null,signal),(e:unknown)=>{assert.equal((e as Error).message,code);if(code==='rate_limited')assert.equal((e as {retryAfterMs:number}).retryAfterMs,5000);return true;});
  }
});
