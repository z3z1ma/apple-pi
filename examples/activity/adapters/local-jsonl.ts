import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { normalize, SourceError } from '../adapter.ts';
import type { Observation, Page, SourceAdapter } from '../adapter.ts';

// Bounded synthetic append-only file. Cursor binds inode and entire acknowledged prefix.
// Full-prefix verification is intentionally O(file size), with a hard fixture size ceiling.
const MAX_FILE = 16 * 1024 * 1024;
const digest = (b:Buffer) => createHash('sha256').update(b).digest('hex');
interface Cursor { dev:string; ino:string; offset:number; hash:string }
export class LocalJsonl implements SourceAdapter {
  readonly file:string; readonly pageSize:number; readonly initialCutoff:number;
  constructor(file:string, pageSize=100, initialCutoff='1970-01-01T00:00:00Z') {
    if (!Number.isInteger(pageSize) || pageSize<1 || pageSize>1000 || !Number.isFinite(Date.parse(initialCutoff))) throw new Error('invalid_config');
    this.file=file; this.pageSize=pageSize; this.initialCutoff=Date.parse(initialCutoff);
  }
  async readPage(cursor:string|null, signal:AbortSignal):Promise<Page> {
    signal.throwIfAborted();
    const fh = await open(this.file,'r');
    try {
      const stat = await fh.stat({bigint:true});
      if (!stat.isFile() || stat.size>BigInt(MAX_FILE)) throw new SourceError('fixture_size',true);
      const dev=String(stat.dev), ino=String(stat.ino);
      const b=Buffer.alloc(Number(stat.size));
      let pos=0;
      while(pos<b.length) {
        signal.throwIfAborted();
        const {bytesRead}=await fh.read(b,pos,b.length-pos,pos);
        if (!bytesRead) throw new SourceError('cursor_gap',true);
        pos+=bytesRead;
      }
      let offset=0;
      if(cursor!==null) {
        let c:Cursor;
        try { c=JSON.parse(cursor); } catch { throw new SourceError('cursor_gap',true); }
        if (!c || c.dev!==dev || c.ino!==ino || !Number.isSafeInteger(c.offset) || c.offset<0 || c.offset>b.length || (c.offset>0 && b[c.offset-1]!==10) || digest(b.subarray(0,c.offset))!==c.hash) throw new SourceError('cursor_gap',true);
        offset=c.offset;
      }
      const items:Observation[]=[];
      let lines=0;
      while(lines<this.pageSize) {
        signal.throwIfAborted();
        const end=b.indexOf(10,offset);
        if(end===-1) break; // incomplete tail not acknowledged
        let o:Observation;
        if(end-offset>65536) throw new SourceError('invalid_record',true);
        try { o=normalize(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(offset,end)))); }
        catch { throw new SourceError('invalid_record',true); }
        if(Date.parse(o.occurredAt)>=this.initialCutoff) items.push(o);
        offset=end+1; lines++;
      }
      return {items,nextCursor:JSON.stringify({dev,ino,offset,hash:digest(b.subarray(0,offset))}),more:b.indexOf(10,offset)!==-1};
    } finally { await fh.close(); }
  }
}
