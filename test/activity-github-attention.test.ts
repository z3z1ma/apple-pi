import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Inbox } from '../examples/activity/inbox.ts';
import { GitHubAttentionAdapter } from '../examples/activity/providers/github-attention.ts';
import { GitHubAttentionRestClient } from '../examples/activity/providers/github-attention-client.ts';
import { runGitHubAttention, type GitHubAttentionShadowConfig } from '../examples/activity/github-attention.ts';
import { parseApprovedPassiveServiceConfig, runPassiveService } from '../examples/activity/passive-service.ts';
const signal=new AbortController().signal;
const cutoff='2026-01-01T00:00:00.000Z';
const cfg:GitHubAttentionShadowConfig={approval:'github-personal-notifications',accountKey:'synthetic-person',sourceKey:'attention',policyVersion:'v1',mode:'list',initialCutoff:cutoff,approvedUntil:'2026-01-02T00:00:00.000Z',timeoutMs:1000,pageSize:3,maxPages:2};
const start=Date.parse('2026-01-01T00:02:00Z');
const fixture=(id:string,type='Issue',reason='mention',unread=true)=>({id,updated_at:'2026-01-01T00:01:00Z',repository:{full_name:'fictional/agenda'},subject:{type,title:'Meeting agenda',url:'https://example.invalid/not-followed'},unread,reason});
const json=(v:unknown,headers?:HeadersInit)=>new Response(JSON.stringify(v),{headers});
test('personal endpoint only; subscribed and direct relevance; exclude read and nonordinary alerts; atomic page drain',async()=>{
  const seen:URL[]=[];
  const client=new GitHubAttentionRestClient({authorization:'Bearer synthetic'},async(input,init)=>{
    const url=new URL(String(input));seen.push(url);
    assert.equal(url.origin,'https://api.github.com');assert.equal(url.pathname,'/notifications');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');assert.equal(init?.credentials,'omit');assert.equal(init?.signal,signal);
    assert.equal(url.searchParams.get('all'),'false');assert.equal(url.searchParams.get('participating'),'false');
    assert.equal(url.searchParams.get('since'),'2025-12-31T23:59:59Z');assert.equal(url.searchParams.get('before'),'2026-01-01T00:02:00Z');
    if(seen.length===1){const next=new URL(url);next.searchParams.set('page','2');return json([fixture('1','Issue','subscribed'),fixture('2','RepositoryVulnerabilityAlert','security_alert'),fixture('3','Issue','mention',false)],{link:`<${next.href}>; rel="next"`});}
    return json([{...fixture('4','PullRequest','review_requested'),repository:{full_name:'different/team'}}]);
  });
  const adapter=new GitHubAttentionAdapter(client,cfg,()=>start);
  const page=await adapter.readPage(null,signal);
  assert.equal(page.more,false);assert.equal(seen.length,2);assert.deepEqual(page.items.map(i=>[i.eventId,i.direct]),[['notification:1',false],['notification:4',true]]);
  assert.ok(page.items.every(i=>i.url===undefined));
  assert.deepEqual((await adapter.readPage(page.nextCursor,signal)).items,[]);assert.equal(seen.length,2);
  await assert.rejects(new GitHubAttentionAdapter(client,{...cfg,accountKey:'other'},()=>start).readPage(page.nextCursor,signal),{code:'cursor_gap'});
});
test('durable passive watermark with overlap; deduplication and scope drift; no credentials or links retained',async()=>{
  const inbox=new Inbox(':memory:');try {
    let clock=start;let reads=0;
    const fetcher:typeof fetch=async input=>{
      const url=new URL(String(input));assert.equal(url.pathname,'/notifications');
      if(reads++)assert.equal(url.searchParams.get('since'),'2026-01-01T00:01:59Z');
      return json([{...fixture('1'),updated_at:'2026-01-01T00:01:59Z'}]);
    };
    assert.deepEqual(await runGitHubAttention(inbox,cfg,'Bearer synthetic',fetcher,signal,()=>clock),{status:'committed',inserted:1});
    clock+=60000;
    assert.deepEqual(await runGitHubAttention(inbox,cfg,'Bearer synthetic',fetcher,signal,()=>clock),{status:'committed',inserted:0});
    assert.equal(inbox.getSource(cfg.sourceKey)?.adapter,'github-attention');assert.equal(inbox.getSource(cfg.sourceKey)?.cursor_version,2);
    const rows=inbox.db.prepare('SELECT * FROM items').all();assert.equal(rows.length,1);assert.equal(rows[0]?.eligible,0);assert.equal(rows[0]?.url,null);
    assert.ok(!JSON.stringify(rows).includes('example.invalid'));assert.ok(!JSON.stringify(inbox.getSource(cfg.sourceKey)).includes('Bearer'));
    await assert.rejects(runGitHubAttention(inbox,{...cfg,accountKey:'other'},'Bearer synthetic',fetcher,signal,()=>clock),/source_config_changed/);
    assert.equal(reads,2);
  }finally{inbox.close();}
});
test('incomplete or suspicious pagination cannot commit partial observations or advance watermark',async()=>{
  for(const invalid of ['cap','foreign','duplicate'] as const){
    const inbox=new Inbox(':memory:');try{
      const result=await runGitHubAttention(inbox,cfg,'Bearer synthetic',async input=>{
        const url=new URL(String(input));const page=Number(url.searchParams.get('page'));const next=new URL(url);next.searchParams.set('page',String(page+1));
        if(invalid==='foreign')next.hostname='example.invalid';
        return json([fixture(invalid==='duplicate'?'1':String(page))],{link:`<${next.href}>; rel="next"`});
      },signal,()=>start);
      assert.deepEqual(result,{status:'failed',code:'cursor_gap'});assert.equal(inbox.getSource(cfg.sourceKey)?.cursor,null);assert.equal(inbox.getSource(cfg.sourceKey)?.retry_at,null);assert.equal(inbox.status().counts?.total,0);
      assert.deepEqual(await runGitHubAttention(inbox,cfg,'Bearer synthetic',async()=>assert.fail('held'),signal,()=>start),{status:'held'});
    }finally{inbox.close();}
  }
});
test('recurring service parses exact approved personal shape and performs serial bounded mock reads',async()=>{
  const config={...cfg,approvedUntil:new Date(start+125000).toISOString(),authorizationEnv:'GITHUB_SYNTHETIC',inboxPath:'/synthetic/inbox.sqlite',intervalMs:60000};
  const parse=(v:unknown)=>{const b=Buffer.from(JSON.stringify(v));return parseApprovedPassiveServiceConfig(b,createHash('sha256').update(b).digest('hex'));};
  assert.deepEqual(parse(config),config);assert.throws(()=>parse({...config,repositories:['fictional/agenda']}));assert.throws(()=>parse({...config,maxPages:11}));
  let clock=start,reads=0;const inbox=new Inbox(':memory:');try{
    await runPassiveService(inbox,config,'Bearer synthetic',async input=>{assert.equal(new URL(String(input)).pathname,'/notifications');reads++;return json([]);},signal,{now:()=>clock,sleep:async ms=>{clock+=ms;}});
    assert.equal(reads,3);assert.equal(inbox.getSource(cfg.sourceKey)?.cursor_version,3);
  }finally{inbox.close();}
});
