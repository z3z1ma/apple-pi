// AWS Explorer inventory backend. Reads one JSON request on stdin and prints one JSON reply on stdout.
// Read-only AWS CLI v2 metadata calls from a fixed allowlist, bounded in items, time and concurrency.
// It never prints environment variables, descriptions, policies, key material, contents, raw stderr or
// arbitrary tags. Every failure is a JSON {error}; the process always exits 0.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const LIMITS = {
  maxItems: 1000,
  fanout: 100,
  ecsClusters: 20,
  ecsServices: 100,
  eksClusters: 50,
  concurrency: 6,
  opMs: 45_000,
  scanMs: 120_000,
  resources: 10_000,
  costPages: 3,
  stdoutBytes: 64 << 20,
  stderrBytes: 64 << 10,
  text: 256,
  tagText: 128,
  array: 50,
  links: 200,
};
const TAG_KEYS = new Set([
  "Environment",
  "Env",
  "Stage",
  "Application",
  "App",
  "Service",
  "Team",
  "Owner",
  "Project",
  "aws:cloudformation:stack-name",
  "aws:autoscaling:groupName",
  "eks:cluster-name",
]);
const PATTERNS = {
  profile: /^[A-Za-z0-9_][\w .@+=,:/-]{0,127}$/,
  region: /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/,
  account: /^\d{12}$/,
};

class RequestError extends Error {}

// ---------- values ----------

const get = (value, path) => path.split(".").reduce((node, key) => (node == null ? undefined : node[key]), value);
const list = (value) => (Array.isArray(value) ? value : []);
const each = (value, fn) => list(value).flatMap(fn);
const first = (...values) => values.find((value) => value !== undefined && value !== null && value !== "");
const lastSegment = (value, separator) => (typeof value === "string" ? value.split(separator).pop() : undefined);
const cut = (value, max) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const count = (value) => (Array.isArray(value) ? value.length : undefined);
const number = (value) => (value === undefined || value === "" ? undefined : Number(value));
const byText = (a, b) => (a < b ? -1 : Number(a > b));
const chunks = (items, size) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

function scalar(value) {
  if (typeof value === "string") return cut(value, LIMITS.text);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  return undefined;
}

function field(value) {
  if (!Array.isArray(value)) return scalar(value);
  const values = [...new Set(value.map(scalar).filter((item) => item !== undefined))];
  return values.length ? values.slice(0, LIMITS.array) : undefined;
}

function clean(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    const normalized = field(value);
    if (normalized !== undefined) out[key] = normalized;
  }
  return out;
}

// Tags arrive as [{Key, Value}] or as a map; keep Name for naming and only allowlisted keys.
function tagPairs(tags) {
  if (Array.isArray(tags)) return tags.map((tag) => [tag.Key ?? tag.key, tag.Value ?? tag.value]);
  return tags && typeof tags === "object" ? Object.entries(tags) : [];
}

function readTags(tags) {
  const out = {};
  for (const [key, value] of tagPairs(tags)) {
    if (typeof key === "string" && typeof value === "string") out[key] = cut(value, LIMITS.tagText);
  }
  return out;
}

function allowedTags(tagMap) {
  return Object.fromEntries(Object.entries(tagMap).filter(([key]) => TAG_KEYS.has(key)));
}

const link = (kind, id, label) => (typeof id === "string" && id && id !== "local" ? { kind, id, label } : null);

function cleanLinks(links) {
  const seen = new Set();
  const out = [];
  for (const item of links) {
    const key = item && `${item.kind}\n${item.id}\n${item.label}`;
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

// tags: undefined when the source response cannot carry tags; [] or a tag list when it can (tags:{} on output).
function resource(kind, id, { name, state, tags, fields = {}, links = [] }) {
  const tagMap = readTags(tags);
  const out = { kind, id: String(id), name: String(first(name, tagMap.Name, id)) };
  if (scalar(state) !== undefined) out.state = scalar(state);
  if (tags !== undefined) out.tags = allowedTags(tagMap);
  out.fields = clean(fields);
  const refs = cleanLinks(links);
  out.links = refs.slice(0, LIMITS.links);
  if (refs.length > LIMITS.links || Object.values(fields).some((v) => Array.isArray(v) && v.length > LIMITS.array))
    out.partial = true;
  return out;
}

// ---------- AWS CLI ----------

function classify(stderr) {
  const code = /An error occurred \(([\w.]+)\)/.exec(stderr)?.[1];
  if (code) return classifyCode(code);
  if (/config profile \(.*\) could not be found/i.test(stderr)) return "profile not found";
  if (/Unable to locate credentials|sso|token|credential/i.test(stderr)) return "credentials expired or missing";
  if (/Could not connect|Connect timeout|Read timeout|EndpointConnectionError|SSL/i.test(stderr))
    return "network error";
  if (/Unknown options|Invalid choice|usage:/i.test(stderr)) return "unsupported by this AWS CLI version";
  return "AWS CLI failed";
}

function classifyCode(code) {
  if (/AccessDenied|Unauthorized|AuthorizationError|Forbidden/i.test(code)) return "access denied";
  if (/ExpiredToken|InvalidClientTokenId|UnrecognizedClient|SignatureDoesNotMatch|AuthFailure|InvalidToken/.test(code))
    return "credentials expired or missing";
  if (/OptInRequired/.test(code)) return "region not enabled";
  if (/Throttl|RequestLimitExceeded|TooManyRequests/i.test(code)) return "throttled";
  return `AWS error ${code}`;
}

function collector(limit) {
  const parts = [];
  let size = 0;
  return {
    overflow: false,
    push(chunk) {
      size += chunk.length;
      if (size <= limit) parts.push(chunk);
      else this.overflow = true;
    },
    text: () => Buffer.concat(parts).toString("utf8"),
  };
}

function awsEnv(attempts) {
  return {
    ...process.env,
    AWS_PAGER: "",
    AWS_CLI_AUTO_PROMPT: "off",
    AWS_RETRY_MODE: "standard",
    AWS_MAX_ATTEMPTS: String(attempts),
  };
}

function configOutput(code, text, stderr) {
  // configure get exits 1 without output for a missing key.
  if (code === 1 && !text && !stderr) return { missing: true };
  return code === 0 ? { text } : { error: classify(stderr) };
}

function settle(code, timedOut, out, err, raw) {
  if (timedOut) return { error: "timed out" };
  if (out.overflow) return { error: "response too large" };
  if (raw) return configOutput(code, out.text().trim(), err.text());
  if (code !== 0) return { error: classify(err.text()) };
  const text = out.text().trim();
  if (!text) return { data: {} };
  try {
    return { data: JSON.parse(text) };
  } catch {
    return { error: "unreadable AWS CLI output" };
  }
}

// One AWS CLI process. options: {profile, region, timeoutMs, attempts}
function runAws(args, { profile, region, timeoutMs = LIMITS.opMs, attempts = 3, raw = false }) {
  const argv = [...args];
  if (!raw) argv.push("--output", "json", "--no-cli-pager", "--cli-connect-timeout", "10", "--cli-read-timeout", "20");
  if (profile) argv.push("--profile", profile);
  if (region) argv.push("--region", region);
  return new Promise((resolve) => {
    const child = spawn("aws", argv, { env: awsEnv(attempts), stdio: ["ignore", "pipe", "pipe"] });
    const out = collector(LIMITS.stdoutBytes);
    const err = collector(LIMITS.stderrBytes);
    let timedOut = false;
    const timer = setTimeout(() => ((timedOut = true), child.kill("SIGKILL")), timeoutMs);
    child.stdout.on("data", (chunk) => (out.push(chunk), out.overflow && child.kill("SIGKILL")));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ error: error.code === "ENOENT" ? "aws CLI v2 not found on PATH" : "could not start aws CLI" });
    });
    child.on("close", (code) => (clearTimeout(timer), resolve(settle(code, timedOut, out, err, raw))));
  });
}

