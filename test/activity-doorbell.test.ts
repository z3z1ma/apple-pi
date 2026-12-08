import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Inbox } from '../examples/activity/inbox.ts';
import { ReviewQueue } from '../examples/activity/review-queue.ts';
import { Doorbell, DOORBELL_LINE, PASSIVE_DOORBELL_LINE, runDoorbell } from '../examples/activity/doorbell.ts';
import type { Observation, SourceConfig } from '../examples/activity/adapter.ts';

const config: SourceConfig = {sourceKey:'private-source', adapter:'local-jsonl', scopeFingerprint:'fixture', initialCutoff:'2020-01-01T00:00:00Z', mode:'direct', policyVersion:'1'};
const event=(id:string, direct=true, revision='1'): Observation=>({eventId:id, revision, conversationKey:id, occurredAt:'2025-01-01T00:00:00Z', kind:'fixture', title:'private-title', excerpt:'private-excerpt', direct});
function fixture(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'activity-doorbell-')),path=join(dir,'inbox.sqlite');
  const writer=new Inbox(path), reader=new Inbox(path);writer.registerSource(config);
  t.after(()=>{reader.close();writer.close();rmSync(dir,{recursive:true,force:true});});
  const commit=(...items:Observation[])=>{const version=writer.getSource(config.sourceKey)!.cursor_version;return writer.commitPage(config.sourceKey,version,{items,nextCursor:`private-cursor-${version}`,more:false});};
  const lines:string[]=[];
  const bell=new Doorbell(reader,line=>{lines.push(line);});
  return {path,writer,reader,commit,bell,lines};
}

test('only committed runnable arrivals ring, coalesced and content-free; idle and duplicates quiet',async t=>{
  const {writer,reader,commit,bell,lines}=fixture(t);
  assert.equal(await bell.scan(),false);
  commit(event('passive',false));assert.equal(await bell.scan(),false);
  commit(event('decided'));writer.recordDecision(writer.listPending()[0],{disposition:'pass',note:'fixture'});
  assert.equal(await bell.scan(),false);
  assert.throws(()=>commit(event('rollback'),{...event('passive',false),excerpt:'conflict'}),/revision_conflict/);
  assert.equal(await bell.scan(),false);
  commit(event('new'),event('second'));
  assert.equal(await bell.scan(),true);assert.deepEqual(lines,[DOORBELL_LINE]);
  assert.equal(reader.listPending().length,2);
  const source=reader.getSource(config.sourceKey);
  assert.equal(await bell.scan(),false);assert.deepEqual(reader.getSource(config.sourceKey),source);
  commit(event('new'));assert.equal(await bell.scan(),false);
  writer.registerSource({...config,sourceKey:'another',mode:'all'});
  writer.commitPage('another',0,{items:[event('new')],nextCursor:'other',more:false});
  commit(event('new',true,'2'));assert.equal(await bell.scan(),true);
  assert.deepEqual(lines,[DOORBELL_LINE,DOORBELL_LINE]);
});

test('startup recovery after commit and failed output; cursor survives reopen',async t=>{
  const {path,reader,commit}=fixture(t);
  commit(event('committed-before-service'));
  const fail=new Doorbell(reader,()=>{throw Error('fake stdout failure');});
  await assert.rejects(fail.scan(),/fake stdout failure/);
  assert.equal(reader.db.prepare('SELECT last_seq FROM doorbell_cursor').get()!.last_seq,0);
  const lines:string[]=[];
  for(const expected of [true,false]) {
    const reopened=new Inbox(path);
    try {assert.equal(await new Doorbell(reopened,line=>{lines.push(line);}).scan(),expected);}
    finally {reopened.close();}
  }
  assert.deepEqual(lines,[DOORBELL_LINE]);assert.equal(reader.listPending().length,1);
});

test('arrivals during stdout are not skipped; reserved items do not ring',async t=>{
  const {writer,reader,commit}=fixture(t);
  commit(event('reserved'));
  writer.db.exec('CREATE TABLE triage_intents(source_key TEXT,event_id TEXT,revision TEXT)');
  writer.db.prepare('INSERT INTO triage_intents VALUES(?,?,?)').run(config.sourceKey,'reserved','1');
  let count=0;
  const bell=new Doorbell(reader,async()=>{if(++count===1) commit(event('during-output'));});
  assert.equal(await bell.scan(),false);
  commit(event('first'));
  assert.equal(await bell.scan(),true);assert.equal(await bell.scan(),true);
  assert.equal(await bell.scan(),false);assert.equal(count,2);
});

