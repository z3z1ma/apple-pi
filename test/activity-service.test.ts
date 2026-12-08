import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Inbox } from '../examples/activity/inbox.ts';
import { poll } from '../examples/activity/poll.ts';
import { LocalJsonl } from '../examples/activity/adapters/local-jsonl.ts';
import type { SourceConfig } from '../examples/activity/adapter.ts';
import { say, scriptedProvider, serve, settled, startHost, tempDir, textOf, until } from './harness.ts';

const line=(id:string,revision='1',direct=true)=>JSON.stringify({eventId:id,revision,conversationKey:id,occurredAt:'2025-01-01T00:00:00Z',kind:'fixture',title:'Synthetic',excerpt:'Local only',direct})+'\n';
const config:SourceConfig={sourceKey:'fixture',adapter:'local-jsonl',scopeFingerprint:'local synthetic',initialCutoff:'2020-01-01T00:00:00Z',mode:'direct',policyVersion:'1'};

test('actual host service wakes for committed eligible observations, stays idle on duplicate/passive polls and resumes on restart',async()=>{
  const state=tempDir('activity-state-'),work=tempDir('activity-work-');
  const path=join(work,'inbox.sqlite'),file=join(work,'feed.jsonl'),conf=join(work,'config.json');
  writeFileSync(file,'');writeFileSync(conf,JSON.stringify({...config,file,intervalMs:30,reminderMs:60000}));
  const {faux,requests}=scriptedProvider({Mira:Array.from({length:8},()=>say('Synthetic observation noted.'))});
  let host=await startHost(state,work,faux),server=await serve(host,0,()=>{});
  const mira=host.state().trajectories[0];
  const services=join(state,'trajectories',mira.id,'services');
  const service=join(services,'activity-fixture');
  const count=()=>requests.Mira?.length??0;
  const wakes=()=>requests.Mira?.filter(m=>/stdout: activity: .*new synthetic/.test(textOf(m.at(-1)))).length??0;
  const polls=()=>{
    if(!existsSync(path)) return 0;
    const db=new DatabaseSync(path,{readOnly:true});
    try {return Number(db.prepare('SELECT poll_count FROM sources').get()?.poll_count??0);} catch {return 0;} finally {db.close();}
  };
  try {
    mkdirSync(services,{recursive:true});
    const cli=join(import.meta.dirname,'..','examples','activity','cli.ts');
    writeFileSync(service,`#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} ${JSON.stringify(path)} poll ${JSON.stringify(conf)}\n`);chmodSync(service,0o755);
    await until(()=>polls()>2,'empty polls');
    appendFileSync(file,line('a')+line('a')+line('passive','1',false));
    await until(()=>wakes()===1,'eligible batch wake');await settled(host);
    const db=new Inbox(path);
    try {assert.equal(db.listPending().length,1);assert.equal(db.status().counts!.total,2);db.recordDecision(db.listPending()[0],{disposition:'pass',note:'Synthetic test'});} finally {db.close();}
    const before=count(),p=polls();appendFileSync(file,line('a')+line('more-passive','1',false));
    await until(()=>polls()>p+20,'twenty additional polls');assert.equal(count(),before);
    await host.stop();await server.close();
    appendFileSync(file,line('a','2'));
    host=await startHost(state,work,faux);server=await serve(host,0,()=>{});
    await until(()=>wakes()===2,'revision after restart');await settled(host);
    const restored=new Inbox(path);try{assert.deepEqual(restored.listPending().map(i=>i.revision),['2']);}finally{restored.close();}
  }finally{await host.stop();await server.close();}
});

test('commit-before-doorbell fault leaves pending recoverable on startup; off never reads',async()=>{
  const work=tempDir('activity-fault-'),file=join(work,'feed.jsonl');writeFileSync(file,line('a'));
  const inbox=new Inbox(join(work,'inbox.sqlite'));
  try {
    const lines:string[]=[];
    await assert.rejects(poll(inbox,new LocalJsonl(file),{...config,intervalMs:10},new AbortController().signal,{ring:s=>lines.push(s),afterCommit:()=>{throw new Error('test cut');}}),/test cut/);
    assert.equal(lines.length,0);assert.equal(inbox.listPending().length,1);
    const controller=new AbortController();
    await poll(inbox,new LocalJsonl(file),{...config,intervalMs:10},controller.signal,{ring:s=>{lines.push(s);controller.abort();}});
    assert.deepEqual(lines,['activity: pending synthetic']);
    await poll(inbox,{readPage:async()=>{throw new Error('must not read');}},{...config,sourceKey:'off',mode:'off'},new AbortController().signal);
    assert.equal(inbox.getSource('off')!.poll_count,0);
  }finally{inbox.close();}
});

test('transient failures back off without advancing cursor; reminders recover lost notification and stop after reservation',async()=>{
  const work=tempDir('activity-reminder-'),file=join(work,'feed.jsonl');writeFileSync(file,line('a'));
  const inbox=new Inbox(join(work,'inbox.sqlite'));
  const signal=new AbortController(),adapter=new LocalJsonl(file);
  let reads=0,reminders=0;
  const rings:string[]=[];
  try {
    await poll(inbox,{readPage:async(cursor,s)=>{
      reads++;
      if(reads===1) throw new Error('synthetic read failure');
      if(reads===2) {assert.equal(cursor,null);assert.equal(inbox.getSource(config.sourceKey)!.consecutive_errors,1);}
      if(reads>=8) signal.abort();
      return adapter.readPage(cursor,s);
    }},{...config,intervalMs:10,reminderMs:20},signal.signal,{ring:s=>{
      rings.push(s);
      if(s==='activity: pending synthetic') {
        reminders++;
        const item=inbox.listPending()[0];
        inbox.db.exec('CREATE TABLE triage_intents(source_key TEXT,event_id TEXT,revision TEXT)');
        inbox.db.prepare('INSERT INTO triage_intents VALUES(?,?,?)').run(item.source_key,item.event_id,item.revision);
      }
    }});
    assert.deepEqual(rings,['activity: synthetic source health changed','activity: 1 new synthetic','activity: pending synthetic']);
    assert.equal(reminders,1);assert.equal(inbox.getSource(config.sourceKey)!.error_code,null);
    assert.equal(inbox.status().counts!.total,1);assert.equal(inbox.listPending().length,1);
  }finally{inbox.close();}
});
