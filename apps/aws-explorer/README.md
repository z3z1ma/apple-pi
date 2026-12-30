# AWS Explorer

**What else touches this resource?** Inspect a regional inventory, follow references between services, and put the evidence behind a proposed change in front of an agent. The sample is local and fictional. Opening the app doesn’t run the CLI, contact AWS, start a model or enable background work.

![A sample EC2 instance with incoming and outgoing references and its configuration](preview.webp)

## Try it without AWS

Open **Apps → App library → AWS Explorer → Add to Apps**. Review the page before opening it. On narrow panes, select a resource to open its inspector.

1. Open `checkout-api-01`. Follow the incoming `checkout-http` target group, then **Previous**. **Links** lists the direction and relationship behind each edge, including references the scan couldn’t resolve. **Source** shows the snapshot and operations.
2. Choose **Trace path**, search for `receipt`, and select `checkout-receipt`. Both resources name a subnet. That doesn’t prove they talk to each other. The path follows the shortest chain of observed references in either direction; the arrows preserve the actual reference direction.
3. Choose **Investigate path**. Review the evidence and edit the question. Close without sending, or choose **Draft** to open the human composer. Starting a paid agent is a separate action **even in the sample**.
4. Under **Changes**, look at the before and after values for `checkout-ingress`. In **Ownership**, inspect **No owner tag**, then compare with **Tags not read**. **Cost** shows service totals, not resource prices. **Coverage** includes a simulated permission denial.

Press `/` to search. Space-separated terms match across names, IDs, kinds, regions, states, projected tags, fields and references. Use the sliders for owner and state. Use ↑/↓ to move through results, Enter to inspect and Escape to return. Following a link can clear filters so the new resource is visible.

## Connect a profile

**Connect AWS → choose a profile → choose a service.** No default profile or region is required. A live read needs Node.js 26+ and AWS CLI v2 on the host’s PATH. The library installs `shared/apps/AWS Explorer.html` and `shared/aws-explorer/inventory.mjs`. Review **both** in a trusted workspace. Trusting a page revision does not pin the script or your CLI configuration. Use restricted profiles, trusted endpoints, credential helpers and binaries. The CLI can run configured programs and refresh credential caches. Never enter access keys, tokens or secrets in this app.

1. **Connect AWS** lists local CLI profile names. This step does not call AWS. Search or scroll, then choose a profile. With a keyboard, ↑/↓ moves between results and Enter chooses a focused row, exact match or sole result. Use simple names up to 128 characters starting with a letter, digit or underscore. If none are listed, configure a named profile on the host and **Reload**.
2. Choosing a profile reads its configured region with `aws configure get region` and checks identity with AWS STS. If no valid region is configured, choose one first. The region picker is a list of suggestions, not an AWS enablement check. To use another region, select the region button or enter a region code in the picker. If credentials have expired, renew them on the host and **Retry**. For SSO, the app shows the login command for the chosen profile; it doesn’t run it.
3. **Check the account, ARN and region.** Choose one service to read its metadata and open the inventory. For example, **EC2 & VPC** lists instances, VPCs, subnets, security groups and volumes. **Network details** lists interfaces, gateways, routes, Elastic IPs and endpoints. **AMIs & snapshots** lists images and snapshots owned by the account. Use **Combine services & regions** for links across services. Pick enabled regions via EC2 or enter up to eight comma-separated region codes.

Each region runs in turn and rechecks the expected account before reading metadata. This is not an atomic snapshot or a per-command identity lock. Don’t rotate profiles or change endpoints during a scan. Some services can require hundreds of requests per region. AWS pricing and throttling apply. There is **no** Cost Explorer request in an inventory scan. Closing the progress dialog discards results and skips remaining regions; the current read may finish.

**Refresh** repeats the same read and keeps the search and selection where possible. **Change** above the search switches services and regions without starting over. **Profiles** opens the profile list again. The snapshot menu switches between inventories already in this page without making a request. Re-reading a profile and account replaces its inventory but keeps separately dated cost data. A failed scan leaves the previous inventory intact; a partial scan asks before replacing it. Check **Coverage** for failed or incomplete reads rather than interpreting unseen resources as absent.

**Changes** compares projected fields with the preceding scan of the same profile and account in this page. A newly visible or missing resource is reported only if the corresponding type and region had reads without a reported gap on the other scan; this is not a creation or deletion event.