test('recurring service scans startup and stays quiet across idle intervals; abort stops',async t=>{
  const {commit,bell,lines}=fixture(t);
  const stop=new AbortController();
  commit(event('startup'));
  const running=runDoorbell(bell,stop.signal,100);
  try {
    await delay(350);assert.deepEqual(lines,[DOORBELL_LINE]);
    commit(event('later'));await delay(350);assert.deepEqual(lines,[DOORBELL_LINE,DOORBELL_LINE]);
    await delay(250);assert.equal(lines.length,2);
  } finally {stop.abort();await running;}
  commit(event('after-stop'));await delay(150);assert.equal(lines.length,2);
});

test('output succeeded but cursor write failed: replay after recovery without acknowledging work',async t=>{
  const {reader,commit,bell,lines}=fixture(t);
  commit(event('cut-after-output'));
  reader.db.exec(`CREATE TRIGGER fixture_cut BEFORE UPDATE ON doorbell_cursor BEGIN SELECT raise(ABORT,'fixture cut'); END`);
  await assert.rejects(bell.scan(),/fixture cut/);
  assert.deepEqual(lines,[DOORBELL_LINE]);
  assert.equal(reader.db.prepare('SELECT last_seq FROM doorbell_cursor').get()!.last_seq,0);
  reader.db.exec('DROP TRIGGER fixture_cut');
  assert.equal(await new Doorbell(reader,line=>{lines.push(line);}).scan(),true);
  assert.deepEqual(lines,[DOORBELL_LINE,DOORBELL_LINE]);assert.equal(reader.listPending().length,1);
});

test('explicit passive review mode has independent startup recovery, review suppression and cursor',async t=>{
  const {path,writer,reader,commit,bell,lines}=fixture(t);
  commit(event('older-passive',false),event('active'));
  assert.equal(await bell.scan(),true);assert.deepEqual(lines,[DOORBELL_LINE]);
  const passiveLines:string[]=[];
  const passive = new Doorbell(reader,line=>{passiveLines.push(line);},'passive-review');
  assert.equal(await passive.scan(),true);assert.deepEqual(passiveLines,[PASSIVE_DOORBELL_LINE]);
  assert.equal(await passive.scan(),false);
  // The review ledger may be installed after the watcher has started.
  const review=new ReviewQueue(writer);
  commit(event('reviewed',false),event('active-2'));
  review.recordReview({source_key:config.sourceKey,event_id:'reviewed',revision:'1'},{disposition:'pass',note:'synthetic review'});
  // Reviewing active items is independent of the active disposition ledger.
  review.recordReview({source_key:config.sourceKey,event_id:'active-2',revision:'1'},{disposition:'pass',note:'synthetic review'});
  assert.equal(await passive.scan(),false);assert.equal(await bell.scan(),true);
  commit(event('older-passive',false),event('reviewed',false,'2'));
  const failure=new Doorbell(reader,()=>{throw Error('fake passive output failure');},'passive-review');
  await assert.rejects(failure.scan(),/fake passive output failure/);
  const reopened=new Inbox(path);
  try {
    const recovered=new Doorbell(reopened,line=>{passiveLines.push(line);},'passive-review');
    assert.equal(await recovered.scan(),true);assert.equal(await recovered.scan(),false);
  } finally {reopened.close();}
  assert.deepEqual(passiveLines,[PASSIVE_DOORBELL_LINE,PASSIVE_DOORBELL_LINE]);
  assert.deepEqual(lines,[DOORBELL_LINE,DOORBELL_LINE]);assert.equal(reader.listPending().length,2);
  assert.notEqual(reader.db.prepare('SELECT last_seq FROM doorbell_cursor').get()!.last_seq,reader.db.prepare('SELECT last_seq FROM passive_doorbell_cursor').get()!.last_seq);
});