let checkedVersion;
async function requireCliV2() {
  checkedVersion ??= runVersion();
  const error = await checkedVersion;
  if (error) throw new RequestError(error);
}

async function runVersion() {
  const out = collector(4096);
  const child = spawn("aws", ["--version"], { env: awsEnv(1), stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk) => out.push(chunk));
  const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
  const code = await new Promise((resolve) => {
    child.on("error", () => resolve(-1));
    child.on("close", resolve);
  });
  clearTimeout(timer);
  if (code === -1) return "aws CLI v2 not found on PATH";
  return out.text().startsWith("aws-cli/2.") ? null : "AWS CLI v2 is required";
}

// ---------- input ----------

function valid(input, key) {
  const value = input[key];
  if (typeof value !== "string" || !PATTERNS[key].test(value)) throw new RequestError(`invalid ${key}`);
  return value;
}

async function callerIdentity(profile, region) {
  const result = await runAws(["sts", "get-caller-identity"], { profile, region, timeoutMs: 30_000 });
  if (result.error) throw new RequestError(result.error);
  const account = String(result.data?.Account ?? "");
  const arn = String(result.data?.Arn ?? "");
  if (!PATTERNS.account.test(account) || !arn.startsWith("arn:"))
    throw new RequestError("unexpected identity response");
  return { account, arn, partition: arn.split(":")[1] };
}

// ---------- scan plumbing ----------

