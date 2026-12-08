import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { SourceError, type Observation, type Page } from '../adapter.ts';
const MAX_FILE=16*1024*1024;
const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
// Internal bounded local export reader. Only complete newline-terminated records advance.
export async function readBoundedExportPage(file:string,scope:string,cutoff:number,pageSize:number,observation:(value:unknown)=>Observation,cursor:string|null,signal:AbortSignal):Promise<Page> {
  signal.throwIfAborted();
  try {
    const fh=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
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
          const c=JSON.parse(cursor);
          if(c.scope!==scope||c.dev!==dev||c.ino!==ino||typeof c.offset!=='number'||!Number.isSafeInteger(c.offset)||c.offset<0||c.offset>b.length||(c.offset>0&&b[c.offset-1]!==10)||digest(b.subarray(0,c.offset))!==c.hash) throw new Error();
          offset=c.offset;
        } catch {throw new SourceError('cursor_gap',true);}
      }
      const items:Observation[]=[];
      for(let lines=0;lines<pageSize;lines++) {
        signal.throwIfAborted();
        const end=b.indexOf(10,offset);
        if(end===-1) {
          if(b.length-offset>65536) throw new SourceError('invalid_record',true);
          break; // Await a full newline-terminated export record.
        }
        if(end-offset>65536) throw new SourceError('invalid_record',true);
        let o:Observation;
        try {o=observation(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(offset,end))));}
        catch {throw new SourceError('invalid_record',true);}
        if(Date.parse(o.occurredAt)>=cutoff) items.push(o);
        offset=end+1;
      }
      return {items,nextCursor:JSON.stringify({scope:scope,dev,ino,offset,hash:digest(b.subarray(0,offset))}),more:b.indexOf(10,offset)!==-1};
    } finally {await fh.close();}
  } catch(e) {
    signal.throwIfAborted();
    if(e instanceof SourceError) throw e;
    throw new SourceError('export_unavailable'); // Never leak paths or contents in errors.
  }
}
