// Explicit, passive current-page metadata acquisition. Importing has no side effects.
import type { Inbox } from './inbox.ts';
import { ConfluenceMetadata, type ConfluenceScope } from './providers/confluence.ts';
import { ConfluenceCloudReadClient } from './providers/confluence-read-client.ts';
import { acquirePassive, validatePassive, type PassiveShadowConfig, type PassiveShadowResult } from './passive-shadow.ts';

export interface ConfluenceShadowConfig extends ConfluenceScope, PassiveShadowConfig {
  approval: 'confluence-metadata-shadow';
}
/** Trusted operator approval must cover exact origin, tenant, space IDs, titles and retention.
 * One complete bounded metadata window, no continuation or retry loop. Authorization is separate.
 */
export async function runConfluenceShadow(inbox:Inbox,config:ConfluenceShadowConfig,authorization:string,
    fetchImpl:typeof fetch,signal:AbortSignal,now:()=>number=Date.now):Promise<PassiveShadowResult> {
  const start=now();
  if(!validatePassive(config,start) || config.approval!=='confluence-metadata-shadow' || !Array.isArray(config.spaceIds))
    throw new Error('invalid_confluence_shadow_config');
  const scope:ConfluenceScope={tenantId:config.tenantId,origin:config.origin,spaceIds:[...config.spaceIds].sort(),
    initialCutoff:config.initialCutoff,overlapMs:config.overlapMs,pageSize:config.pageSize};
  const client=new ConfluenceCloudReadClient({origin:scope.origin,tenantId:scope.tenantId,spaceIds:scope.spaceIds,authorization},fetchImpl);
  const adapter=new ConfluenceMetadata(scope,client,()=>start);
  return acquirePassive(inbox,'confluence-shadow',config,scope,adapter,signal,start,now);
}
