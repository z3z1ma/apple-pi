import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { Triage, type HostPort, type Mandate, type Proposal } from './triage.ts';

// Only the host's own loopback API, never a URL or destination taken from a feed.
function localHost(): HostPort {
  const base = new URL(process.env.APPLE_PI_URL ?? '');
  const token = process.env.APPLE_PI_TOKEN;
  if (base.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(base.hostname) || !token || base.username || base.password) throw Error('Local host required');
  async function operation(op: string, args: unknown) {
    const response=await fetch(new URL(`/api/ops/${op}`,base),{method:'POST',headers:{Authorization:`Bearer ${token}`, 'Content-Type':'application/json'},body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw Error('Host operation unavailable');
    return response.text();
  }
  return { async query(query,params) {return JSON.parse(await operation('introspect',{query,params})).rows;},async call(op,payload){await operation(op,payload);} };
}
const [db, config, command, raw] = process.argv.slice(2);
if (!db || !config || !isAbsolute(db) || !isAbsolute(config)) throw Error('Explicit absolute DB and mandate paths required');
const mandate=JSON.parse(readFileSync(config,'utf8')) as Mandate;
if(process.env.APPLE_PI_TRAJECTORY!==mandate.ownerId) throw Error('Wrong dispatcher identity');
const triage=new Triage(db,mandate,localHost());
try {
  switch(command) {
    case 'pending': console.log(JSON.stringify(triage.pending())); break;
    case 'reconcile': for(const i of triage.unfinished()) console.log(JSON.stringify(await triage.reconcile(i.id))); break;
    case 'propose': {
      if(triage.unfinished().length) throw Error('Reconcile unfinished intents before proposing new work');
      const id=triage.propose(JSON.parse(raw) as Proposal); console.log(JSON.stringify(await triage.reconcile(id))); break;
    }
    default: throw Error('Expected pending, reconcile or propose');
  }
} finally {triage.close();}
