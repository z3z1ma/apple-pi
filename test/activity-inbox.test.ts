import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inbox } from '../examples/activity/inbox.ts';
import { LocalJsonl } from '../examples/activity/adapters/local-jsonl.ts';
import type { Observation, SourceConfig } from '../examples/activity/adapter.ts';

const config:SourceConfig={sourceKey:'a',adapter:'local-jsonl',scopeFingerprint:'fixture',initialCutoff:'2020-01-01T00:00:00Z',mode:'direct',policyVersion:'1'};
const event=(id='x',rev='1',direct=true):Observation=>({eventId:id,revision:rev,conversationKey:id,occurredAt:'2025-01-01T00:00:00Z',kind:'fixture',title:'Synthetic',excerpt:'Local observation',direct});
const page=(items:Observation[],cursor='1')=>({items,nextCursor:cursor,more:false});

test('atomic acceptance, CAS, namespace and revision identity, immutable decision', t=>{
  const dir=mkdtempSync(join(tmpdir(),'activity-inbox-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db=new Inbox(join(dir,'inbox.sqlite'));t.after(()=>db.close());
  const second=new Inbox(join(dir,'inbox.sqlite'));t.after(()=>second.close());
  db.registerSource(config);second.registerSource({...config,sourceKey:'b',mode:'all'});
  assert.deepEqual(db.commitPage('a',0,page([event(),event(),event('passive','1',false)])),{inserted:2,advanced:true,eligible:1});
  assert.deepEqual(second.commitPage('a',0,page([event('stale')])),{inserted:0,advanced:false,eligible:0});
  assert.throws(()=>db.commitPage('a',1,page([event('rollback'),{...event(),excerpt:'conflicting revision'}],'2')),/revision_conflict/);
  assert.equal(db.getSource('a')!.cursor,'1');assert.equal(db.getSource('a')!.cursor_version,1);
  assert.equal(db.status().counts!.total,2);
  db.commitPage('a',1,page([event('x','2')],'2'));second.commitPage('b',0,page([event()]));
  assert.throws(()=>db.commitPage('a',2,{...page([],'2'),more:true}),/cursor_stalled/);
  assert.throws(()=>db.commitPage('a',2,page([event('valid'),{...event(),direct:'bad'} as unknown as Observation],'3')),/invalid_record/);
  assert.equal(db.getSource('a')!.cursor,'2');
  assert.ok(db.status().sources.every(s=>!Object.hasOwn(s,'cursor')));
  const pending=db.listPending();assert.equal(pending.length,3);assert.deepEqual(db.listPending(),pending);
  assert.deepEqual(db.getConversation('a','x').map(i=>i.revision),['2','1']);
  const d={disposition:'pass' as const,note:'Synthetic observation only'};
  assert.throws(()=>db.recordDecision(pending[0],{...d,target_ref:'file:/arbitrary.txt'}),/pass_has_no_target/);
  assert.equal(db.recordDecision(pending[0],d),true);assert.equal(db.recordDecision(pending[0],d),false);
  assert.throws(()=>db.recordDecision(pending[0],{...d,note:'changed'}),/decision_conflict/);
  assert.throws(()=>db.recordDecision({source_key:'a',event_id:'passive',revision:'1'},d),/not_eligible/);
  assert.equal(db.listPending().length,2);
  assert.throws(()=>db.recordDecision(db.listPending()[0],{disposition:'task',note:'No evidence'}),/triage_required/);
  db.db.exec('CREATE TABLE triage_intents(source_key TEXT,event_id TEXT,revision TEXT)');
  const reserved=db.listPending()[0];db.db.prepare('INSERT INTO triage_intents VALUES (?,?,?)').run(reserved.source_key,reserved.event_id,reserved.revision);
  assert.throws(()=>db.recordDecision(reserved,d),/intent_reserved/);
  db.recordHealth('a',2,'temporary','2025-01-02T00:00:00Z');assert.equal(db.getSource('a')!.cursor,'2');
  assert.equal(db.getSource('a')!.consecutive_errors,1);db.commitPage('a',2,page([],'2'));assert.equal(db.getSource('a')!.error_code,null);
  assert.throws(()=>db.registerSource({...config,mode:'all'}),/source_config_changed/);
  assert.equal(db.db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');
});

test('JSONL complete-line boundaries, pagination, cutoff, poison and cursor gap', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'activity-jsonl-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'feed.jsonl'),line=(o:Observation)=>JSON.stringify(o)+'\n',signal=new AbortController().signal;
  const a=new LocalJsonl(file,1,'2020-01-01T00:00:00Z');
  writeFileSync(file,line({...event('old'),occurredAt:'2019-01-01T00:00:00Z'})+line(event())+line(event('y')).trimEnd());
  const first=await a.readPage(null,signal);assert.equal(first.items.length,0);assert.equal(first.more,true);
  const second=await a.readPage(first.nextCursor,signal);assert.deepEqual(second.items,[event()]);assert.equal(second.more,false);
  const third=await a.readPage(second.nextCursor,signal);assert.equal(third.nextCursor,second.nextCursor);assert.equal(third.items.length,0);
  appendFileSync(file,'\n');const fourth=await a.readPage(third.nextCursor,signal);assert.deepEqual(fourth.items,[event('y')]);
  appendFileSync(file,'bad\n');await assert.rejects(a.readPage(fourth.nextCursor,signal),/invalid_record/);
  writeFileSync(file,line(event('replacement')));await assert.rejects(a.readPage(fourth.nextCursor,signal),/cursor_gap/);
  renameSync(file,file+'.old');writeFileSync(file,line(event()));await assert.rejects(a.readPage(fourth.nextCursor,signal),/cursor_gap/);
});
