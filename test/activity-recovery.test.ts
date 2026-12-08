import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { Triage, type HostPort, type Mandate, type Proposal } from '../examples/activity/triage.ts';
import { tempDir } from './harness.ts';

function fixture() {
  const root=tempDir('activity-recovery-'), path=join(root,'inbox.sqlite');
  const inbox=new Inbox(path);
  inbox.registerSource({sourceKey:'org',adapter:'local-jsonl',scopeFingerprint:'fixture',initialCutoff:'2025-01-01T00:00:00Z',mode:'all',policyVersion:'v1'});
  inbox.commitPage('org',0,{nextCursor:'1',more:false,items:['A','B','C','D'].map(eventId=>({eventId,revision:'1',conversationKey:eventId,occurredAt:'2026-01-01T00:00:00Z',kind:'question',title:'Local library',excerpt:'Local summary',direct:true}))});inbox.close();
  const mandate:Mandate={root,ownerId:'owner',policyVersion:'v1',maxTasks:3,sources:[{sourceKey:'org',scopeFingerprint:'fixture',adapter:'local-jsonl'}],worker:{name:'Research',id:'worker'}};
  const proposal=(event_id='A',disposition:Proposal['disposition']='task',research=false):Proposal=>({event_id,source_key:'org',revision:'1',disposition,goal:'Summarize local catalogue',reason:'Fixture',research});
  type RecordRow={op:string,p:Record<string,unknown>};
  const records:RecordRow[]=[];
  let cut:string|undefined, absent=false, held=false, worker='worker', partial=false, unavailable=false;
  const host:HostPort={async query(sql,args){
    if(unavailable) throw Error('query unavailable');
    if(sql.includes('FROM trajectories')&&sql.includes('id=?'))return held?[]:[['owner']];
    if(sql.includes('FROM trajectories')&&sql.includes('name=?'))return [[worker]];
    if(sql.includes('FROM tasks WHERE dir'))return records.filter(r=>r.op==='create_task'&&r.p.path===args[0]).map(()=>[1,'owner','draft']);
    if(sql.includes('FROM links'))return records.filter(r=>r.op==='link'&&r.p.note===args[3]).map(()=>[2]);
    if(sql.includes('FROM messages'))return records.filter(r=>r.op==='send'&&r.p.id===args[0]).map(r=>[3,'owner',1,r.p.message,'worker']);
    throw Error('Unexpected query '+sql);
  },async call(op,p){
    if(cut===op&&absent)throw Error('lost before effect');
    records.push({op,p});
    if(op==='create_task'&&!partial){mkdirSync(String(p.path),{recursive:true});writeFileSync(join(String(p.path),'task.md'),String(p.body));}
    if(cut===op)throw Error('lost response after effect');
  }};
  const open=()=>new Triage(path,mandate,host);
  return {open,proposal,records,path,mandate,host,control:(opts:{cut?:string;absent?:boolean;held?:boolean;worker?:string;partial?:boolean;unavailable?:boolean})=>{cut=opts.cut;absent=!!opts.absent;held=!!opts.held;worker=opts.worker??'worker';partial=!!opts.partial;unavailable=!!opts.unavailable;}};
}

for(const cut of ['create_task','link','send']) test(`lost ${cut} response reconciles observed effect without replay`,async()=>{
  const f=fixture();let t=f.open();const id=t.propose(f.proposal('A','task',true));f.control({cut});
  assert.equal((await t.reconcile(id)).state,'uncertain');assert.equal(t.inbox.status().counts?.decided,0);t.close();
  f.control({});t=f.open();try {
    assert.equal((await t.reconcile(id)).state,'final');assert.equal(t.inbox.status().counts?.decided,1);
    assert.deepEqual(f.records.map(r=>r.op),['create_task','link','send']);await t.reconcile(id);assert.equal(f.records.length,3);
  }finally{t.close();}
});

test('prepared intent survives restart; hold and query failure do not create or finalize',async()=>{
  const f=fixture();let t=f.open();const id=t.propose(f.proposal());t.close();t=f.open();try {
    f.control({held:true});assert.equal((await t.reconcile(id)).state,'blocked');assert.equal(f.records.length,0);
    f.control({unavailable:true});assert.equal((await t.reconcile(id)).state,'uncertain');assert.equal(f.records.length,0);
    f.control({});assert.equal((await t.reconcile(id)).state,'final');assert.deepEqual(f.records.map(r=>r.op),['create_task','link']);
  }finally{t.close();}
});

