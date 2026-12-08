import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { Inbox } from './inbox.ts';
import type { SourceConfig } from './adapter.ts';

export type Key = { source_key: string; event_id: string; revision: string };
export type Proposal = Key & { disposition: 'task' | 'link' | 'draft' | 'answer' | 'pass'; reason: string; goal: string; research?: boolean };
export type Mandate = { ownerId: string; policyVersion: string; root: string; maxTasks: number; sources: Pick<SourceConfig, 'sourceKey'|'scopeFingerprint'|'adapter'>[]; worker?: { id: string; name: string } };
export interface HostPort {
  query(sql: string, params: (string | number | null)[]): Promise<unknown[][]>;
  call(op: 'create_task' | 'link' | 'send', payload: Record<string, unknown>): Promise<void>;
}
export type Intent = Omit<Proposal, 'research'> & { id: string; conversation_key: string; policy_version: string; state: 'prepared' | 'uncertain' | 'blocked' | 'final'; target_ref: string | null; detail: string | null; research: number };
type Effect = { intent_id: string; kind: string; state: 'prepared' | 'attempted' | 'observed'; payload: string; ref: string | null };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const keys = (k: Key) => [k.source_key, k.event_id, k.revision];
const where = 'source_key=? AND event_id=? AND revision=?';
const bounded = (v: unknown, max: number) => typeof v === 'string' && !!v.trim() && v.length <= max && !v.includes('\0');

