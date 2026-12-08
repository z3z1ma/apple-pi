import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,appendFile,rm,rename,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotificationMailJsonl } from '../examples/activity/adapters/notification-mail-jsonl.ts';
import { Inbox } from '../examples/activity/inbox.ts';
const signal=()=>new AbortController().signal;
const cfg={provider:'jira' as const,accountKey:'personal',initialCutoff:'2026-01-01T00:00:00.000Z',pageSize:2};
const row={provider:'jira',accountKey:'personal',mailId:'test-mail-1',receivedAt:'2026-01-02T00:00:00.000Z',subject:'Synthetic notice',excerpt:'Reviewed synthetic text'};
const line=(r:unknown)=>JSON.stringify(r)+'\n';
async function fixture(fn:(file:string)=>Promise<void>) {
  const dir=await mkdtemp(join(tmpdir(),'notification-mail-test-'));
  try {await fn(join(dir,'export.jsonl'));} finally {await rm(dir,{recursive:true,force:true});}
}
test('partial delivery, all providers, no inferred directness or links',()=>fixture(async file=>{
  for(const provider of ['jira','slack','confluence'] as const){
    await writeFile(file,line({...row,provider,subject:'You were mentioned'}));
    const p=await new NotificationMailJsonl(file,{...cfg,provider}).readPage(null,signal());
    assert.equal(p.items.length,1);const o=p.items[0]!;
    assert.equal(o.kind,`${provider}.notification-email`);assert.equal(o.direct,false);
    assert.match(o.excerpt,/partial delivery; not native inbox/);assert.equal(o.url,undefined);
    assert.equal(o.occurredAt,row.receivedAt);assert.notEqual(o.eventId,row.mailId);assert.equal(o.conversationKey,o.eventId);
  }
}));
test('paging, cutoff, repeat import, and partial line append',()=>fixture(async file=>{
  const tail={...row,mailId:'tail'};const str=JSON.stringify(tail);
  await writeFile(file,line({...row,receivedAt:'2025-01-01T00:00:00.000Z'})+line(row)+line(row)+str.slice(0,20));
  const a=new NotificationMailJsonl(file,cfg);
  const p=await a.readPage(null,signal());assert.equal(p.items.length,1);assert.equal(p.more,true);
  const q=await a.readPage(p.nextCursor,signal());assert.deepEqual(q.items,p.items);assert.equal(q.more,false);
  const empty=await a.readPage(q.nextCursor,signal());assert.deepEqual(empty.items,[]);assert.equal(empty.nextCursor,q.nextCursor);
  await appendFile(file,str.slice(20)+'\n');
  const r=await a.readPage(q.nextCursor,signal());assert.equal(r.items.length,1);assert.notEqual(r.items[0]!.eventId,q.items[0]!.eventId);
}));
test('strict validation, abort, and cursor isolation',()=>fixture(async file=>{
  const a=new NotificationMailJsonl(file,cfg);
  for(const bad of [{...row,provider:'slack'},{...row,accountKey:'another'},{...row,url:'https://example.invalid'},{...row,receivedAt:'2026-02-30T00:00:00.000Z'},{...row,excerpt:'x'.repeat(8001)}]){
    await writeFile(file,line(row)+line(bad));await assert.rejects(a.readPage(null,signal()),{code:'invalid_record'});
  }
  await writeFile(file,line(row));const p=await a.readPage(null,signal());
  await assert.rejects(new NotificationMailJsonl(file,{...cfg,pageSize:3}).readPage(p.nextCursor,signal()),{code:'cursor_gap'});
  await writeFile(file,line({...row,subject:'Changed'}));await assert.rejects(a.readPage(p.nextCursor,signal()),{code:'cursor_gap'});
  await writeFile(file,line(row));await rename(file,file+'.old');await writeFile(file,line(row));await assert.rejects(a.readPage(p.nextCursor,signal()),{code:'cursor_gap'});
  await rm(file);await symlink(file+'.old',file);await assert.rejects(a.readPage(null,signal()),{code:'export_unavailable'});
  const c=new AbortController();c.abort();await assert.rejects(a.readPage(null,c.signal),{name:'AbortError'});
}));
test('immutable per-mail ID: dedupe and conflict in inbox transaction',()=>fixture(async file=>{
  await writeFile(file,line(row)+line(row));
  const a=new NotificationMailJsonl(file,cfg),db=new Inbox(':memory:');
  try {
    // Use the fixture ledger contract here, not an installed live recipe.
    db.registerSource({sourceKey:'mail-test',adapter:'local-jsonl',scopeFingerprint:'mail-test',initialCutoff:cfg.initialCutoff,mode:'list',policyVersion:'1'});
    const p=await a.readPage(null,signal());assert.equal(db.commitPage('mail-test',0,p).inserted,1);
    await appendFile(file,line({...row,excerpt:'Different content for same ID'}));
    const q=await a.readPage(p.nextCursor,signal());
    assert.throws(()=>db.commitPage('mail-test',1,q),{code:'revision_conflict'});
    assert.equal(db.getSource('mail-test')!.cursor,p.nextCursor);assert.deepEqual(db.listPending(),[]);
  } finally {db.close();}
}));
