import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,appendFile,rm,rename,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotificationExportJsonl } from '../examples/activity/adapters/notification-export-jsonl.ts';
import { Inbox } from '../examples/activity/inbox.ts';
import { poll } from '../examples/activity/poll.ts';
const signal=()=>new AbortController().signal;
const cfg={provider:'example',accountKey:'personal',initialCutoff:'2026-01-01T00:00:00.000Z',pageSize:2};
const row={provider:'example',accountKey:'personal',itemId:'manual-1',revision:'1',timestamp:'2026-01-02T00:00:00.000Z',summary:'Synthetic visible summary'};
const line=(r:unknown)=>JSON.stringify(r)+'\n';
async function fixture(fn:(file:string)=>Promise<void>) {
  const dir=await mkdtemp(join(tmpdir(),'notification-export-test-'));
  try {await fn(join(dir,'export.jsonl'));} finally {await rm(dir,{recursive:true,force:true});}
}
test('cutoff, paging, repeat identity, distinct revisions, append tail and list-only polling',()=>fixture(async file=>{
  const tail={...row,revision:'2',summary:'Updated summary'};const str=JSON.stringify(tail);
  await writeFile(file,line({...row,timestamp:'2025-01-01T00:00:00.000Z'})+line(row)+line(row)+str.slice(0,20));
  const a=new NotificationExportJsonl(file,cfg),db=new Inbox(':memory:');
  const source={sourceKey:'export',adapter:'notification-export-jsonl' as const,scopeFingerprint:a.scopeFingerprint,initialCutoff:cfg.initialCutoff,mode:'list' as const,policyVersion:'1'};
  try {
    for(const mode of ['off','all','direct'] as const) assert.throws(()=>db.registerSource({...source,mode}),/invalid_config/);
    const stop=new AbortController();let rings=0,commits=0;
    await poll(db,a,source,stop.signal,{ring:()=>rings++,afterCommit:()=>{if(++commits===2)stop.abort();}});
    assert.equal(rings,0);assert.equal(commits,2);assert.equal(db.status().counts!.total,1);
    const p=await a.readPage(null,signal());const item=p.items[0]!;
    assert.equal(item.direct,false);assert.equal(item.url,undefined);assert.match(item.excerpt,/not live inbox or read state/);
    await appendFile(file,str.slice(20)+'\n');
    const s=db.getSource('export')!;const q=await a.readPage(s.cursor,signal());
    assert.equal(q.items[0]?.eventId,item.eventId);assert.equal(q.items[0]?.revision,'2');
    assert.equal(db.commitPage('export',s.cursor_version,q).inserted,1);
    const empty=await a.readPage(q.nextCursor,signal());assert.deepEqual(empty.items,[]);assert.equal(empty.nextCursor,q.nextCursor);
    assert.deepEqual(db.listPending(),[]);
    assert.equal(db.getConversation('export',item.conversationKey).length,2);
    await appendFile(file,line({...row,summary:'Conflicting same revision'}));
    const conflict=await a.readPage(q.nextCursor,signal());
    assert.throws(()=>db.commitPage('export',s.cursor_version+1,conflict),{code:'revision_conflict'});
    assert.equal(db.getSource('export')!.cursor,q.nextCursor);
  } finally {db.close();}
}));
test('strict record and input validation, scoped cursor, prefix, replacement, symlink and abort',()=>fixture(async file=>{
  const a=new NotificationExportJsonl(file,cfg);
  for(const bad of [{...row,provider:'other'},{...row,accountKey:'other'},{...row,revision:''},{...row,url:'https://example.invalid'},{...row,timestamp:'2026-02-30T00:00:00.000Z'},{...row,summary:'x'.repeat(8001)}]){
    await writeFile(file,line(row)+line(bad));await assert.rejects(a.readPage(null,signal()),{code:'invalid_record'});
  }
  await writeFile(file,line(row));const p=await a.readPage(null,signal());
  await assert.rejects(new NotificationExportJsonl(file,{...cfg,pageSize:3}).readPage(p.nextCursor,signal()),{code:'cursor_gap'});
  await writeFile(file,line({...row,summary:'Changed'}));await assert.rejects(a.readPage(p.nextCursor,signal()),{code:'cursor_gap'});
  await writeFile(file,line(row));await rename(file,file+'.old');await writeFile(file,line(row));await assert.rejects(a.readPage(p.nextCursor,signal()),{code:'cursor_gap'});
  await rm(file);await symlink(file+'.old',file);await assert.rejects(a.readPage(null,signal()),{code:'export_unavailable'});
  const c=new AbortController();c.abort();await assert.rejects(a.readPage(null,c.signal),{name:'AbortError'});
  assert.throws(()=>new NotificationExportJsonl('relative',cfg),{code:'invalid_config'});
}));
