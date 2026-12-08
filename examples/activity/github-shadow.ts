// Explicit, passive ordinary-collaboration notification acquisition. No import-time effects.
import type { Inbox } from './inbox.ts';
import { SourceError, type SourceAdapter, type Observation } from './adapter.ts';
import { GitHubAdapter, scopedRepositories, type GitHubConfig } from './providers/github.ts';
import { GitHubRestReadClient } from './providers/github-read-client.ts';
import { acquirePassive, validatePassive, type PassiveShadowConfig, type PassiveShadowResult } from './passive-shadow.ts';

export interface GitHubShadowConfig extends GitHubConfig, PassiveShadowConfig {
  approval: 'github-notification-shadow';
  pageSize: number;
}
const MAX_PAGES=10;
/** Trusted approval must cover the authenticated identity, explicit repository list,
 * ordinary collaboration notification titles, local retention and access expiry. */
export async function runGitHubShadow(inbox:Inbox,config:GitHubShadowConfig,authorization:string,
    fetchImpl:typeof fetch,signal:AbortSignal,now:()=>number=Date.now):Promise<PassiveShadowResult> {
  const start=now();
  if(!validatePassive(config,start) || config.approval!=='github-notification-shadow' ||
    !scopedRepositories(config.organization,config.repositories) || config.repositories.length>5 ||
    !Number.isInteger(config.pageSize) || config.pageSize<1 || config.pageSize>20 ||
    Date.parse(config.initialCutoff)%1000!==0) throw new Error('invalid_github_shadow_config');
  const scope:GitHubConfig={organization:config.organization.toLowerCase(),repositories:config.repositories.map(r=>r.toLowerCase()).sort(),
    initialCutoff:config.initialCutoff,pageSize:config.pageSize};
  const client=new GitHubRestReadClient({organization:scope.organization,repositories:scope.repositories,authorization},fetchImpl);
  const adapter=new GitHubAdapter(client,scope,()=>start);
  const window:SourceAdapter={async readPage(cursor,deadline){
    const items:Observation[]=[];
    for(let i=0;i<MAX_PAGES;i++) {
      deadline.throwIfAborted();
      const page=await adapter.readPage(cursor,deadline);
      deadline.throwIfAborted();
      items.push(...page.items);
      if(!page.more) return {items,nextCursor:page.nextCursor,more:false};
      if(cursor===page.nextCursor) throw new SourceError('cursor_stalled',true);
      cursor=page.nextCursor;
    }
    throw new SourceError('github_shadow_incomplete',true);
  }};
  return acquirePassive(inbox,'github-shadow',config,scope,window,signal,start,now);
}
