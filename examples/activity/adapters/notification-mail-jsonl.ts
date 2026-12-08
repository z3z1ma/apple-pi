import { readBoundedExportPage } from './bounded-export-jsonl.ts';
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
  readPage(cursor:string|null,signal:AbortSignal):Promise<Page> {
    return readBoundedExportPage(this.#file,this.#scope,this.#cutoff,this.#pageSize,v=>this.#observation(v),cursor,signal);
  }
}
