# AWS Explorer

Inspect regional inventory, follow references across AWS services, and review a change with an agent. Opening the app does not contact AWS or start a model.

![An EC2 instance, related resources and projected configuration, using synthetic data for this screenshot](preview.webp)

## Choose an account

Add **AWS Explorer** from the App library. Review both `shared/apps/AWS Explorer.html` and `shared/aws-explorer/inventory.mjs` in a trusted workspace. Trusting the page doesn’t pin the helper or AWS CLI configuration. Use Node.js 26+ and AWS CLI v2 on the host PATH, with restricted profiles, trusted endpoints, helpers and binaries. The CLI can run configured programs and refresh credential caches. Never enter credentials in the app.

In **App settings**, the workspace owner chooses:

1. **AWS profile → List profiles** reads local profile names (simple names up to 128 characters).
2. **Region → List regions** puts the configured default first. These are suggestions, not enablement checks. You can also enter a region code.
3. **AWS account → Check identity (STS)** calls AWS for that profile and region. Verify the account number and **Save settings**. The selection is shared across the workspace. For expired credentials, sign in on the host and retry.

Select a service to read it. **EC2 & VPC** includes instances, VPCs, subnets, security groups and volumes. **Network details** adds interfaces, gateways, routes, Elastic IPs and endpoints. **AMIs & snapshots** covers images and snapshots owned by the account. **Combine services & regions** reads multiple groups across up to eight regions. Enter comma-separated region codes or list enabled regions via EC2.

Each region runs in turn and rechecks the expected account before reading metadata. This is not an atomic snapshot or a per-command identity lock. Don’t rotate profiles or change endpoints during a scan. Large reads can require hundreds of requests per region. AWS pricing and throttling apply. Inventory never calls Cost Explorer. Closing progress discards the scan and skips remaining regions; the current read may finish.

## Inspect a resource

Press `/` to search across names, IDs, kinds, regions, states, projected tags, fields and references. Use ↑/↓ and Enter to inspect, Escape to return. Following a link can clear filters. **Trace path** follows the shortest observed chain in either direction; arrows preserve the reference direction. A shared subnet doesn’t prove resources communicate.

**Refresh** repeats the same inventory read, keeping filters and selection where possible. Select the scope above search to change services or regions. Failed reads leave the inventory intact; partial replacements require confirmation. Check **Coverage** for failed or incomplete reads. **Changes** compares projected fields with the preceding scan. Newly visible or missing resources require reads without a reported gap for that type and region on the other scan. This is not a creation/deletion log.

Returning to the app in this window restores the latest inventory, navigation, filters, comparisons, billing results and investigation links from bounded memory, not shared app state. A shell reload, eviction, changed app or settings revision, or snapshot over the 16 MiB limit can lose this context. Your saved profile, region and account remain. Choose a service to read again; no scan, billing request or agent action replays automatically.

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

**Review impact** prepares an editable question with the selected resource’s identity, reference roles and states, scan scope and gaps. You can include configuration, tags, up to 20 resolved links with identifiers, and observed changes since the last scan. A path includes its nodes and edges; a change includes changed values, including changed tags. Ownership reviews use aggregate counts. Coverage and billing reviews use the displayed scope. Expand **Full message** before sharing. **Recipient…** and **Draft** let you review and send from the composer. **New paid agent… → Start paid agent** sends the brief directly. **Agents** reopens those investigations during this window session, with requests, conversation and a follow-up draft. If a start returns no receipt, check the roster before trying again.

The app requests snapshot-only reasoning without tools or external actions. **Instructions aren’t a sandbox.** Agents have workspace permissions, may incur charges, and can keep running after the app closes. Stop them in the roster. Clearing the in-memory inventory does not erase host command logs, workspace history, conversations, model-provider records or CLI credentials. Profile names, account IDs, ARNs, hostnames, addresses, deployment names and personal tag values can be sensitive. Use this only where those data belong.
