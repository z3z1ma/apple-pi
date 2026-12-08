// Explicit personal notifications acquisition, passive and read-only.
import type { Inbox } from './inbox.ts';
import { GitHubAttentionAdapter, validGitHubAttentionConfig, type GitHubAttentionConfig } from './providers/github-attention.ts';
import { GitHubAttentionRestClient } from './providers/github-attention-client.ts';
import { acquirePassive, validatePassive, type PassiveShadowConfig, type PassiveShadowResult } from './passive-shadow.ts';

export interface GitHubAttentionShadowConfig extends GitHubAttentionConfig, PassiveShadowConfig {
  approval:'github-personal-notifications';
}
/** Operator approval covers the authenticated account, native subscriptions, local retention and expiry. */
export async function runGitHubAttention(inbox:Inbox,config:GitHubAttentionShadowConfig,authorization:string,
    fetchImpl:typeof fetch,signal:AbortSignal,now:()=>number=Date.now):Promise<PassiveShadowResult> {
  const start=now();
  if(!validatePassive(config,start)||config.approval!=='github-personal-notifications'||!validGitHubAttentionConfig(config)) throw new Error('invalid_github_attention_config');
  const scope:GitHubAttentionConfig={accountKey:config.accountKey,initialCutoff:config.initialCutoff,pageSize:config.pageSize,maxPages:config.maxPages};
  const client=new GitHubAttentionRestClient({authorization},fetchImpl);
  const adapter=new GitHubAttentionAdapter(client,scope,()=>start);
  return acquirePassive(inbox,'github-attention',config,scope,adapter,signal,start,now);
}