test('unknown absent task or partial task row stays unresolved across restart, never retries',async()=>{
  for(const opts of [{cut:'create_task',absent:true},{partial:true}]) {
    const f=fixture();let t=f.open();const id=t.propose(f.proposal());f.control(opts);
    assert.equal((await t.reconcile(id)).state,'uncertain');t.close();f.control({});t=f.open();try {
      assert.equal((await t.reconcile(id)).state,'uncertain');assert.equal(t.inbox.status().counts?.decided,0);assert.equal(f.records.length,opts.absent?0:1);
      assert.equal(t.db.prepare("SELECT state FROM triage_effects WHERE kind='create'").get()!.state,'attempted');
    }finally{t.close();}
  }
});

test('recipient replacement blocks assignment; malformed effects and budget excess rejected before mutation',async()=>{
  const f=fixture(),t=f.open();try {
    assert.throws(()=>t.propose({...f.proposal(),externalDestination:'not-allowed'} as Proposal),/Invalid proposal/);
    assert.throws(()=>t.propose(f.proposal('A','pass',true)),/Invalid proposal/);
    const id=t.propose(f.proposal('A','task',true));assert.throws(()=>t.propose(f.proposal('B','task',true)),/Research budget/);
    f.control({worker:'replacement'});assert.equal((await t.reconcile(id)).state,'uncertain');
    assert.deepEqual(f.records.map(r=>r.op),['create_task','link']);assert.equal(t.inbox.status().counts?.decided,0);
    f.control({});assert.equal((await t.reconcile(id)).state,'uncertain');assert.equal(f.records.length,2);
    t.propose(f.proposal('B'));t.propose(f.proposal('C'));assert.throws(()=>t.propose(f.proposal('D')),/Task budget/);
  }finally{t.close();}
});


test('source mandate excludes same-version unapproved source and blocks scope drift on resume',async()=>{
  const f=fixture(),t=f.open();try {
    t.inbox.registerSource({sourceKey:'unapproved',adapter:'local-jsonl',scopeFingerprint:'fixture',initialCutoff:'2025-01-01T00:00:00Z',mode:'all',policyVersion:'v1'});
    t.inbox.commitPage('unapproved',0,{nextCursor:'1',more:false,items:[{eventId:'A',revision:'1',conversationKey:'A',occurredAt:'2026-01-01T00:00:00Z',kind:'question',title:'Local library',excerpt:'Local summary',direct:true}]});
    assert.deepEqual(t.pending().map(x=>x.source_key),['org','org','org','org']);
    assert.throws(()=>t.propose({...f.proposal(),source_key:'unapproved'}),/not eligible/);
    const id=t.propose(f.proposal());
    t.db.prepare("UPDATE sources SET scope_fingerprint='changed' WHERE source_key='org'").run();
    assert.equal(t.pending().length,0);
    assert.equal((await t.reconcile(id)).state,'blocked');
    assert.equal(f.records.length,0);
  } finally {t.close();}
});

test('installation identity persists across reopen but differs across independent ledgers',async()=>{
  const f=fixture(),g=fixture();
  // Two independent inboxes using the very same mandate and host must not reuse effect IDs.
  let a=f.open();const id=a.propose(f.proposal('A','task',true));const installation=a.installationId;a.close();
  a=f.open();const b=new Triage(g.path,f.mandate,f.host);
  try {
    assert.equal(a.installationId,installation);assert.notEqual(b.installationId,installation);
    assert.equal(a.propose(f.proposal('A','task',true)),id);
    const other=b.propose(f.proposal('A','task',true));assert.notEqual(other,id);
    // Observe distinct deterministic create paths before either host effect can succeed.
    f.control({cut:'create_task',absent:true});
    await a.reconcile(id);await b.reconcile(other);
    const payload=(t:Triage)=>JSON.parse(String(t.db.prepare("SELECT payload FROM triage_effects WHERE kind='create'").get()!.payload));
    assert.notEqual(payload(a).path,payload(b).path);
    assert.notEqual(payload(a).body,payload(b).body);
  } finally {a.close();b.close();}
});
