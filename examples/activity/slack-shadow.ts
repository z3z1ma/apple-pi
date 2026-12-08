// Explicit, passive public-channel content acquisition. Importing has no side effects.
import type { Inbox } from './inbox.ts';
import { SlackAdapter, type SlackConfig } from './providers/slack.ts';
import { SlackWebReadClient } from './providers/slack-read-client.ts';
import { acquirePassive, validatePassive, type PassiveShadowConfig, type PassiveShadowResult } from './passive-shadow.ts';

export interface SlackShadowConfig extends SlackConfig, PassiveShadowConfig {
  approval: 'slack-public-history-shadow';
  pageSize: number;
}
/** Trusted operator approval must cover the message text, actor IDs and retention;
 * one public unshared channel, no pagination, no retry loop. Authorization is separate.
 */
export async function runSlackShadow(inbox:Inbox,config:SlackShadowConfig,authorization:string,
    fetchImpl:typeof fetch,signal:AbortSignal,now:()=>number=Date.now):Promise<PassiveShadowResult> {
  const start=now();
  if(!validatePassive(config,start) || config.approval!=='slack-public-history-shadow' ||
      !Array.isArray(config.channelIds) || config.channelIds.length!==1 || !Number.isInteger(config.pageSize) ||
      config.pageSize<1 || config.pageSize>15) throw new Error('invalid_slack_shadow_config');
  const scope:SlackConfig={workspaceId:config.workspaceId,channelIds:[...config.channelIds],initialCutoff:config.initialCutoff,
    pageSize:config.pageSize,directUserId:config.directUserId};
  const client=new SlackWebReadClient({workspaceId:scope.workspaceId,channelIds:scope.channelIds,authorization},fetchImpl);
  const adapter=new SlackAdapter(client,scope,()=>start);
  return acquirePassive(inbox,'slack-shadow',config,scope,adapter,signal,start,now);
}