function createGate(limit, deadline) {
  let active = 0;
  const waiting = [];
  return async (work) => {
    while (active >= limit) await new Promise((resolve) => waiting.push(resolve));
    if (Date.now() >= deadline) {
      waiting.shift()?.();
      return { error: "time limit" };
    }
    active++;
    try {
      return await work(Math.max(1000, Math.min(LIMITS.opMs, deadline - Date.now())));
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

function createScan(profile, region, account, partition) {
  const gate = createGate(LIMITS.concurrency, Date.now() + LIMITS.scanMs);
  const scan = { region, account, partition, resources: [], coverage: [], truncated: false };
  scan.call = (args) => gate((timeoutMs) => runAws(args, { profile, region, timeoutMs }));
  scan.add = (item) => {
    if (scan.resources.length < LIMITS.resources) scan.resources.push(item);
    else scan.truncated = true;
  };
  return scan;
}

function coverageRow(kind, operation, itemCount, error, partial) {
  const row = { kind, operation, count: itemCount };
  if (error) row.error = error;
  if (partial) row.partial = true;
  return row;
}

// A list operation. spec: {kind, op:'svc operation', pick:(data)=>items, args?, paginate?}
async function fetchList(scan, { kind, op, pick, args = [], paginate = true }) {
  const bound = paginate ? ["--max-items", String(LIMITS.maxItems)] : [];
  const result = await scan.call([...op.split(" "), ...args, ...bound]);
  const items = result.data ? list(pick(result.data)) : [];
  scan.coverage.push(coverageRow(kind, op, items.length, result.error, Boolean(result.data?.NextToken)));
  return items;
}

// One call per item (up to cap), reported as one aggregated coverage row. Returns [{item, data}] for successes.
async function fanout(scan, { kind, op, items, cap = LIMITS.fanout, args }) {
  if (!items.length) return [];
  const chosen = items.slice(0, cap);
  const results = await Promise.all(chosen.map((item) => scan.call([...op.split(" "), ...args(item)])));
  const failures = results.filter((result) => result.error);
  const error = failures.length ? `${failures[0].error} (${failures.length} of ${chosen.length} failed)` : undefined;
  const partial =
    items.length > cap || results.some(({ data }) => data?.NextToken || data?.nextToken || data?.failures?.length);
  scan.coverage.push(coverageRow(kind, op, chosen.length - failures.length, error, partial));
  return results.flatMap((result, i) => (result.data ? [{ item: chosen[i], data: result.data }] : []));
}

const addAll = (scan, items, map) => items.forEach((item) => scan.add(map(item)));

// ---------- EC2 ----------

const ROUTE_TARGETS = [
  ["igw-", "internet-gateway"],
  ["nat-", "nat-gateway"],
  ["vpce-", "vpc-endpoint"],
  ["tgw-", "transit-gateway"],
  ["pcx-", "vpc-peering"],
  ["eni-", "network-interface"],
  ["i-", "instance"],
  ["vgw-", "vpn-gateway"],
  ["eigw-", "egress-only-internet-gateway"],
  ["cagw-", "carrier-gateway"],
  ["lgw-", "local-gateway"],
];
const targetKind = (id) => ROUTE_TARGETS.find(([prefix]) => id.startsWith(prefix))?.[1] ?? "gateway";
const sgLinks = (ids, label = "security group") => each(ids, (id) => link("security-group", id, label));
const subnetLinks = (ids) => each(ids, (id) => link("subnet", id, "subnet"));
const vcpus = (cpu) => (cpu ? cpu.CoreCount * (cpu.ThreadsPerCore ?? 1) : undefined);

function instance(i) {
  const tagMap = readTags(i.Tags);
  return resource("instance", i.InstanceId, {
    tags: list(i.Tags),
    state: get(i, "State.Name"),
    fields: {
      type: i.InstanceType,
      az: get(i, "Placement.AvailabilityZone"),
      privateIp: i.PrivateIpAddress,
      publicIp: i.PublicIpAddress,
      platform: i.PlatformDetails,
      arch: i.Architecture,
      vcpus: vcpus(i.CpuOptions),
      launchTime: i.LaunchTime,
      lifecycle: first(i.InstanceLifecycle, "on-demand"),
      imdsV2Required: i.MetadataOptions?.HttpTokens ? i.MetadataOptions.HttpTokens === "required" : undefined,
      ebsOptimized: i.EbsOptimized,
      rootDeviceType: i.RootDeviceType,
      monitoring: get(i, "Monitoring.State"),
    },
    links: [
      link("vpc", i.VpcId, "vpc"),
      link("subnet", i.SubnetId, "subnet"),
      ...sgLinks(list(i.SecurityGroups).map((group) => group.GroupId)),
      ...each(i.BlockDeviceMappings, (b) => link("volume", get(b, "Ebs.VolumeId"), first(b.DeviceName, "volume"))),
      ...each(i.NetworkInterfaces, (n) => link("network-interface", n.NetworkInterfaceId, "network interface")),
      link("image", i.ImageId, "image"),
      link("iam-instance-profile", get(i, "IamInstanceProfile.Arn"), "instance profile"),
      link("autoscaling-group", tagMap["aws:autoscaling:groupName"], "auto scaling group"),
    ],
  });
}

const vpc = (v) =>
  resource("vpc", v.VpcId, {
    tags: list(v.Tags),
    state: v.State,
    fields: {
      cidr: v.CidrBlock,
      cidrs: list(v.CidrBlockAssociationSet).map((c) => c.CidrBlock),
      ipv6Cidrs: list(v.Ipv6CidrBlockAssociationSet).map((c) => c.Ipv6CidrBlock),
      isDefault: v.IsDefault,
      tenancy: v.InstanceTenancy,
    },
  });

const subnet = (s) =>
  resource("subnet", s.SubnetId, {
    tags: list(s.Tags),
    state: s.State,
    fields: {
      cidr: s.CidrBlock,
      az: s.AvailabilityZone,
      availableIps: s.AvailableIpAddressCount,
      mapPublicIp: s.MapPublicIpOnLaunch,
      isDefault: s.DefaultForAz,
      ipv6Cidrs: list(s.Ipv6CidrBlockAssociationSet).map((c) => c.Ipv6CidrBlock),
    },
    links: [link("vpc", s.VpcId, "vpc")],
  });

function ports(rule) {
  if (rule.FromPort === undefined || rule.FromPort === -1) return "";
  return rule.FromPort === rule.ToPort ? ` ${rule.FromPort}` : ` ${rule.FromPort}-${rule.ToPort}`;
}

function ruleSources(rule) {
  return [
    ...list(rule.IpRanges).map((r) => r.CidrIp),
    ...list(rule.Ipv6Ranges).map((r) => r.CidrIpv6),
    ...list(rule.UserIdGroupPairs).map((p) => p.GroupId),
    ...list(rule.PrefixListIds).map((p) => p.PrefixListId),
  ].filter(Boolean);
}

function rules(permissions) {
  return each(permissions, (rule) => {
    const proto = rule.IpProtocol === "-1" ? "all" : rule.IpProtocol;
    return ruleSources(rule).map((source) => `${proto}${ports(rule)} ${source}`);
  });
}

const groupRefs = (permissions) => each(permissions, (rule) => list(rule.UserIdGroupPairs).map((p) => p.GroupId));
const openToWorld = (permissions) =>
  each(permissions, ruleSources).some((source) => source === "0.0.0.0/0" || source === "::/0");

const securityGroup = (g) =>
  resource("security-group", g.GroupId, {
    name: first(readTags(g.Tags).Name, g.GroupName),
    tags: list(g.Tags),
    fields: {
      groupName: g.GroupName,
      ingress: rules(g.IpPermissions),
      egress: rules(g.IpPermissionsEgress),
      ingressCount: count(g.IpPermissions),
      egressCount: count(g.IpPermissionsEgress),
      openToWorld: openToWorld(g.IpPermissions),
    },
    links: [
      link("vpc", g.VpcId, "vpc"),
      ...sgLinks(groupRefs(g.IpPermissions), "ingress from"),
      ...sgLinks(groupRefs(g.IpPermissionsEgress), "egress to"),
    ],
  });

const volume = (v) =>
  resource("volume", v.VolumeId, {
    tags: list(v.Tags),
    state: v.State,
    fields: {
      sizeGiB: v.Size,
      type: v.VolumeType,
      iops: v.Iops,
      throughput: v.Throughput,
      encrypted: v.Encrypted,
      az: v.AvailabilityZone,
      created: v.CreateTime,
      multiAttach: v.MultiAttachEnabled,
    },
    links: [
      ...each(v.Attachments, (a) => link("instance", a.InstanceId, "attached to")),
      link("snapshot", v.SnapshotId, "source"),
    ],
  });

const networkInterface = (n) =>
  resource("network-interface", n.NetworkInterfaceId, {
    tags: list(n.TagSet),
    state: n.Status,
    fields: {
      interfaceType: n.InterfaceType,
      privateIp: n.PrivateIpAddress,
      publicIp: get(n, "Association.PublicIp"),
      az: n.AvailabilityZone,
      requesterManaged: n.RequesterManaged,
    },
    links: [
      link("subnet", n.SubnetId, "subnet"),
      link("vpc", n.VpcId, "vpc"),
      ...sgLinks(list(n.Groups).map((g) => g.GroupId)),
      link("instance", get(n, "Attachment.InstanceId"), "attached to"),
    ],
  });

const internetGateway = (g) =>
  resource("internet-gateway", g.InternetGatewayId, {
    tags: list(g.Tags),
    state: get(g, "Attachments.0.State"),
    links: each(g.Attachments, (a) => link("vpc", a.VpcId, "attached to")),
  });

const natGateway = (g) =>
  resource("nat-gateway", g.NatGatewayId, {
    tags: list(g.Tags),
    state: g.State,
    fields: {
      connectivity: g.ConnectivityType,
      publicIp: get(g, "NatGatewayAddresses.0.PublicIp"),
      privateIp: get(g, "NatGatewayAddresses.0.PrivateIp"),
    },
    links: [
      link("vpc", g.VpcId, "vpc"),
      link("subnet", g.SubnetId, "subnet"),
      ...each(g.NatGatewayAddresses, (a) => link("elastic-ip", a.AllocationId, "elastic ip")),
      ...each(g.NatGatewayAddresses, (a) => link("network-interface", a.NetworkInterfaceId, "network interface")),
    ],
  });

const routeTarget = (r) =>
  first(r.GatewayId, r.NatGatewayId, r.TransitGatewayId, r.VpcPeeringConnectionId, r.NetworkInterfaceId, r.InstanceId);
const routeDestination = (r) => first(r.DestinationCidrBlock, r.DestinationIpv6CidrBlock, r.DestinationPrefixListId);

const routeTable = (t) =>
  resource("route-table", t.RouteTableId, {
    tags: list(t.Tags),
    fields: {
      main: list(t.Associations).some((a) => a.Main),
      routes: list(t.Routes).map((r) => `${routeDestination(r)} -> ${first(routeTarget(r), "?")}`),
    },
    links: [
      link("vpc", t.VpcId, "vpc"),
      ...each(t.Associations, (a) => link("subnet", a.SubnetId, "associated")),
      ...each(t.Routes, (r) => {
        const target = routeTarget(r);
        return target ? link(targetKind(target), target, "routes to") : null;
      }),
    ],
  });

const elasticIp = (a) =>
  resource("elastic-ip", first(a.AllocationId, a.PublicIp), {
    name: first(readTags(a.Tags).Name, a.PublicIp),
    tags: list(a.Tags),
    fields: { publicIp: a.PublicIp, privateIp: a.PrivateIpAddress, domain: a.Domain },
    links: [
      link("instance", a.InstanceId, "attached to"),
      link("network-interface", a.NetworkInterfaceId, "network interface"),
    ],
  });

const vpcEndpoint = (e) =>
  resource("vpc-endpoint", e.VpcEndpointId, {
    name: first(readTags(e.Tags).Name, e.ServiceName),
    tags: list(e.Tags),
    state: e.State,
    fields: { serviceName: e.ServiceName, type: e.VpcEndpointType, privateDns: e.PrivateDnsEnabled },
    links: [
      link("vpc", e.VpcId, "vpc"),
      ...subnetLinks(e.SubnetIds),
      ...sgLinks(list(e.Groups).map((g) => g.GroupId)),
      ...each(e.RouteTableIds, (id) => link("route-table", id, "route table")),
      ...each(e.NetworkInterfaceIds, (id) => link("network-interface", id, "network interface")),
    ],
  });

const snapshot = (s) =>
  resource("snapshot", s.SnapshotId, {
    tags: list(s.Tags),
    state: s.State,
    fields: { sizeGiB: s.VolumeSize, encrypted: s.Encrypted, started: s.StartTime },
    links: [s.VolumeId === "vol-ffffffff" ? null : link("volume", s.VolumeId, "source")],
  });

const image = (m) =>
  resource("image", m.ImageId, {
    name: first(readTags(m.Tags).Name, m.Name),
    tags: list(m.Tags),
    state: m.State,
    fields: {
      arch: m.Architecture,
      created: m.CreationDate,
      rootDeviceType: m.RootDeviceType,
      virtualization: m.VirtualizationType,
      platform: m.PlatformDetails,
      public: m.Public,
    },
    links: each(m.BlockDeviceMappings, (b) => link("snapshot", get(b, "Ebs.SnapshotId"), "snapshot")),
  });

const EC2_CORE = [
  {
    kind: "instance",
    op: "describe-instances",
    pick: (d) => each(d.Reservations, (r) => list(r.Instances)),
    map: instance,
  },
  { kind: "vpc", op: "describe-vpcs", pick: (d) => d.Vpcs, map: vpc },
  { kind: "subnet", op: "describe-subnets", pick: (d) => d.Subnets, map: subnet },
  { kind: "security-group", op: "describe-security-groups", pick: (d) => d.SecurityGroups, map: securityGroup },
  { kind: "volume", op: "describe-volumes", pick: (d) => d.Volumes, map: volume },
];
const EC2_NETWORK = [
  {
    kind: "network-interface",
    op: "describe-network-interfaces",
    pick: (d) => d.NetworkInterfaces,
    map: networkInterface,
  },
  { kind: "internet-gateway", op: "describe-internet-gateways", pick: (d) => d.InternetGateways, map: internetGateway },
  { kind: "nat-gateway", op: "describe-nat-gateways", pick: (d) => d.NatGateways, map: natGateway },
  { kind: "route-table", op: "describe-route-tables", pick: (d) => d.RouteTables, map: routeTable },
  { kind: "elastic-ip", op: "describe-addresses", pick: (d) => d.Addresses, map: elasticIp, paginate: false },
  { kind: "vpc-endpoint", op: "describe-vpc-endpoints", pick: (d) => d.VpcEndpoints, map: vpcEndpoint },
];
const EC2_IMAGES = [
  {
    kind: "snapshot",
    op: "describe-snapshots",
    pick: (d) => d.Snapshots,
    map: snapshot,
    args: ["--owner-ids", "self"],
  },
  { kind: "image", op: "describe-images", pick: (d) => d.Images, map: image, args: ["--owners", "self"] },
];

async function scanEc2(scan, operations) {
  await Promise.all(
    operations.map(async ({ op, map, ...spec }) => {
      addAll(scan, await fetchList(scan, { ...spec, op: `ec2 ${op}` }), map);
    }),
  );
}
// ---------- Elastic Load Balancing ----------

// The account and region of the running scan. A resource named in an ARN is linked by its short local id only when
// the ARN is in this account and region; otherwise by the ARN itself, so it cannot match an unrelated local resource.
const scope = { account: "", region: "" };
const isLocal = (parts) => parts[3] === scope.region && parts[4] === scope.account;

function functionName(arn) {
  if (typeof arn !== "string") return undefined;
  const parts = arn.split(":");
  return isLocal(parts) ? parts[6] : parts.slice(0, 7).join(":");
}

function healthLinks(targetType, descriptions) {
  const kind = { instance: "instance", lambda: "function", alb: "load-balancer" }[targetType];
  if (!kind) return [];
  return descriptions.map((d) => {
    const id = get(d, "Target.Id");
    return link(kind, kind === "function" ? functionName(id) : id, "target");
  });
}

function healthFields(descriptions) {
  if (!descriptions) return {};
  const states = descriptions.map((d) => get(d, "TargetHealth.State"));
  const healthy = states.filter((state) => state === "healthy").length;
  const unhealthy = states.filter((state) => state === "unhealthy").length;
  return { targets: states.length, healthy, unhealthy, otherStates: states.length - healthy - unhealthy };
}

const listenerTargets = (listener) =>
  each(listener.DefaultActions, (action) => [
    action.TargetGroupArn,
    ...list(get(action, "ForwardConfig.TargetGroups")).map((g) => g.TargetGroupArn),
  ]);

const loadBalancer = (lb, listeners, tags) =>
  resource("load-balancer", lb.LoadBalancerArn, {
    name: lb.LoadBalancerName,
    tags,
    state: get(lb, "State.Code"),
    fields: {
      type: lb.Type,
      scheme: lb.Scheme,
      dnsName: lb.DNSName,
      ipType: lb.IpAddressType,
      created: lb.CreatedTime,
      azs: list(lb.AvailabilityZones).map((z) => z.ZoneName),
      listeners: listeners.map((l) => `${l.Protocol}:${l.Port}`),
    },
    links: [
      link("vpc", lb.VpcId, "vpc"),
      ...subnetLinks(list(lb.AvailabilityZones).map((z) => z.SubnetId)),
      ...sgLinks(lb.SecurityGroups),
      ...each(listeners, listenerTargets).map((arn) => link("target-group", arn, "forwards to")),
    ],
  });

const targetGroup = (tg, health, tags) =>
  resource("target-group", tg.TargetGroupArn, {
    name: tg.TargetGroupName,
    tags,
    fields: {
      protocol: tg.Protocol,
      port: tg.Port,
      targetType: tg.TargetType,
      healthCheckPath: tg.HealthCheckPath,
      healthCheckProtocol: tg.HealthCheckProtocol,
      ...healthFields(health),
    },
    links: [
      link("vpc", tg.VpcId, "vpc"),
      ...each(tg.LoadBalancerArns, (arn) => link("load-balancer", arn, "load balancer")),
      ...healthLinks(tg.TargetType, list(health)),
    ],
  });

const classicLoadBalancer = (lb) =>
  resource("classic-load-balancer", lb.LoadBalancerName, {
    fields: {
      scheme: lb.Scheme,
      dnsName: lb.DNSName,
      created: lb.CreatedTime,
      azs: lb.AvailabilityZones,
      listeners: list(lb.ListenerDescriptions).map(
        ({ Listener: l = {} }) => `${l.Protocol}:${l.LoadBalancerPort}->${l.InstanceProtocol}:${l.InstancePort}`,
      ),
    },
    links: [
      link("vpc", lb.VPCId, "vpc"),
      ...subnetLinks(lb.Subnets),
      ...sgLinks(lb.SecurityGroups),
      ...each(lb.Instances, (i) => link("instance", i.InstanceId, "target")),
    ],
  });

// describe-tags takes up to 20 ARNs. Returns Map arn -> tag list; resources whose batch failed get no tags.
async function elbTags(scan, kind, arns) {
  const batches = await fanout(scan, {
    kind,
    op: "elbv2 describe-tags",
    items: chunks(arns, 20),
    cap: Math.ceil(LIMITS.fanout / 2),
    args: (batch) => ["--resource-arns", ...batch],
  });
  return new Map(each(batches, ({ data }) => list(data.TagDescriptions).map((d) => [d.ResourceArn, list(d.Tags)])));
}

async function loadBalancersV2(scan) {
  const lbs = await fetchList(scan, {
    kind: "load-balancer",
    op: "elbv2 describe-load-balancers",
    pick: (d) => d.LoadBalancers,
  });
  const arns = lbs.map((lb) => lb.LoadBalancerArn);
  const [listeners, tags] = await Promise.all([
    fanout(scan, {
      kind: "load-balancer",
      op: "elbv2 describe-listeners",
      items: arns,
      args: (arn) => ["--load-balancer-arn", arn, "--max-items", String(LIMITS.maxItems)],
    }),
    elbTags(scan, "load-balancer", arns),
  ]);
  const byLb = new Map(listeners.map(({ item, data }) => [item, list(data.Listeners)]));
  addAll(scan, lbs, (lb) => loadBalancer(lb, byLb.get(lb.LoadBalancerArn) ?? [], tags.get(lb.LoadBalancerArn)));
}

async function targetGroups(scan) {
  const tgs = await fetchList(scan, {
    kind: "target-group",
    op: "elbv2 describe-target-groups",
    pick: (d) => d.TargetGroups,
  });
  const arns = tgs.map((tg) => tg.TargetGroupArn);
  const [health, tags] = await Promise.all([
    fanout(scan, {
      kind: "target-group",
      op: "elbv2 describe-target-health",
      items: arns,
      args: (arn) => ["--target-group-arn", arn],
    }),
    elbTags(scan, "target-group", arns),
  ]);
  const byTg = new Map(health.map(({ item, data }) => [item, list(data.TargetHealthDescriptions)]));
  addAll(scan, tgs, (tg) => targetGroup(tg, byTg.get(tg.TargetGroupArn), tags.get(tg.TargetGroupArn)));
}

async function scanElb(scan) {
  const classic = fetchList(scan, {
    kind: "classic-load-balancer",
    op: "elb describe-load-balancers",
    pick: (d) => d.LoadBalancerDescriptions,
  });
  await Promise.all([
    loadBalancersV2(scan),
    targetGroups(scan),
    classic.then((items) => addAll(scan, items, classicLoadBalancer)),
  ]);
}

// ---------- RDS ----------

const dbInstance = (db) =>
  resource("db-instance", db.DBInstanceIdentifier, {
    tags: list(db.TagList),
    state: db.DBInstanceStatus,
    fields: {
      engine: db.Engine,
      engineVersion: db.EngineVersion,
      class: db.DBInstanceClass,
      storageGiB: db.AllocatedStorage,
      storageType: db.StorageType,
      multiAZ: db.MultiAZ,
      publiclyAccessible: db.PubliclyAccessible,
      encrypted: db.StorageEncrypted,
      az: db.AvailabilityZone,
      endpoint: get(db, "Endpoint.Address"),
      port: get(db, "Endpoint.Port"),
      backupRetentionDays: db.BackupRetentionPeriod,
      deletionProtection: db.DeletionProtection,
      created: db.InstanceCreateTime,
    },
    links: [
      link("db-cluster", db.DBClusterIdentifier, "cluster"),
      link("db-subnet-group", get(db, "DBSubnetGroup.DBSubnetGroupName"), "subnet group"),
      link("vpc", get(db, "DBSubnetGroup.VpcId"), "vpc"),
      ...sgLinks(list(db.VpcSecurityGroups).map((g) => g.VpcSecurityGroupId)),
      link("db-instance", db.ReadReplicaSourceDBInstanceIdentifier, "replica of"),
    ],
  });

const dbCluster = (c) =>
  resource("db-cluster", c.DBClusterIdentifier, {
    tags: list(c.TagList),
    state: c.Status,
    fields: {
      engine: c.Engine,
      engineVersion: c.EngineVersion,
      members: count(c.DBClusterMembers),
      multiAZ: c.MultiAZ,
      encrypted: c.StorageEncrypted,
      endpoint: c.Endpoint,
      readerEndpoint: c.ReaderEndpoint,
      port: c.Port,
      serverlessMin: get(c, "ServerlessV2ScalingConfiguration.MinCapacity"),
      serverlessMax: get(c, "ServerlessV2ScalingConfiguration.MaxCapacity"),
      deletionProtection: c.DeletionProtection,
      created: c.ClusterCreateTime,
    },
    links: [
      ...each(c.DBClusterMembers, (m) =>
        link("db-instance", m.DBInstanceIdentifier, m.IsClusterWriter ? "writer" : "reader"),
      ),
      link("db-subnet-group", c.DBSubnetGroup, "subnet group"),
      ...sgLinks(list(c.VpcSecurityGroups).map((g) => g.VpcSecurityGroupId)),
    ],
  });

const dbSubnetGroup = (g) =>
  resource("db-subnet-group", g.DBSubnetGroupName, {
    state: g.SubnetGroupStatus,
    links: [link("vpc", g.VpcId, "vpc"), ...subnetLinks(list(g.Subnets).map((s) => s.SubnetIdentifier))],
  });

async function scanRds(scan) {
  const specs = [
    ["db-instance", "rds describe-db-instances", (d) => d.DBInstances, dbInstance],
    ["db-cluster", "rds describe-db-clusters", (d) => d.DBClusters, dbCluster],
    ["db-subnet-group", "rds describe-db-subnet-groups", (d) => d.DBSubnetGroups, dbSubnetGroup],
  ];
  await Promise.all(
    specs.map(async ([kind, op, pick, map]) => addAll(scan, await fetchList(scan, { kind, op, pick }), map)),
  );
}

// ---------- Lambda ----------

function tableName(arn, rest) {
  const table = rest.split("/").slice(0, 2);
  return isLocal(arn.split(":")) ? table[1] : `${arn.split(":").slice(0, 5).join(":")}:${table.join("/")}`;
}

function eventSourceLink(arn) {
  const [, , service, , , rest = ""] = String(arn).split(":");
  if (service === "sqs") return link("sqs-queue", arn, "event source");
  if (service === "dynamodb") return link("dynamodb-table", tableName(String(arn), rest), "event source");
  if (service === "kinesis") return link("kinesis-stream", arn, "event source");
  if (service === "kafka") return link("msk-cluster", arn, "event source");
  return null;
}

const lambdaFunction = (f, sources, complete) =>
  resource("function", f.FunctionName, {
    fields: {
      runtime: f.Runtime,
      memoryMB: f.MemorySize,
      timeoutS: f.Timeout,
      codeSizeBytes: f.CodeSize,
      lastModified: f.LastModified,
      architectures: f.Architectures,
      packageType: f.PackageType,
      ephemeralMB: get(f, "EphemeralStorage.Size"),
      eventSources: complete ? sources.length : undefined,
    },
    links: [
      link("iam-role", f.Role, "role"),
      link("vpc", get(f, "VpcConfig.VpcId"), "vpc"),
      ...subnetLinks(get(f, "VpcConfig.SubnetIds")),
      ...sgLinks(get(f, "VpcConfig.SecurityGroupIds")),
      ...sources.map((m) => eventSourceLink(m.EventSourceArn)),
    ],
  });

async function scanLambda(scan) {
  const [functions, mappings] = await Promise.all([
    fetchList(scan, { kind: "function", op: "lambda list-functions", pick: (d) => d.Functions }),
    fetchList(scan, { kind: "function", op: "lambda list-event-source-mappings", pick: (d) => d.EventSourceMappings }),
  ]);
  const byFunction = Map.groupBy(mappings, (m) => functionName(m.FunctionArn));
  const complete = scan.coverage.some(
    (c) => c.operation === "lambda list-event-source-mappings" && !c.error && !c.partial,
  );
  addAll(scan, functions, (f) => lambdaFunction(f, byFunction.get(f.FunctionName) ?? [], complete));
}

// ---------- Auto Scaling ----------

function launchTemplate(g) {
  const spec = first(g.LaunchTemplate, get(g, "MixedInstancesPolicy.LaunchTemplate.LaunchTemplateSpecification"));
  return spec
    ? `${first(spec.LaunchTemplateName, spec.LaunchTemplateId)}:${first(spec.Version, "$Default")}`
    : undefined;
}

const autoscalingGroup = (g) =>
  resource("autoscaling-group", g.AutoScalingGroupName, {
    tags: list(g.Tags),
    state: g.Status,
    fields: {
      min: g.MinSize,
      max: g.MaxSize,
      desired: g.DesiredCapacity,
      instances: count(g.Instances),
      healthCheckType: g.HealthCheckType,
      launchTemplate: launchTemplate(g),
      launchConfiguration: g.LaunchConfigurationName,
      azs: g.AvailabilityZones,
    },
    links: [
      ...each(g.Instances, (i) => link("instance", i.InstanceId, "member")),
      ...subnetLinks(String(g.VPCZoneIdentifier ?? "").split(",")),
      ...each(g.TargetGroupARNs, (arn) => link("target-group", arn, "registers with")),
      ...each(g.LoadBalancerNames, (name) => link("classic-load-balancer", name, "registers with")),
    ],
  });

async function scanAutoscaling(scan) {
  const groups = await fetchList(scan, {
    kind: "autoscaling-group",
    op: "autoscaling describe-auto-scaling-groups",
    pick: (d) => d.AutoScalingGroups,
  });
  addAll(scan, groups, autoscalingGroup);
}

// ---------- ECS ----------

const ecsCluster = (c) =>
  resource("ecs-cluster", c.clusterArn, {
    name: c.clusterName,
    tags: list(c.tags),
    state: c.status,
    fields: {
      runningTasks: c.runningTasksCount,
      pendingTasks: c.pendingTasksCount,
      services: c.activeServicesCount,
      containerInstances: c.registeredContainerInstancesCount,
      capacityProviders: c.capacityProviders,
    },
  });

const ecsService = (s) =>
  resource("ecs-service", s.serviceArn, {
    name: s.serviceName,
    tags: list(s.tags),
    state: s.status,
    fields: {
      launchType: first(
        s.launchType,
        list(s.capacityProviderStrategy)
          .map((c) => c.capacityProvider)
          .join(","),
      ),
      desired: s.desiredCount,
      running: s.runningCount,
      pending: s.pendingCount,
      taskDefinition: lastSegment(s.taskDefinition, "/"),
      schedulingStrategy: s.schedulingStrategy,
      created: s.createdAt,
    },
    links: [
      link("ecs-cluster", s.clusterArn, "cluster"),
      ...each(s.loadBalancers, (lb) => link("target-group", lb.targetGroupArn, "registers with")),
      ...subnetLinks(get(s, "networkConfiguration.awsvpcConfiguration.subnets")),
      ...sgLinks(get(s, "networkConfiguration.awsvpcConfiguration.securityGroups")),
    ],
  });

async function ecsServices(scan, clusterArns) {
  const listed = await fanout(scan, {
    kind: "ecs-service",
    op: "ecs list-services",
    items: clusterArns,
    cap: LIMITS.ecsClusters,
    args: (arn) => ["--cluster", arn, "--max-items", String(LIMITS.ecsServices)],
  });
  const batches = each(listed, ({ item, data }) =>
    chunks(list(data.serviceArns), 10).map((arns) => ({ cluster: item, arns })),
  );
  const described = await fanout(scan, {
    kind: "ecs-service",
    op: "ecs describe-services",
    items: batches,
    cap: Infinity,
    args: ({ cluster, arns }) => ["--cluster", cluster, "--include", "TAGS", "--services", ...arns],
  });
  addAll(
    scan,
    each(described, ({ data }) => list(data.services)),
    ecsService,
  );
}

async function scanEcs(scan) {
  const arns = await fetchList(scan, { kind: "ecs-cluster", op: "ecs list-clusters", pick: (d) => d.clusterArns });
  const described = await fanout(scan, {
    kind: "ecs-cluster",
    op: "ecs describe-clusters",
    items: chunks(arns, 100),
    args: (batch) => ["--include", "TAGS", "--clusters", ...batch],
  });
  addAll(
    scan,
    each(described, ({ data }) => list(data.clusters)),
    ecsCluster,
  );
  await ecsServices(scan, arns);
}

// ---------- EKS ----------

const eksCluster = (name, c = {}) =>
  resource("eks-cluster", name, {
    tags: c.name ? first(c.tags, {}) : undefined,
    state: c.status,
    fields: {
      version: c.version,
      platformVersion: c.platformVersion,
      endpointPublic: get(c, "resourcesVpcConfig.endpointPublicAccess"),
      endpointPrivate: get(c, "resourcesVpcConfig.endpointPrivateAccess"),
      created: c.createdAt,
    },
    links: [
      link("vpc", get(c, "resourcesVpcConfig.vpcId"), "vpc"),
      ...subnetLinks(get(c, "resourcesVpcConfig.subnetIds")),
      ...sgLinks(get(c, "resourcesVpcConfig.securityGroupIds")),
      link("security-group", get(c, "resourcesVpcConfig.clusterSecurityGroupId"), "cluster security group"),
      link("iam-role", c.roleArn, "role"),
    ],
  });

async function scanEks(scan) {
  const names = await fetchList(scan, { kind: "eks-cluster", op: "eks list-clusters", pick: (d) => d.clusters });
  const described = await fanout(scan, {
    kind: "eks-cluster",
    op: "eks describe-cluster",
    items: names,
    cap: LIMITS.eksClusters,
    args: (name) => ["--name", name],
  });
  const byName = new Map(described.map(({ item, data }) => [item, data.cluster]));
  addAll(scan, names, (name) => eksCluster(name, byName.get(name)));
}

// ---------- ElastiCache ----------

const cacheCluster = (c) =>
  resource("cache-cluster", c.CacheClusterId, {
    state: c.CacheClusterStatus,
    fields: {
      engine: c.Engine,
      engineVersion: c.EngineVersion,
      nodeType: c.CacheNodeType,
      nodes: c.NumCacheNodes,
      az: c.PreferredAvailabilityZone,
      replicationGroup: c.ReplicationGroupId,
      transitEncryption: c.TransitEncryptionEnabled,
      atRestEncryption: c.AtRestEncryptionEnabled,
    },
    links: [
      ...sgLinks(list(c.SecurityGroups).map((g) => g.SecurityGroupId)),
      link("cache-subnet-group", c.CacheSubnetGroupName, "subnet group"),
    ],
  });

const cacheSubnetGroup = (g) =>
  resource("cache-subnet-group", g.CacheSubnetGroupName, {
    links: [link("vpc", g.VpcId, "vpc"), ...subnetLinks(list(g.Subnets).map((s) => s.SubnetIdentifier))],
  });

async function scanElasticache(scan) {
  const [clusters, groups] = await Promise.all([
    fetchList(scan, { kind: "cache-cluster", op: "elasticache describe-cache-clusters", pick: (d) => d.CacheClusters }),
    fetchList(scan, {
      kind: "cache-subnet-group",
      op: "elasticache describe-cache-subnet-groups",
      pick: (d) => d.CacheSubnetGroups,
    }),
  ]);
  addAll(scan, clusters, cacheCluster);
  addAll(scan, groups, cacheSubnetGroup);
}

// ---------- DynamoDB ----------

const dynamodbTable = (name, t = {}) =>
  resource("dynamodb-table", name, {
    state: t.TableStatus,
    fields: {
      items: t.ItemCount,
      sizeBytes: t.TableSizeBytes,
      billingMode: t.TableName ? first(get(t, "BillingModeSummary.BillingMode"), "PROVISIONED") : undefined,
      rcu: get(t, "ProvisionedThroughput.ReadCapacityUnits"),
      wcu: get(t, "ProvisionedThroughput.WriteCapacityUnits"),
      gsis: count(t.GlobalSecondaryIndexes),
      streamEnabled: get(t, "StreamSpecification.StreamEnabled"),
      tableClass: get(t, "TableClassSummary.TableClass"),
      deletionProtection: t.DeletionProtectionEnabled,
      created: t.CreationDateTime,
      replicas: list(t.Replicas).map((r) => r.RegionName),
    },
  });

async function scanDynamodb(scan) {
  const names = await fetchList(scan, {
    kind: "dynamodb-table",
    op: "dynamodb list-tables",
    pick: (d) => d.TableNames,
  });
  const described = await fanout(scan, {
    kind: "dynamodb-table",
    op: "dynamodb describe-table",
    items: names,
    args: (name) => ["--table-name", name],
  });
  const byName = new Map(described.map(({ item, data }) => [item, data.Table]));
  addAll(scan, names, (name) => dynamodbTable(name, byName.get(name)));
}

// ---------- S3 ----------

async function scanS3(scan) {
  const buckets = await fetchList(scan, {
    kind: "s3-bucket",
    op: "s3api list-buckets",
    pick: (d) => d.Buckets,
    args: ["--bucket-region", scan.region],
  });
  addAll(scan, buckets, (b) =>
    resource("s3-bucket", b.Name, { fields: { created: b.CreationDate, region: first(b.BucketRegion, scan.region) } }),
  );
}

// ---------- SQS ----------

const SQS_ATTRIBUTES = [
  "QueueArn",
  "ApproximateNumberOfMessages",
  "ApproximateNumberOfMessagesNotVisible",
  "ApproximateNumberOfMessagesDelayed",
  "MessageRetentionPeriod",
  "VisibilityTimeout",
  "CreatedTimestamp",
  "SqsManagedSseEnabled",
  "KmsMasterKeyId",
  "RedrivePolicy",
];

function queueArn(scan, url) {
  const [account, name] = new URL(url).pathname.split("/").filter(Boolean);
  return `arn:${scan.partition}:sqs:${scan.region}:${account}:${name}`;
}

function deadLetterTarget(policy) {
  try {
    return JSON.parse(policy).deadLetterTargetArn;
  } catch {
    return undefined;
  }
}

const epochIso = (seconds) => (seconds ? new Date(Number(seconds) * 1000).toISOString() : undefined);

const queueEncrypted = (a) => (a.QueueArn ? a.SqsManagedSseEnabled === "true" || Boolean(a.KmsMasterKeyId) : undefined);
const redriveLink = (a) =>
  link("sqs-queue", a.RedrivePolicy ? deadLetterTarget(a.RedrivePolicy) : undefined, "dead-letter");

const sqsQueue = (arn, a = {}) =>
  resource("sqs-queue", first(a.QueueArn, arn), {
    name: lastSegment(arn, ":"),
    fields: {
      fifo: arn.endsWith(".fifo"),
      messages: number(a.ApproximateNumberOfMessages),
      inFlight: number(a.ApproximateNumberOfMessagesNotVisible),
      delayed: number(a.ApproximateNumberOfMessagesDelayed),
      retentionS: number(a.MessageRetentionPeriod),
      visibilityTimeoutS: number(a.VisibilityTimeout),
      created: epochIso(a.CreatedTimestamp),
      encrypted: queueEncrypted(a),
    },
    links: [redriveLink(a)],
  });

async function scanSqs(scan) {
  const urls = await fetchList(scan, { kind: "sqs-queue", op: "sqs list-queues", pick: (d) => d.QueueUrls });
  const attributes = await fanout(scan, {
    kind: "sqs-queue",
    op: "sqs get-queue-attributes",
    items: urls,
    args: (url) => ["--queue-url", url, "--attribute-names", ...SQS_ATTRIBUTES],
  });
  const byUrl = new Map(attributes.map(({ item, data }) => [item, data.Attributes]));
  addAll(scan, urls, (url) => sqsQueue(queueArn(scan, url), byUrl.get(url)));
}

// ---------- SNS ----------

function subscriptionLink(s) {
  if (s.Protocol === "lambda") return link("function", functionName(s.Endpoint), "delivers to");
  if (s.Protocol === "sqs") return link("sqs-queue", s.Endpoint, "delivers to");
  return null;
}

const snsTopic = (arn, subscriptions, complete) =>
  resource("sns-topic", arn, {
    name: lastSegment(arn, ":"),
    fields: {
      fifo: arn.endsWith(".fifo"),
      subscriptions: complete ? subscriptions.length : undefined,
      protocols: subscriptions?.map((s) => s.Protocol),
    },
    links: list(subscriptions).map(subscriptionLink),
  });

async function scanSns(scan) {
  const [topics, subscriptions] = await Promise.all([
    fetchList(scan, { kind: "sns-topic", op: "sns list-topics", pick: (d) => list(d.Topics).map((t) => t.TopicArn) }),
    fetchList(scan, { kind: "sns-topic", op: "sns list-subscriptions", pick: (d) => d.Subscriptions }),
  ]);
  const complete = scan.coverage.some(
    (row) => row.operation === "sns list-subscriptions" && !row.error && !row.partial,
  );
  const byTopic = Map.groupBy(subscriptions, (s) => s.TopicArn);
  addAll(scan, topics, (arn) => snsTopic(arn, byTopic.get(arn) ?? [], complete));
}

// ---------- actions ----------

const SCANNERS = {
  ec2: (scan) => scanEc2(scan, EC2_CORE),
  network: (scan) => scanEc2(scan, EC2_NETWORK),
  images: (scan) => scanEc2(scan, EC2_IMAGES),
  elb: scanElb,
  rds: scanRds,
  lambda: scanLambda,
  autoscaling: scanAutoscaling,
  ecs: scanEcs,
  eks: scanEks,
  elasticache: scanElasticache,
  dynamodb: scanDynamodb,
  s3: scanS3,
  sqs: scanSqs,
  sns: scanSns,
};

function services(input) {
  if (!Array.isArray(input.services) || !input.services.length)
    throw new RequestError("services must be a non-empty array");
  if (!input.services.every((name) => typeof name === "string" && Object.hasOwn(SCANNERS, name)))
    throw new RequestError("unknown service");
  return [...new Set(input.services)];
}

async function profilesAction() {
  const result = await runAws(["configure", "list-profiles"], { timeoutMs: 15_000, raw: true });
  if (result.error) throw new RequestError(result.error);
  if (result.missing) throw new RequestError("could not list profiles");
  const names = new Set(result.text.split(/\r?\n/).filter(Boolean));
  const profiles = [...names].filter((name) => PATTERNS.profile.test(name)).sort(byText);
  return { profiles, skipped: names.size - profiles.length };
}

async function identityAction(input) {
  const profile = valid(input, "profile");
  let region = input.region;
  if (region === undefined) {
    const result = await runAws(["configure", "get", "region"], { profile, timeoutMs: 15_000, raw: true });
    if (result.error) throw new RequestError(result.error);
    if (!result.text || !PATTERNS.region.test(result.text)) return { needsRegion: true };
    region = result.text;
  } else valid(input, "region");
  return { region, ...(await callerIdentity(profile, region)) };
}

async function verifiedIdentity(profile, region, account) {
  const identity = await callerIdentity(profile, region);
  if (identity.account !== account)
    throw new RequestError(`profile resolves to account ${identity.account} in ${region}, expected ${account}`);
  return identity;
}

async function regionsAction(input) {
  const profile = valid(input, "profile");
  const region = valid(input, "region");
  await verifiedIdentity(profile, region, valid(input, "account"));
  const result = await runAws(["ec2", "describe-regions"], { profile, region, timeoutMs: 30_000 });
  if (result.error) throw new RequestError(result.error);
  return {
    regions: list(result.data.Regions)
      .map((r) => r.RegionName)
      .filter(Boolean)
      .sort(byText),
  };
}

async function scanAction(input) {
  const [profile, region, account, chosen] = [
    valid(input, "profile"),
    valid(input, "region"),
    valid(input, "account"),
    services(input),
  ];
  const started = Date.now();
  const identity = await verifiedIdentity(profile, region, account);
  Object.assign(scope, { account, region });
  const scan = createScan(profile, region, account, identity.partition);
  await Promise.all(chosen.map((name) => SCANNERS[name](scan)));
  const clipped = Map.groupBy(
    scan.resources.filter((r) => r.partial),
    (r) => r.kind,
  );
  for (const [kind, rows] of clipped)
    scan.coverage.push(coverageRow(kind, "Metadata projection limit", rows.length, undefined, true));
  const out = { account, region, resources: scan.resources, coverage: scan.coverage, elapsedMs: Date.now() - started };
  if (scan.truncated) out.truncated = true;
  return out;
}

// ---------- cost ----------

const COST_REGION = "us-east-1";
const isoDay = (date) => date.toISOString().slice(0, 10);

// Whole months ending with month-to-date through yesterday (UTC); End is exclusive.
function costPeriod(months, now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const yesterday = new Date(end.getTime() - 86_400_000);
  const start = new Date(Date.UTC(yesterday.getUTCFullYear(), yesterday.getUTCMonth() - (months - 1), 1));
  return { start: isoDay(start), end: isoDay(end) };
}

function costMonths(input) {
  const months = input.months ?? 6;
  if (!Number.isInteger(months) || months < 1 || months > 12) throw new RequestError("months must be an integer 1-12");
  return months;
}

const round = (value) => Math.round(value * 100) / 100;

function costMetric(group, currency) {
  const metric = get(group, "Metrics.UnblendedCost") ?? {};
  if (!Number.isFinite(Number(metric.Amount)) || !/^[A-Z]{3}$/.test(metric.Unit))
    throw new RequestError("invalid cost metric");
  if (currency && currency !== metric.Unit) throw new RequestError("inconsistent cost currency");
  return metric;
}

function mergeCost(results) {
  const months = new Map();
  let currency;
  for (const period of results) {
    const start = get(period, "TimePeriod.Start");
    if (typeof start !== "string") continue;
    const month = months.get(start) ?? {
      start,
      end: get(period, "TimePeriod.End"),
      estimated: Boolean(period.Estimated),
      services: new Map(),
    };
    months.set(start, month);
    for (const group of list(period.Groups)) {
      const metric = costMetric(group, currency);
      currency = metric.Unit;
      const service = String(first(get(group, "Keys.0"), "Unknown"));
      month.services.set(service, (month.services.get(service) ?? 0) + Number(metric.Amount));
    }
  }
  return {
    currency: currency || "USD",
    months: [...months.values()].map(costMonth).sort((a, b) => byText(a.start, b.start)),
  };
}

function costMonth({ services: byService, ...month }) {
  const services = [...byService]
    .map(([service, amount]) => ({ service, amount: round(amount) }))
    .filter((s) => s.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  return { ...month, total: round([...byService.values()].reduce((sum, amount) => sum + amount, 0)), services };
}

async function costAction(input) {
  const [profile, account, months] = [valid(input, "profile"), valid(input, "account"), costMonths(input)];
  const identity = await verifiedIdentity(profile, COST_REGION, account);
  if (identity.partition !== "aws") throw new RequestError("Billing reads require the commercial AWS partition");
  const period = costPeriod(months);
  const pages = await costPages(profile, COST_REGION, account, period);
  return {
    account,
    metric: "UnblendedCost",
    ...period,
    ...mergeCost(pages.results),
    requests: pages.requests,
    partial: pages.partial,
  };
}

// Paid: each request costs about $0.01. One attempt per request (no CLI retries), at most LIMITS.costPages.
async function costPages(profile, region, account, period) {
  const base = [
    "ce",
    "get-cost-and-usage",
    "--time-period",
    `Start=${period.start},End=${period.end}`,
    "--granularity",
    "MONTHLY",
    "--metrics",
    "UnblendedCost",
    "--group-by",
    "Type=DIMENSION,Key=SERVICE",
    "--filter",
    JSON.stringify({ Dimensions: { Key: "LINKED_ACCOUNT", Values: [account] } }),
    "--no-paginate",
  ];
  const results = [];
  let token;
  let requests = 0;
  do {
    const page = await runAws(token ? [...base, "--next-page-token", String(token)] : base, {
      profile,
      region,
      timeoutMs: 30_000,
      attempts: 1,
    });
    requests++;
    if (page.error)
      throw new RequestError(`${page.error} (after ${requests} Cost Explorer request${requests > 1 ? "s" : ""})`);
    results.push(...list(page.data?.ResultsByTime));
    token = page.data?.NextPageToken;
  } while (token && requests < LIMITS.costPages);
  return { results, requests, partial: Boolean(token) };
}

// ---------- main ----------

const ACTIONS = {
  profiles: profilesAction,
  identity: identityAction,
  regions: regionsAction,
  scan: scanAction,
  cost: costAction,
};

function readInput() {
  try {
    const input = JSON.parse(readFileSync(0, "utf8") || "null");
    return input && typeof input === "object" && !Array.isArray(input) ? input : null;
  } catch {
    return null;
  }
}

async function main() {
  const input = readInput();
  if (!input) return { error: "input must be one JSON object" };
  if (typeof input.action !== "string" || !Object.hasOwn(ACTIONS, input.action))
    return { error: "action must be one of profiles, identity, regions, scan, cost" };
  try {
    await requireCliV2();
    return await ACTIONS[input.action](input);
  } catch (error) {
    return { error: error instanceof RequestError ? error.message : "internal error" };
  }
}

process.stdout.write(`${JSON.stringify(await main())}\n`);
