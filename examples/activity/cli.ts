// Inert CLI: explicitly invoked with an activity database and command. Never discovers sources.
import { readFileSync } from 'node:fs';
import { Inbox } from './inbox.ts';
import { LocalJsonl } from './adapters/local-jsonl.ts';
import { NotificationMailJsonl } from './adapters/notification-mail-jsonl.ts';
import { NotificationExportJsonl } from './adapters/notification-export-jsonl.ts';
import { poll } from './poll.ts';

async function main() {
  const [path,command,...args]=process.argv.slice(2);
  if (!path||!command) throw new Error('usage');
  const inbox=new Inbox(path);
  try {
    switch(command) {
      case 'pending': console.log(JSON.stringify(inbox.listPending(args[0]?JSON.parse(args[0]):{}))); break;
      case 'status': console.log(JSON.stringify(inbox.status())); break;
      case 'conversation': console.log(JSON.stringify(inbox.getConversation(args[0],args[1]))); break;
      case 'decide': {
        const {source_key,event_id,revision,disposition,note,target_ref}=JSON.parse(args[0]);
        console.log(JSON.stringify(inbox.recordDecision({source_key,event_id,revision},{disposition,note,target_ref}))); break;
      }
      case 'poll': {
        const config=JSON.parse(readFileSync(args[0],'utf8'));
        if(!(config.adapter==='local-jsonl'||(['notification-mail-jsonl','notification-export-jsonl'].includes(config.adapter)&&config.mode==='list'))||typeof config.file!=='string') throw new Error('invalid_config');
        const controller=new AbortController();
        const stop=()=>controller.abort();
        process.once('SIGTERM',stop);process.once('SIGINT',stop);
        try {
          if(config.adapter==='notification-export-jsonl') {
            const adapter=new NotificationExportJsonl(config.file,config);
            await poll(inbox,adapter,{...config,scopeFingerprint:adapter.scopeFingerprint},controller.signal);
          } else await poll(inbox,config.adapter==='notification-mail-jsonl'?new NotificationMailJsonl(config.file,config):new LocalJsonl(config.file,config.pageSize,config.initialCutoff),config,controller.signal);}
        finally {process.off('SIGTERM',stop);process.off('SIGINT',stop);}
        break;
      }
      default: throw new Error('usage');
    }
  } finally {inbox.close();}
}
main().catch(()=>{console.error('activity: local command failed');process.exitCode=1;});
