import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { normalize, SourceError, validText, type Observation, type Page, type SourceAdapter } from '../adapter.ts';
import { readBoundedExportPage } from './bounded-export-jsonl.ts';

export interface NotificationExportConfig {
  provider:string;
  accountKey:string; // Human-assigned non-secret namespace, not provider credentials.
  initialCutoff:string;
  pageSize?:number;
}
const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
const label=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(v);
const time=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const fields=['provider','accountKey','itemId','revision','timestamp','summary'];
/** Imports human-reviewed visible summaries only. No provider transport or native state claims. */
export class NotificationExportJsonl implements SourceAdapter {
  readonly #file:string;
  readonly #scope:string;
  readonly #provider:string;
  readonly #accountKey:string;
  readonly #cutoff:number;
  readonly #pageSize:number;
  constructor(file:string,config:NotificationExportConfig) {
    const size=config?.pageSize??100;
    if(typeof file!=='string'||!isAbsolute(file)||file.includes('\0')||!config||!label(config.provider)||!label(config.accountKey)||!time(config.initialCutoff)||!Number.isInteger(size)||size<1||size>1000) throw new SourceError('invalid_config',true);
    this.#file=file;this.#provider=config.provider;this.#accountKey=config.accountKey;
    this.#cutoff=Date.parse(config.initialCutoff);this.#pageSize=size;
    this.#scope=digest(JSON.stringify(['notification-export-jsonl-v1',file,this.#provider,this.#accountKey,config.initialCutoff,size]));
  }
  get scopeFingerprint():string {return this.#scope;}
  #observation(v:unknown):Observation {
    if(!v||typeof v!=='object'||Array.isArray(v)) throw new SourceError('invalid_record',true);
    const r=v as Record<string,unknown>;
    if(Object.keys(r).length!==fields.length||Object.keys(r).some(k=>!fields.includes(k))||r.provider!==this.#provider||r.accountKey!==this.#accountKey||!validText(r.itemId,512)||!validText(r.revision,512)||!time(r.timestamp)||!validText(r.summary,8000)) throw new SourceError('invalid_record',true);
    const eventId=`notification:${digest(JSON.stringify([this.#provider,this.#accountKey,r.itemId]))}`;
    return normalize({eventId,revision:r.revision,conversationKey:eventId,occurredAt:r.timestamp,
      kind:`${this.#provider}.notification-export`,title:'Human-curated notification',
      excerpt:`Manual export — selected visible summary; not live inbox or read state.\n${r.summary}`,direct:false});
  }
  readPage(cursor:string|null,signal:AbortSignal):Promise<Page> {
    return readBoundedExportPage(this.#file,this.#scope,this.#cutoff,this.#pageSize,v=>this.#observation(v),cursor,signal);
  }
}
