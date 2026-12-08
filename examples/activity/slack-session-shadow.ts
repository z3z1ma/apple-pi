// Explicit passive acquisition authenticated by the human's own signed-in browser session.
// Importing has no side effects; no service, dispatch or wake follows from a run.
import type { Inbox } from './inbox.ts';
import { SlackAdapter, type SlackConfig } from './providers/slack.ts';
import { SlackWebReadClient } from './providers/slack-read-client.ts';
import { acquirePassive, validatePassive, type PassiveShadowConfig, type PassiveShadowResult } from './passive-shadow.ts';
import { validSlackSession, type SlackSession } from './slack-session.ts';

export interface SlackSessionShadowConfig extends SlackConfig, PassiveShadowConfig {
  approval: 'slack-session-history-shadow';
  pageSize: number;
}
/** One approved public, unshared channel; complete bounded window; no retry loop.
 * The session is the human's browser session, never written into the config, inbox or logs.
 */
export async function runSlackSessionShadow(inbox:Inbox,config:SlackSessionShadowConfig,session:SlackSession,
    fetchImpl:typeof fetch,signal:AbortSignal,now:()=>number=Date.now):Promise<PassiveShadowResult> {
  const start=now();
  if(!validSlackSession(session) || session.workspaceId!==config.workspaceId) throw new Error('invalid_slack_session');
  if(!validatePassive(config,start) || config.approval!=='slack-session-history-shadow' ||
      !Array.isArray(config.channelIds) || config.channelIds.length!==1 || !Number.isInteger(config.pageSize) ||
      config.pageSize<1 || config.pageSize>15) throw new Error('invalid_slack_session_shadow_config');
  const scope:SlackConfig={workspaceId:config.workspaceId,channelIds:[...config.channelIds],initialCutoff:config.initialCutoff,
    pageSize:config.pageSize,directUserId:config.directUserId};
  const client=new SlackWebReadClient({workspaceId:scope.workspaceId,channelIds:scope.channelIds,
    session:{token:session.token,cookie:session.cookie}},fetchImpl);
  const adapter=new SlackAdapter(client,scope,()=>start);
  return acquirePassive(inbox,'slack-shadow',config,scope,adapter,signal,start,now);
}