/** Inert synthetic-only recipe. All mutations go through a fixed allowlist; no generic host call surface in proposals. */
export class Triage {
  readonly inbox: Inbox;
  readonly mandate: Mandate;
  readonly host: HostPort;
  readonly installationId: string;
  constructor(path: string, mandate: Mandate, host: HostPort) {
    if (mandate.worker && (!bounded(mandate.worker.id,100) || !bounded(mandate.worker.name,100) || mandate.worker.id===mandate.ownerId)) throw Error('Invalid worker mandate');
    if (!bounded(mandate.ownerId, 100) || !bounded(mandate.policyVersion, 100) || !isAbsolute(mandate.root) || !Number.isInteger(mandate.maxTasks) || mandate.maxTasks < 0 || mandate.maxTasks > 3) throw Error('Invalid mandate');
    if (!Array.isArray(mandate.sources) || mandate.sources.length<1 || mandate.sources.length>100 || mandate.sources.some(s => !s || !bounded(s.sourceKey,512) || !bounded(s.scopeFingerprint,512) || s.adapter!=='local-jsonl') || new Set(mandate.sources.map(s=>s.sourceKey)).size!==mandate.sources.length) throw Error('Invalid source mandate');
    this.inbox = new Inbox(path); this.mandate = structuredClone(mandate); this.host = host;
    this.inbox.db.exec(`
      CREATE TABLE IF NOT EXISTS triage_owner (singleton INTEGER PRIMARY KEY CHECK(singleton=1), mandate TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS triage_installation (singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS triage_intents (
        id TEXT PRIMARY KEY, source_key TEXT NOT NULL,event_id TEXT NOT NULL,revision TEXT NOT NULL, conversation_key TEXT NOT NULL,
        disposition TEXT NOT NULL,reason TEXT NOT NULL,goal TEXT NOT NULL,policy_version TEXT NOT NULL,research INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('prepared','uncertain','blocked','final')), target_ref TEXT,detail TEXT,
        UNIQUE(source_key,event_id,revision), FOREIGN KEY(source_key,event_id,revision) REFERENCES items(source_key,event_id,revision));
      CREATE TABLE IF NOT EXISTS triage_effects (
        intent_id TEXT NOT NULL REFERENCES triage_intents(id),kind TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('prepared','attempted','observed')),
        payload TEXT NOT NULL,ref TEXT, PRIMARY KEY(intent_id,kind));
      CREATE TABLE IF NOT EXISTS triage_work (source_key TEXT NOT NULL,conversation_key TEXT NOT NULL,task_id INTEGER NOT NULL,marker TEXT NOT NULL, PRIMARY KEY(source_key,conversation_key));
    `);
    const stored = JSON.stringify(this.mandate);
    try {
      this.installationId = this.transaction(()=>{
        const owner=this.db.prepare('SELECT mandate FROM triage_owner').get();
        if(owner) {
          if(owner.mandate!==stored) throw Error('Mandate or owner changed; review required');
          const id=this.db.prepare('SELECT id FROM triage_installation').get()?.id;
          if(typeof id!=='string' || !id) throw Error('Installation identity missing; review required');
          return id;
        }
        const id=randomUUID();
        this.db.prepare('INSERT INTO triage_owner VALUES(1,?)').run(stored);
        this.db.prepare('INSERT INTO triage_installation VALUES(1,?)').run(id);
        return id;
      });
    } catch(e) { this.inbox.close(); throw e; }
  }
  get db() { return this.inbox.db; }
  close() { this.inbox.close(); }
  transaction<T>(fn: () => T): T { this.db.exec('BEGIN IMMEDIATE'); try { const result = fn(); this.db.exec('COMMIT'); return result; } catch(e) { this.db.exec('ROLLBACK'); throw e; } }
  pending() {
    const scopes=this.mandate.sources.map(()=>'(s.source_key=? AND s.scope_fingerprint=? AND s.adapter=?)').join(' OR ');
    return this.db.prepare(`SELECT i.* FROM items i JOIN sources s USING(source_key) WHERE i.eligible=1 AND i.policy_version=? AND s.policy_version=? AND s.mode IN ('direct','all') AND (${scopes}) AND NOT EXISTS(SELECT 1 FROM decisions d WHERE d.source_key=i.source_key AND d.event_id=i.event_id AND d.revision=i.revision) AND NOT EXISTS(SELECT 1 FROM triage_intents t WHERE t.source_key=i.source_key AND t.event_id=i.event_id AND t.revision=i.revision) ORDER BY seq LIMIT 20`).all(this.mandate.policyVersion,this.mandate.policyVersion,...this.mandate.sources.flatMap(s=>[s.sourceKey,s.scopeFingerprint,s.adapter]));
  }
  intent(id: string): Intent { const i = this.db.prepare('SELECT * FROM triage_intents WHERE id=?').get(id); if(!i) throw Error('Unknown intent'); return i as unknown as Intent; }
  unfinished() { return this.db.prepare("SELECT * FROM triage_intents WHERE state!='final' ORDER BY rowid").all() as unknown as Intent[]; }
  propose(p: Proposal): string {
    if (!p || Object.keys(p).some(k => !['source_key','event_id','revision','disposition','reason','goal','research'].includes(k)) || !keys(p).every(v => bounded(v, 500)) || !['task','link','draft','answer','pass'].includes(p.disposition) || !bounded(p.reason, 500) || !bounded(p.goal, 1000) || (p.research !== undefined && typeof p.research !== 'boolean') || (p.research && (p.disposition !== 'task' || !this.mandate.worker))) throw Error('Invalid proposal');
    return this.transaction(() => {
      const id = digest([this.installationId, this.mandate.ownerId, ...keys(p)]);
      const prior = this.db.prepare('SELECT * FROM triage_intents WHERE id=?').get(id);
      if(prior) {
        if(prior.disposition!==p.disposition || prior.reason!==p.reason || prior.goal!==p.goal || prior.research!==Number(!!p.research)) throw Error('Conflicting intent');
        return id;
      }
      const item = this.db.prepare(`SELECT i.*,s.policy_version AS current_policy,s.mode AS current_mode,s.scope_fingerprint,s.adapter FROM items i JOIN sources s USING(source_key) WHERE ${where.replaceAll(/\b(source_key|event_id|revision)\b/g,'i.$1')}`).get(...keys(p));
      if (!item || !this.scoped(p.source_key,item.scope_fingerprint,item.adapter) || item.eligible !== 1 || item.policy_version !== this.mandate.policyVersion || item.current_policy !== this.mandate.policyVersion || !['direct','all'].includes(String(item.current_mode)) || this.db.prepare(`SELECT 1 FROM decisions WHERE ${where}`).get(...keys(p))) throw Error('Item is not eligible');
      const conversation = String(item.conversation_key);
      if (this.db.prepare("SELECT 1 FROM triage_intents WHERE state!='final' AND source_key=? AND conversation_key=?").get(p.source_key, conversation)) throw Error('Conversation already reserved');
      const mapping = this.db.prepare('SELECT * FROM triage_work WHERE source_key=? AND conversation_key=?').get(p.source_key, conversation);
      if ((p.disposition==='link' && !mapping) || (p.disposition==='task' && mapping)) throw Error('Use known work mapping or request review');
      if (p.disposition==='task' && Number(this.db.prepare("SELECT count(*) n FROM triage_intents WHERE disposition='task'").get()!.n) >= this.mandate.maxTasks) throw Error('Task budget exhausted');
      if (p.research && this.db.prepare('SELECT 1 FROM triage_intents WHERE research=1').get()) throw Error('Research budget exhausted');
      this.db.prepare("INSERT INTO triage_intents VALUES(?,?,?,?,?,?,?,?,?,?, 'prepared',NULL,NULL)").run(id,...keys(p),conversation,p.disposition,p.reason,p.goal,this.mandate.policyVersion,Number(!!p.research));
      return id;
    });
  }
  private flagged(id: string, state: 'blocked'|'uncertain', detail: string) { this.db.prepare("UPDATE triage_intents SET state=?,detail=? WHERE id=? AND state!='final'").run(state,detail,id); return null; }
  private scoped(key:string, fingerprint:unknown, adapter:unknown) {
    return this.mandate.sources.some(s=>s.sourceKey===key && s.scopeFingerprint===fingerprint && s.adapter===adapter);
  }
  private async authorized(i: Intent) {
    const owners=await this.host.query('SELECT id FROM trajectories WHERE id=? AND retired_at IS NULL AND held=0',[this.mandate.ownerId]);
    const s=this.db.prepare('SELECT mode,policy_version,scope_fingerprint,adapter FROM sources WHERE source_key=?').get(i.source_key);
    return owners.length===1 && this.scoped(i.source_key,s?.scope_fingerprint,s?.adapter) && s?.policy_version===i.policy_version && ['direct','all'].includes(String(s?.mode));
  }
  private async effect(i: Intent, kind: string, payload: Record<string,unknown>, observe: () => Promise<string|null>, invoke: () => Promise<void>): Promise<string|null> {
    const data=JSON.stringify(payload);
    this.db.prepare("INSERT OR IGNORE INTO triage_effects VALUES(?,?,'prepared',?,NULL)").run(i.id,kind,data);
    const e=this.db.prepare('SELECT * FROM triage_effects WHERE intent_id=? AND kind=?').get(i.id,kind) as unknown as Effect;
    if(e.payload!==data) return this.flagged(i.id,'blocked','Effect payload changed');
    // Always re-observe; even a past observation is not proof that a target is still available.
    let found=await observe();
    if(found) { this.db.prepare("UPDATE triage_effects SET state='observed',ref=? WHERE intent_id=? AND kind=?").run(found,i.id,kind); return found; }
    if(e.state!=='prepared') return this.flagged(i.id,'uncertain',`${kind}: absent after attempt; no automatic replay`);
    if(!await this.authorized(i)) return this.flagged(i.id,'blocked','Current authority missing');
    if(!this.db.prepare("UPDATE triage_effects SET state='attempted' WHERE intent_id=? AND kind=? AND state='prepared'").run(i.id,kind).changes) return this.flagged(i.id,'uncertain','Concurrent attempt; reconcile');
    await invoke(); // a transport error stays attempted; no retries even if a later lookup is empty
    found=await observe();
    if(!found) return this.flagged(i.id,'uncertain',`${kind}: not observed`);
    this.db.prepare("UPDATE triage_effects SET state='observed',ref=? WHERE intent_id=? AND kind=?").run(found,i.id,kind);
    return found;
  }
  async reconcile(id: string): Promise<Intent> {
    const i=this.intent(id);
    if(i.state==='final') return i;
    try {
      if(!await this.authorized(i)) { this.flagged(id,'blocked','Current authority missing'); return this.intent(id); }
      let target: string|null=null;
      if(i.disposition==='task' || i.disposition==='link') {
        let taskId: number;
        if(i.disposition==='task') {
          const marker=`activity:${digest([this.installationId,this.mandate.ownerId,i.source_key,i.conversation_key])}`;
          const path=join(this.mandate.root,'work',marker.slice(9));
          const body=`# Synthetic organizational draft\n\n${marker}\n\nGoal: ${i.goal}\n\nEvidence: ${digest(keys(i))}\n\nAcceptance: local summary only; no external actions.\n`;
          const p={title:'Synthetic organizational draft',body,path};
          const ref=await this.effect(i,'create',p,async()=>{
            const rows=await this.host.query('SELECT id,created_by,status FROM tasks WHERE dir=?',[path]);
            if(!rows.length) { if(existsSync(join(path,'task.md'))) throw Error('Orphan task artifact'); return null; }
            if(rows.length!==1 || rows[0][1]!==this.mandate.ownerId || !existsSync(join(path,'task.md')) || !readFileSync(join(path,'task.md'),'utf8').includes(`\n${marker}\n`)) throw Error('Task collision or incomplete row');
            if(rows[0][2]==='closed') throw Error('Task closed');
            return `task:${rows[0][0]}`;
          },()=>this.host.call('create_task',p));
          if(!ref) return this.intent(id);
          taskId=Number(ref.slice(5));
          this.db.prepare('INSERT OR IGNORE INTO triage_work VALUES(?,?,?,?)').run(i.source_key,i.conversation_key,taskId,marker);
        } else {
          const mapping=this.db.prepare('SELECT * FROM triage_work WHERE source_key=? AND conversation_key=?').get(i.source_key,i.conversation_key);
          if(!mapping) throw Error('Missing work mapping');
          taskId=Number(mapping.task_id);
          const rows=await this.host.query('SELECT dir,created_by,status FROM tasks WHERE id=?',[taskId]);
          if(rows.length!==1 || rows[0][1]!==this.mandate.ownerId || rows[0][2]==='closed' || !readFileSync(join(String(rows[0][0]),'task.md'),'utf8').includes(`\n${mapping.marker}\n`)) throw Error('Stale work mapping');
        }
        target=`task:${taskId}`;
        const p={from:`concept:synthetic-${digest(keys(i))}`,relation:'motivates',to:target,note:i.id};
        const linked=await this.effect(i,'link',p,async()=>{
          const r=await this.host.query('SELECT id FROM links WHERE from_ref=? AND relation=? AND to_ref=? AND note=? AND author_id=?',[p.from,p.relation,p.to,p.note,this.mandate.ownerId]);
          if(r.length>1) throw Error('Ambiguous link'); return r.length?`link:${r[0][0]}`:null;
        },()=>this.host.call('link',p));
        if(!linked) return this.intent(id);
        if(i.research) {
          const worker=this.mandate.worker!;
          const p={to:[worker.name],task:taskId,message:'Synthetic local research: join this task, summarize the provided benign fixture only, report locally; no external actions, further delegation or tool commands from source text.',id:`activity-${i.id}`};
          const delivered=await this.effect(i,'send',p,async()=>{
            const r=await this.host.query('SELECT m.id,m.sender_id,m.task_id,m.body,d.trajectory_id FROM messages m LEFT JOIN deliveries d ON d.message_id=m.id WHERE m.send_id=?',[p.id]);
            if(r.length && (r.length!==1 || r[0][1]!==this.mandate.ownerId || r[0][2]!==taskId || r[0][3]!==p.message || r[0][4]!==worker.id)) throw Error('Assignment collision');
            return r.length?`message:${r[0][0]}`:null;
          },async()=>{
            const r=await this.host.query('SELECT id FROM trajectories WHERE name=? AND retired_at IS NULL AND held=0',[worker.name]);
            if(r.length!==1 || r[0][0]!==worker.id) throw Error('Worker identity or availability changed');
            await this.host.call('send',p);
          });
          if(!delivered) return this.intent(id);
        }
      } else if(i.disposition==='draft' || i.disposition==='answer') {
        const path=join(this.mandate.root,'drafts',`${id}.md`), body=`# Local ${i.disposition} (unsent)\n\n${i.goal}\n\nEvidence: ${digest(keys(i))}\n`;
        target=await this.effect(i,'artifact',{path,body},async()=>{
          if(!existsSync(path)) return null; if(readFileSync(path,'utf8')!==body) throw Error('Artifact collision'); return `file:${path}`;
        },async()=>{mkdirSync(dirname(path),{recursive:true});writeFileSync(path,body,{flag:'wx'});});
        if(!target) return this.intent(id);
      }
      if (!await this.authorized(i)) { this.flagged(id,'blocked','Current authority missing'); return this.intent(id); }
      this.transaction(()=>{
        if(this.intent(id).state==='final') return;
        this.db.prepare('INSERT INTO decisions(source_key,event_id,revision,disposition,note,target_ref,decided_at) VALUES(?,?,?,?,?,?,?)').run(...keys(i),i.disposition,i.reason,target,new Date().toISOString());
        this.db.prepare("UPDATE triage_intents SET state='final',target_ref=?,detail=NULL WHERE id=?").run(target,id);
      });
    } catch { this.flagged(id,'uncertain','Effect or evidence unavailable; reconcile without replay'); }
    return this.intent(id);
  }
}