## What the inventory covers

Regional links match by type and identifier within one account snapshot and region. References outside those bounds may remain unresolved. The map shows up to three distinct neighbors on each side; reciprocal references share a node. **Links** shows both directions. Load balancer routing includes default listener targets, not every listener rule. Security group CIDRs are not a reachability test. A scan is not a compliance or security audit.

Grant only the actions needed for the service groups you use. STS `GetCallerIdentity` checks identity. Region discovery optionally uses `ec2:DescribeRegions`. The read operations are:

| Service | IAM actions (within the indicated namespace) |
| --- | --- |
| `ec2` | `DescribeInstances`, `DescribeVpcs`, `DescribeSubnets`, `DescribeSecurityGroups`, `DescribeVolumes`, `DescribeNetworkInterfaces`, `DescribeInternetGateways`, `DescribeNatGateways`, `DescribeRouteTables`, `DescribeAddresses`, `DescribeVpcEndpoints`, `DescribeSnapshots` and `DescribeImages` (last two: owned by this account) |
| `elasticloadbalancing` | `DescribeLoadBalancers` (classic and v2), `DescribeTargetGroups`, `DescribeListeners`, `DescribeTargetHealth`, `DescribeTags` |
| `autoscaling` | `DescribeAutoScalingGroups` |
| `rds` | `DescribeDBInstances`, `DescribeDBClusters`, `DescribeDBSubnetGroups` |
| `lambda` | `ListFunctions`, `ListEventSourceMappings` |
| `ecs` | `ListClusters`, `DescribeClusters`, `ListServices`, `DescribeServices` |
| `eks` | `ListClusters`, `DescribeCluster` |
| `elasticache` | `DescribeCacheClusters`, `DescribeCacheSubnetGroups` |
| `dynamodb` | `ListTables`, `DescribeTable` |
| `s3` | `ListAllMyBuckets` with regional filtering; no objects |
| `sqs` | `ListQueues`, `GetQueueAttributes`; no messages |
| `sns` | `ListTopics`, `ListSubscriptions`; only Lambda and SQS destinations become references |

The helper uses up to six concurrent CLI processes per scan, a 45-second operation limit and a two-minute regional budget after identity. Paginated lists request at most 1,000 items; a regional result holds at most 10,000 resources. Detail reads have further limits: 100 load balancers, target groups, queues or tables per operation, 50 EKS clusters, 20 ECS clusters with up to 100 services each. Coverage records detected failures, timeouts and truncations. Fields are projected, not raw responses: up to 200 links per resource and 50 entries per list field, text values shortened to 256 characters and tag values to 128. Even successful reads can omit data. Tag availability varies by service. **Ownership** uses case-sensitive `Owner`, falling back to `Team`, not billing attribution.

## Billing and investigations

**Cost → Read Cost Explorer…** is optional and separate. Requires a commercial AWS account with Cost Explorer enabled and `ce:GetCostAndUsage`. Confirm before reading. The helper checks identity, then requests monthly `UnblendedCost` by service for the selected linked account, across all regions. It reads up to six months through yesterday UTC, with up to three pages and one CLI attempt per page. AWS typically charges US $0.01 per request; verify your pricing. A failed or discarded request may still be billed. The latest period can be partial, estimated or delayed. Services rounding to zero are omitted; totals use unrounded amounts.

**Investigate** builds a brief from the current selection. A single resource starts with its identity, state and link counts. Optionally include configuration, tags, or up to 20 resolved links. A path includes its nodes and edges; a change includes changed values, including changed tags. Ownership reviews use aggregate counts. Coverage and billing reviews use the displayed scope. Read the full brief before sharing. **Choose recipient** and **Draft** let you review and send yourself. **New paid agent… → Start paid agent** sends the brief directly. **Agents** reopens those investigations during this page session, with requests, conversation and a follow-up draft. If a start returns no receipt, check the roster before trying again.

The app requests snapshot-only reasoning without tools or external actions. **Instructions aren’t a sandbox.** Agents have workspace permissions, may incur charges, and can keep running after the app closes. Stop them in the roster. The page doesn’t save snapshots to app state. Closing or reloading clears the in-page inventory, not host command logs, previews, workspace history, conversations, model-provider records or CLI credentials. Profile names, account IDs, ARNs, hostnames, addresses, deployment names and personal tag values can be sensitive. Use this only where those data belong.
