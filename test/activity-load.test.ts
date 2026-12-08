import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { Triage, type HostPort } from '../examples/activity/triage.ts';
import { poll } from '../examples/activity/poll.ts';
import { SourceError, type Observation, type SourceConfig } from '../examples/activity/adapter.ts';
import { rows, say, scriptedProvider, serve, settled, startHost, tempDir, until, type Step } from './harness.ts';

const recipe=fileURLToPath(new URL('../examples/activity/',import.meta.url));
const quote=(s:string)=>`'${s.replaceAll("'","'\\''")}'`;
const sources=['room-a','room-b'];
const config=(sourceKey:string):SourceConfig=>({sourceKey,adapter:'local-jsonl',scopeFingerprint:'library-fixture',initialCutoff:'2025-01-01T00:00:00Z',mode:'all',policyVersion:'v1'});
function observations():Observation[] {
  return Array.from({length:50},(_,i)=>({eventId:`catalogue-${i%5}`,revision:String(Math.floor(i/5)+1),conversationKey:i%5===0?'room-catalogue':`notice-${i%5}`,occurredAt:'2026-01-01T00:00:00Z',kind:'notice',title:'Library catalogue',excerpt:'Local meeting-room catalogue update.',direct:true}));
}
function shuffle<T>(items:T[],seed:number) {
  const out=[...items]; let r=seed;
  for(let i=out.length-1;i>0;i--) {r=(Math.imul(r,1664525)+1013904223)>>>0; const j=r%(i+1);[out[i],out[j]]=[out[j],out[i]];}
  return out;
}
const line=(items:Observation[])=>items.map(o=>JSON.stringify(o)+'\n').join('');
const quantiles=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);return {p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1],max:sorted.at(-1)};};

