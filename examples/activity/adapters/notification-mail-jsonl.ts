import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { normalize, SourceError, validText, type Observation, type Page, type SourceAdapter } from '../adapter.ts';

export type MailNotificationProvider = 'slack' | 'jira' | 'confluence';
export interface NotificationMailConfig {
  provider: MailNotificationProvider;
  accountKey: string; // Operator's non-secret label for the personal mail intake.
  initialCutoff: string;
  pageSize?: number;
}
const MAX_FILE=16*1024*1024;
const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
function time(v:unknown):v is string {
  return typeof v==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v;
}
function label(v:unknown):v is string {return typeof v==='string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v);}
function record(v:unknown):Record<string,unknown> {
  if(!v||typeof v!=='object'||Array.isArray(v)) throw new SourceError('invalid_record',true);
  return v as Record<string,unknown>;
}
const fields=['provider','accountKey','mailId','receivedAt','subject','excerpt'];
/** Only explicit human-curated local export. No mail access, provider lookup,
 * sender verification, read-state assumptions, or local relevance inference. */
export class NotificationMailJsonl implements SourceAdapter {
  readonly #file:string;
  readonly #scope:string;
  readonly #provider:MailNotificationProvider;
  readonly #accountKey:string;
  readonly #cutoff:number;
  readonly #pageSize:number;
  constructor(file:string,config:NotificationMailConfig) {
    const size=config?.pageSize??100;
    if(typeof file!=='string'||!isAbsolute(file)||file.includes('\0')||!config||!['slack','jira','confluence'].includes(config.provider)||!label(config.accountKey)||!time(config.initialCutoff)||!Number.isInteger(size)||size<1||size>1000) throw new SourceError('invalid_config',true);
    this.#file=file;this.#provider=config.provider;this.#accountKey=config.accountKey;
    this.#cutoff=Date.parse(config.initialCutoff);this.#pageSize=size;
    this.#scope=digest(JSON.stringify(['notification-mail-jsonl-v1',file,this.#provider,this.#accountKey,config.initialCutoff,size]));
  }
  #observation(v:unknown):Observation {
    const r=record(v);
    if(Object.keys(r).length!==fields.length||Object.keys(r).some(k=>!fields.includes(k))||r.provider!==this.#provider||r.accountKey!==this.#accountKey||!validText(r.mailId,512)||!time(r.receivedAt)||!validText(r.subject,1024,true)||!validText(r.excerpt,8000,true)) throw new SourceError('invalid_record',true);
    const eventId=`mail:${digest(JSON.stringify([this.#provider,this.#accountKey,r.mailId]))}`;
    return normalize({eventId,revision:'mail-v1',conversationKey:eventId,occurredAt:r.receivedAt,
      kind:`${this.#provider}.notification-email`,title:r.subject,
      excerpt:`Imported notification email — partial delivery; not native inbox or read state.\n${r.excerpt}`,direct:false});
  }
  async readPage(cursor:string|null,signal:AbortSignal):Promise<Page> {
    signal.throwIfAborted();
    try {
      const fh=await open(this.#file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try {
        const stat=await fh.stat({bigint:true});
        if(!stat.isFile()||stat.size>BigInt(MAX_FILE)) throw new SourceError('export_size',true);
        const dev=String(stat.dev),ino=String(stat.ino),b=Buffer.alloc(Number(stat.size));
        for(let pos=0;pos<b.length;) {
          signal.throwIfAborted();
          const {bytesRead}=await fh.read(b,pos,b.length-pos,pos);
          if(!bytesRead) throw new SourceError('cursor_gap',true);
          pos+=bytesRead;
        }
        const after=await fh.stat({bigint:true});
        if(after.size!==stat.size||after.mtimeNs!==stat.mtimeNs||after.ctimeNs!==stat.ctimeNs) throw new SourceError('export_changed');
        let offset=0;
        if(cursor!==null) {
          try {
            if(cursor.length>1024) throw new Error();
            const c=record(JSON.parse(cursor));
            if(c.scope!==this.#scope||c.dev!==dev||c.ino!==ino||typeof c.offset!=='number'||!Number.isSafeInteger(c.offset)||c.offset<0||c.offset>b.length||(c.offset>0&&b[c.offset-1]!==10)||digest(b.subarray(0,c.offset))!==c.hash) throw new Error();
            offset=c.offset;
          } catch {throw new SourceError('cursor_gap',true);}
        }
        const items:Observation[]=[];
        for(let lines=0;lines<this.#pageSize;lines++) {
          signal.throwIfAborted();
          const end=b.indexOf(10,offset);
          if(end===-1) {
            if(b.length-offset>65536) throw new SourceError('invalid_record',true);
            break; // Await a full newline-terminated export record.
          }
          if(end-offset>65536) throw new SourceError('invalid_record',true);
          let o:Observation;
          try {o=this.#observation(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(offset,end))));}
          catch {throw new SourceError('invalid_record',true);}
          if(Date.parse(o.occurredAt)>=this.#cutoff) items.push(o);
          offset=end+1;
        }
        return {items,nextCursor:JSON.stringify({scope:this.#scope,dev,ino,offset,hash:digest(b.subarray(0,offset))}),more:b.indexOf(10,offset)!==-1};
      } finally {await fh.close();}
    } catch(e) {
      signal.throwIfAborted();
      if(e instanceof SourceError) throw e;
      throw new SourceError('export_unavailable'); // Never leak paths or contents in errors.
    }
  }
}