for(const seed of [11,29,47]) test(`synthetic two-source burst/replay/idle seed ${seed}`,async(t)=>{
  const state=tempDir('activity-load-host-'),root=tempDir('activity-load-work-'),db=join(root,'inbox.sqlite');
  const initial=new Inbox(db); initial.close();
  const scripts:Record<string,Step[]>={Mira:[]}; const {faux,requests}=scriptedProvider(scripts);
  const host=await startHost(state,root,faux);await serve(host,0,()=>{});
  const owner=host.state().trajectories.find(x=>x.name==='Mira')!.id;
  const mandate={root,ownerId:owner,policyVersion:'v1',maxTasks:2,sources:sources.map(sourceKey=>({sourceKey,scopeFingerprint:'library-fixture',adapter:'local-jsonl' as const}))};
  const counts={create_task:0,link:0,send:0};
  const port:HostPort={async query(query,params){return JSON.parse((await host.call('Mira','introspect',{query,params})).text).rows;},async call(op,payload){counts[op]++;await host.call('Mira',op,payload);}};
  const files=sources.map(source=>{
    const feed=join(root,source+'.jsonl'),cfg=join(root,source+'.json');writeFileSync(feed,'');
    writeFileSync(cfg,JSON.stringify({...config(source),file:feed,pageSize:13,intervalMs:30,reminderMs:30000}));
    const service=join(state,'trajectories',owner,'services',source);mkdirSync(join(service,'..'),{recursive:true});writeFileSync(service,`#!/bin/sh\nexec ${[process.execPath,join(recipe,'cli.ts'),db,'poll',cfg].map(quote).join(' ')}\n`);chmodSync(service,0o755);return feed;
  });
  const stats=()=>{const inbox=new Inbox(db);try{return {counts:inbox.status().counts!,polls:sources.map(s=>inbox.getSource(s)?.poll_count??0)};}finally{inbox.close();}};
  await until(()=>stats().polls.every(p=>p>=2),'both collectors running');
  const items=observations();const started=Date.now();let firstDrain=0,maxBacklog=0;
  // A faux inference uses a fixture-only decision oracle, not a real model. Its awaited step
  // keeps the owner busy while the second source rings. All effects use actual host operations.
  let drainFailure:unknown;
  const drain:Step=async()=>{
    if(!firstDrain){firstDrain=Date.now();await delay(150);}
    const triage=new Triage(db,mandate,port);
    try {
      for(;;) {
        maxBacklog=Math.max(maxBacklog,Number(triage.inbox.status().counts!.pending));
        const pending=triage.pending();if(!pending.length)break;
        for(const i of pending){
          const source_key=String(i.source_key),event_id=String(i.event_id),revision=String(i.revision);
          const mapped=triage.db.prepare('SELECT 1 FROM triage_work WHERE source_key=? AND conversation_key=?').get(source_key,String(i.conversation_key));
          const disposition=i.conversation_key==='room-catalogue'?(mapped?'link':'task'):'pass';
          const id=triage.propose({source_key,event_id,revision,disposition,reason:'Local fixture classification',goal:'Summarize the local meeting-room catalogue.'});
          assert.equal((await triage.reconcile(id)).state,'final');
        }
      }
    } catch(e){drainFailure=e;throw e;} finally {triage.close();}
    return say('Local fixture decisions recorded.')([]);
  };
  scripts.Mira.push(...Array.from({length:30},()=>drain));
  appendFileSync(files[0],line(shuffle([...items,...items],seed)));
  await until(()=>firstDrain>0,'first busy inference');
  appendFileSync(files[1],line(shuffle([...items,...items],seed+1)));
  await until(()=>{if(drainFailure)throw drainFailure;return stats().counts.decided===100;},'100 decisions',30000).catch(e=>{const i=new Inbox(db);try{t.diagnostic(JSON.stringify({stats:stats(),counts,intents:i.db.prepare('SELECT * FROM triage_intents LIMIT 3').all()}));}finally{i.close();}throw e;});await settled(host);
  const drained=Date.now();assert.equal(stats().counts.total,100);assert.equal(stats().counts.pending,0);
  assert.deepEqual(counts,{create_task:2,link:20,send:0});
  assert.equal(rows(state,'SELECT count(*) FROM tasks')[0][0],2);assert.equal(rows(state,'SELECT count(*) FROM links')[0][0],20);
  assert.equal(rows(state,'SELECT count(*) FROM inferences')[0][0],requests.Mira.length);
  const before=requests.Mira.length;assert.ok(before>=1&&before<=4,'burst should coalesce, not infer once per record');const baseline=stats().polls;
  for(const feed of files)appendFileSync(feed,line(items));
  await until(()=>stats().polls.every((p,i)=>p>=baseline[i]+14),'replay pages plus empty polls');
  assert.equal(requests.Mira.length,before);assert.equal(stats().counts.decided,100);const replayPolls=stats().polls.map((p,i)=>p-baseline[i]);
  const idleStart=Date.now(),idlePolls=stats().polls;
  // Long soak is opt-in; one seed pays the 60-second cost, all seeds cover >=20 polls.
  if(seed===11&&process.env.ACTIVITY_EXTENDED_SOAK==='1')await delay(60000);
  await until(()=>stats().polls.every((p,i)=>p>=idlePolls[i]+20),'20 empty polls');
  assert.equal(requests.Mira.length,before);assert.deepEqual(counts,{create_task:2,link:20,send:0});assert.equal(stats().counts.pending,0);
  const inbox=new Inbox(db);try{
    const latency=inbox.db.prepare('SELECT received_at,decided_at FROM items JOIN decisions USING(source_key,event_id,revision)').all();
    assert.equal(latency.length,100);assert.equal(inbox.db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');
    assert.equal(inbox.db.prepare('SELECT count(*) n FROM sources WHERE consecutive_errors!=0').get()!.n,0);
    t.diagnostic(JSON.stringify({seed,unique:100,initialDuplicates:100,replayed:100,counts,maxBacklog,drainMs:drained-started,firstInferenceMs:firstDrain-started,inferences:before,idleAddedInferences:requests.Mira.length-before,replayPolls,idleMs:Date.now()-idleStart,idlePolls:stats().polls.map((p,i)=>p-idlePolls[i]),commitToDecisionMs:quantiles(latency.map(x=>Date.parse(String(x.decided_at))-Date.parse(String(x.received_at))))}));
  }finally{inbox.close();}
});

test('synthetic source failure isolation: ten failed reads while healthy source advances',async(t)=>{
  const db=join(tempDir('activity-isolation-'),'inbox.sqlite');const a=new Inbox(db), b=new Inbox(db);
  const ca=new AbortController(),cb=new AbortController();let badReads=0,goodReads=0,badRings=0,goodRings=0;
  const started=Date.now();
  const pa=poll(a,{async readPage(){if(++badReads===11){ca.abort();return {items:[],nextCursor:'0',more:false};}throw new SourceError('fixture_unavailable');}},{...config('bad'),intervalMs:10,reminderMs:30000},ca.signal,{ring(){badRings++;}});
  const pb=poll(b,{async readPage(){const n=++goodReads;return {items:n<=20?[{...observations()[0],revision:String(n)}]:[],nextCursor:String(n),more:false};}},{...config('good'),intervalMs:10,reminderMs:30000},cb.signal,{ring(){goodRings++;for(const item of b.listPending())b.recordDecision(item,{disposition:'pass',note:'Fixture classification'});}});
  try {
    await until(()=>a.getSource('bad')?.consecutive_errors===10,'ten source failures',30000);
    assert.equal(a.getSource('bad')?.cursor,null);assert.equal(a.getSource('bad')?.cursor_version,0);assert.equal(badRings,1);
    assert.equal(a.status().counts!.total,20);assert.equal(a.status().counts!.decided,20);assert.equal(goodRings,20);assert.ok(goodReads>=20);
    t.diagnostic(JSON.stringify({failedReads:10,failedSourceRings:badRings,healthyReads:goodReads,healthyDecisions:20,elapsedMs:Date.now()-started}));
  }finally{ca.abort();cb.abort();await Promise.all([pa,pb]);a.close();b.close();}
});

// Systematic cuts around the durable page boundary, then seeded replay orders. These
// deliberately use an in-process poll hook, not a simulated OS-level kill.
test('ten seeded commit / dropped-doorbell / restart interleavings',async(t)=>{
  const started=Date.now(),metrics:number[]=[];
  for(let seed=1;seed<=10;seed++) {
    const path=join(tempDir('activity-load-cuts-'),'inbox.sqlite');let i=new Inbox(path);
    const input=shuffle(observations().slice(0,12),seed),cfg={...config('fixture'),intervalMs:10,reminderMs:10};
    const pages=[input.slice(0,4),input.slice(4,8),input.slice(8,12)];
    const cut=seed%3+1;let commits=0,rings=0;const begin=Date.now();
    const controller=new AbortController();
    const adapter={async readPage(cursor:string|null){const n=Number(cursor??0);return {items:pages[n]??[],nextCursor:String(Math.min(n+1,3)),more:n<2};}};
    if(seed%2===0){
      // Simulated failure before a stable write (actual malformed page validation).
      i.registerSource(cfg);assert.throws(()=>i.commitPage('fixture',0,{items:[{...input[0],revision:''}],nextCursor:'1',more:false}));
      assert.equal(i.getSource('fixture')!.cursor,null);assert.equal(i.status().counts!.total,0);
    }
    await assert.rejects(poll(i,adapter,cfg,controller.signal,{afterCommit(){if(++commits===cut)throw Error('fixture stop after commit');},ring(){rings++;}}),/fixture stop/);
    assert.equal(rings,0);assert.equal(i.status().counts!.total,cut*4);assert.equal(i.getSource('fixture')!.cursor,String(cut));
    // A read without acknowledgment is lost with this connection, but not from the ledger.
    assert.equal(i.listPending().length,cut*4);i.close();i=new Inbox(path);
    const recovered=new AbortController();let recoveredRings=0;
    try {
      await poll(i,adapter,cfg,AbortSignal.any([recovered.signal,AbortSignal.timeout(3000)]),{ring(){recoveredRings++;for(const item of i.listPending())i.recordDecision(item,{disposition:'pass',note:'Local fixture classification'});if(i.status().counts!.decided===12)recovered.abort();}});
      assert.equal(i.getSource('fixture')!.cursor,'3');assert.equal(i.status().counts!.decided,12);assert.equal(i.status().counts!.pending,0);assert.ok(recoveredRings>=1);
      // Duplicate accepted page is harmless, and invalid transaction must preserve cursor.
      const s=i.getSource('fixture')!;assert.equal(i.commitPage('fixture',s.cursor_version,{items:shuffle(input,seed+100),nextCursor:'3',more:false}).inserted,0);
      assert.equal(i.status().counts!.total,12);assert.equal(i.status().counts!.decided,12);
      assert.equal(i.db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');metrics.push(Date.now()-begin);
    } finally {i.close();}
  }
  t.diagnostic(JSON.stringify({seeds:10,postCommitCuts:10,preCommitInvalidPages:5,recoveredItems:120,elapsedMs:Date.now()-started,recoveryMs:quantiles(metrics)}));
});
