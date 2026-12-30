#!/usr/bin/env node
// Read-only Kubernetes helper for the Kubernetes Explorer page.
// applePi.run("node kubernetes-explorer/read.mjs", [], request) writes one JSON request to stdin; this prints one JSON
// result to stdout and always exits 0, so raw kubectl stderr never reaches the page. It only runs `kubectl config
// view` (local names and namespace defaults), `kubectl get` and `kubectl logs`. Cluster reads have an explicit
// --context. No shell; every process has a deadline.
import { spawn } from "node:child_process";

const REQUEST_TIMEOUT = "15s";
const KILL_AFTER_MS = 20_000;
const GET_BYTES = 64 * 1024 * 1024;
const LOG_BYTES = 512 * 1024;
const STDIN_BYTES = 64 * 1024;
const TAILS = new Set([50, 200, 500]);
const PARALLEL = 3;

const CONTEXT = /^[A-Za-z0-9_][\x21-\x7e]{0,252}$/;
const LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const SUBDOMAIN = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Failure extends Error {}
const fail = (message) => {
  throw new Failure(message);
};

// ---- kubectl ---------------------------------------------------------------------------------------------------------

const CAUSES = [
  [/forbidden/i, "is not permitted by RBAC for this identity"],
  [
    /unauthorized|must be logged in|provide credentials/i,
    "was rejected: credentials are missing or expired; sign in again for this context",
  ],
  [
    /exec plugin|getting credentials|executable .* not found|token.*expired/i,
    "failed while getting credentials; check the context's auth plugin and sign in again",
  ],
  [/context .* (was )?not found|no context exists/i, "failed: the context is not in the kubeconfig"],
  [
    /doesn't have a resource type|the server could not find the requested resource/i,
    "failed: the cluster does not serve this resource",
  ],
  [/previous terminated container/i, "found no previous container instance (it has not restarted)"],
  [/notfound|not found/i, "failed: not found"],
  [/timeout|timed out|deadline exceeded/i, "timed out reaching the cluster"],
  [
    /unable to connect|connection refused|no such host|dial tcp|tls|x509|certificate|eof/i,
    "could not reach the cluster API (network, VPN or certificate problem)",
  ],
];

function explain(what, stderr) {
  const match = CAUSES.find(([pattern]) => pattern.test(stderr));
  return {
    forbidden: match?.[0] === CAUSES[0][0],
    message: `${what} ${match?.[1] ?? "failed (kubectl returned an error)"}`,
  };
}

// Runs kubectl with fixed argv; resolves {ok, stdout} or {ok:false, message, forbidden}. Never rejects.
function kubectl(args, what, limit = GET_BYTES) {
  return new Promise((resolve) => {
    const child = spawn("kubectl", args, { stdio: ["ignore", "pipe", "pipe"], shell: false });
    const out = [];
    let size = 0;
    let stderr = "";
    let over = false;
    const timer = setTimeout(
      () => finish({ ok: false, message: `${what} timed out after ${KILL_AFTER_MS / 1000}s` }),
      KILL_AFTER_MS,
    );
    function finish(result) {
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(result);
    }
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) over = true;
      else out.push(chunk);
      if (over) finish({ ok: false, message: `${what} returned more than ${limit} bytes` });
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 8192) stderr += chunk;
    });
    child.on("error", (error) =>
      finish({
        ok: false,
        message:
          error.code === "ENOENT" ? "kubectl is not installed or not on PATH" : `${what} could not start kubectl`,
      }),
    );
    child.on("close", (code) =>
      finish(
        code === 0 && !over
          ? { ok: true, stdout: Buffer.concat(out).toString("utf8") }
          : { ok: false, ...explain(what, stderr) },
      ),
    );
  });
}

const scoped = (context, ...args) => [`--context=${context}`, `--request-timeout=${REQUEST_TIMEOUT}`, ...args];

async function kubectlJson(args, what) {
  const result = await kubectl(args, what);
  if (!result.ok) return result;
  try {
    return { ok: true, value: JSON.parse(result.stdout) };
  } catch {
    return { ok: false, message: `${what} returned output that is not JSON` };
  }
}

// ---- validation ------------------------------------------------------------------------------------------------------

// Project at the CLI boundary, not from a full config dump. Go's %q escapes record separators even for
// unsupported names; printable ASCII uses JSON-compatible quoting. Never split unquoted kubeconfig data.
const SCOPE_TEMPLATE =
  '{{if index . "current-context"}}{{printf "%q" (index . "current-context")}}{{end}}{{"\\n"}}' +
  '{{range .contexts}}{{printf "%q\\t" .name}}{{if .context.namespace}}{{printf "%q" .context.namespace}}{{end}}{{"\\n"}}{{end}}';
function unquote(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function listContexts() {
  const result = await kubectl(
    ["config", "view", `--output=go-template=${SCOPE_TEMPLATE}`],
    "Reading kubeconfig",
    1024 * 1024,
  );
  if (!result.ok) fail(result.message);
  const [first, ...rows] = result.stdout.split(/\r?\n/);
  const current = unquote(first);
  const contexts = [];
  for (const row of rows) {
    const [raw, ns] = row.split("\t");
    const context = unquote(raw);
    if (typeof context !== "string" || !CONTEXT.test(context)) continue;
    const namespace = ns === "" ? "default" : unquote(ns);
    contexts.push({
      context,
      current: context === current,
      namespace: typeof namespace === "string" && LABEL.test(namespace) ? namespace : null,
    });
  }
  return contexts;
}

async function checkContext(context) {
  if (typeof context !== "string" || !CONTEXT.test(context)) fail("context must be a kubeconfig context name");
  if (!(await listContexts()).some((c) => c.context === context))
    fail(`context ${JSON.stringify(context)} is not in the kubeconfig`);
  return context;
}

function checkName(value, pattern, field) {
  if (typeof value !== "string" || !pattern.test(value)) fail(`${field} must be a valid Kubernetes name`);
  return value;
}

// ---- projection ------------------------------------------------------------------------------------------------------

// A shape keeps only what it names: true keeps a value whole, an object recurses (through arrays), a function maps.
function pick(value, shape) {
  if (value === undefined || value === null) return undefined;
  if (shape === true) return value;
  if (typeof shape === "function") return shape(value);
  if (Array.isArray(value)) return value.map((item) => pick(item, shape));
  if (typeof value !== "object") return undefined;
  const kept = {};
  for (const [key, inner] of Object.entries(shape)) {
    const result = pick(value[key], inner);
    if (result !== undefined) kept[key] = result;
  }
  return kept;
}

const REVISION = "deployment.kubernetes.io/revision";
const annotations = (value) => (typeof value[REVISION] === "string" ? { [REVISION]: value[REVISION] } : undefined);
const METADATA = {
  uid: true,
  resourceVersion: true,
  name: true,
  namespace: true,
  creationTimestamp: true,
  deletionTimestamp: true,
  generation: true,
  ownerReferences: { apiVersion: true, kind: true, name: true, uid: true, controller: true },
  labels: true,
  annotations,
};
const CONTAINER = {
  name: true,
  image: true,
  resources: { requests: true, limits: true },
  ports: { name: true, containerPort: true, protocol: true },
};
const TEMPLATE = { metadata: { labels: true }, spec: { containers: CONTAINER, initContainers: CONTAINER } };
const STATE = {
  waiting: { reason: true, message: true },
  running: { startedAt: true },
  terminated: { reason: true, exitCode: true, signal: true, startedAt: true, finishedAt: true },
};
const CONTAINER_STATUS = {
  name: true,
  image: true,
  ready: true,
  started: true,
  restartCount: true,
  state: STATE,
  lastState: STATE,
};
const CONDITIONS = {
  type: true,
  status: true,
  reason: true,
  message: true,
  lastTransitionTime: true,
  lastUpdateTime: true,
};
const WORKLOAD = {
  observedGeneration: true,
  replicas: true,
  readyReplicas: true,
  availableReplicas: true,
  conditions: CONDITIONS,
};
const JOB_SPEC = {
  parallelism: true,
  completions: true,
  backoffLimit: true,
  activeDeadlineSeconds: true,
  ttlSecondsAfterFinished: true,
  suspend: true,
  completionMode: true,
  selector: true,
  template: TEMPLATE,
};

const SHAPES = {
  Deployment: {
    spec: {
      replicas: true,
      selector: true,
      paused: true,
      minReadySeconds: true,
      progressDeadlineSeconds: true,
      strategy: true,
      template: TEMPLATE,
    },
    status: { ...WORKLOAD, updatedReplicas: true, unavailableReplicas: true },
  },
  ReplicaSet: {
    spec: { replicas: true, selector: true, minReadySeconds: true, template: TEMPLATE },
    status: { ...WORKLOAD, fullyLabeledReplicas: true },
  },
  StatefulSet: {
    spec: {
      replicas: true,
      selector: true,
      serviceName: true,
      podManagementPolicy: true,
      updateStrategy: true,
      template: TEMPLATE,
    },
    status: { ...WORKLOAD, currentReplicas: true, updatedReplicas: true, currentRevision: true, updateRevision: true },
  },
  DaemonSet: {
    spec: { selector: true, minReadySeconds: true, updateStrategy: true, template: TEMPLATE },
    status: {
      observedGeneration: true,
      desiredNumberScheduled: true,
      currentNumberScheduled: true,
      updatedNumberScheduled: true,
      numberReady: true,
      numberAvailable: true,
      numberUnavailable: true,
      numberMisscheduled: true,
      conditions: CONDITIONS,
    },
  },
  Job: {
    spec: JOB_SPEC,
    status: {
      active: true,
      ready: true,
      succeeded: true,
      failed: true,
      startTime: true,
      completionTime: true,
      conditions: CONDITIONS,
    },
  },
  CronJob: {
    spec: {
      schedule: true,
      timeZone: true,
      suspend: true,
      concurrencyPolicy: true,
      startingDeadlineSeconds: true,
      successfulJobsHistoryLimit: true,
      failedJobsHistoryLimit: true,
      jobTemplate: { metadata: { labels: true }, spec: JOB_SPEC },
    },
    status: {
      active: { kind: true, name: true, namespace: true, uid: true },
      lastScheduleTime: true,
      lastSuccessfulTime: true,
    },
  },
  Pod: {
    spec: { nodeName: true, restartPolicy: true, containers: CONTAINER, initContainers: CONTAINER },
    status: {
      phase: true,
      reason: true,
      message: true,
      qosClass: true,
      hostIP: true,
      podIP: true,
      startTime: true,
      conditions: CONDITIONS,
      containerStatuses: CONTAINER_STATUS,
      initContainerStatuses: CONTAINER_STATUS,
    },
  },
  Service: {
    spec: {
      type: true,
      selector: true,
      clusterIP: true,
      ports: { name: true, protocol: true, port: true, targetPort: true, nodePort: true },
    },
    status: { loadBalancer: { ingress: { ip: true, hostname: true } } },
  },
  Event: {
    type: true,
    reason: true,
    message: true,
    count: true,
    firstTimestamp: true,
    lastTimestamp: true,
    eventTime: true,
    action: true,
    reportingComponent: true,
    source: { component: true, host: true },
    series: { count: true, lastObservedTime: true },
    involvedObject: { apiVersion: true, kind: true, name: true, namespace: true, uid: true, fieldPath: true },
  },
};

// resource argument, expected apiVersion, cap on items kept
const KINDS = [
  ["Deployment", "deployments.apps", "apps/v1", 1000],
  ["ReplicaSet", "replicasets.apps", "apps/v1", 1000],
  ["StatefulSet", "statefulsets.apps", "apps/v1", 1000],
  ["DaemonSet", "daemonsets.apps", "apps/v1", 1000],
  ["Job", "jobs.batch", "batch/v1", 1000],
  ["CronJob", "cronjobs.batch", "batch/v1", 1000],
  ["Pod", "pods", "v1", 2000],
  ["Service", "services", "v1", 1000],
  ["Event", "events", "v1", 500],
];

const project = (kind, apiVersion, object) => ({
  apiVersion,
  kind,
  metadata: pick(object.metadata, METADATA),
  ...pick(object, SHAPES[kind]),
});
const eventTime = (event) =>
  event.series?.lastObservedTime ?? event.lastTimestamp ?? event.eventTime ?? event.metadata?.creationTimestamp ?? "";

function newest(kind, items) {
  if (kind !== "Event") return items;
  return [...items].sort((a, b) => Date.parse(eventTime(b)) - Date.parse(eventTime(a)));
}

function listingIssue(kind, total, matching, kept) {
  if (total === kept) return null;
  const notes = [];
  if (matching !== total) notes.push("skipped unexpected identity, namespace or API version");
  if (kept !== matching) notes.push(kind === "Event" ? "newest first" : "limit reached");
  return { kind, message: `Showing ${kept} of ${total} ${kind}s (${notes.join("; ")})` };
}

async function readKind([kind, resource, apiVersion, cap], context, namespace) {
  const what = `Listing ${kind}s in ${namespace}`;
  const result = await kubectlJson(scoped(context, "get", resource, `--namespace=${namespace}`, "--output=json"), what);
  if (!result.ok)
    return { ok: false, items: [], issue: { kind, message: result.message }, forbidden: result.forbidden === true };
  const listed = result.value?.items;
  if (!Array.isArray(listed))
    return { ok: false, items: [], issue: { kind, message: `${what} returned no item list` } };
  const matching = listed.filter(
    (item) =>
      item?.metadata?.namespace === namespace &&
      item.metadata.uid &&
      item.metadata.name &&
      (item.apiVersion ?? apiVersion) === apiVersion &&
      (item.kind ?? kind) === kind,
  );
  const kept = newest(kind, matching)
    .slice(0, cap)
    .map((item) => project(kind, apiVersion, item));
  const issue = listingIssue(kind, listed.length, matching.length, kept.length);
  return { ok: true, items: kept, issue };
}

async function inBatches(work, size) {
  const results = [];
  for (let start = 0; start < work.length; start += size)
    results.push(...(await Promise.all(work.slice(start, start + size).map((run) => run()))));
  return results;
}

// ---- actions ---------------------------------------------------------------------------------------------------------

async function contexts() {
  return { contexts: await listContexts() };
}

async function namespaces(request) {
  const context = await checkContext(request.context);
  const result = await kubectl(
    scoped(context, "get", "namespaces", "--output=name"),
    "Listing namespaces",
    4 * 1024 * 1024,
  );
  if (!result.ok) fail(result.message);
  const names = result.stdout.split("\n").map((line) => line.trim().replace(/^namespace\//, ""));
  return { namespaces: names.filter((name) => LABEL.test(name)).sort() };
}

async function snapshot(request) {
  const context = await checkContext(request.context);
  const namespace = checkName(request.namespace, LABEL, "namespace");
  const capturedAt = new Date().toISOString();
  const results = await inBatches(
    KINDS.map((entry) => () => readKind(entry, context, namespace)),
    PARALLEL,
  );
  // Partial RBAC is normal, but never replace a useful snapshot if all requests failed.
  const hard = results.find((result) => !result.ok && !result.forbidden);
  if (results.every((result) => !result.ok))
    fail(hard ? hard.issue.message : `RBAC denies all snapshot reads in ${namespace}`);
  return {
    context,
    namespace,
    capturedAt,
    items: results.flatMap((result) => result.items),
    issues: results.flatMap((result) => (result.issue ? [result.issue] : [])),
  };
}

async function readPod(context, namespace, pod) {
  const result = await kubectlJson(
    scoped(context, "get", "pods", pod, `--namespace=${namespace}`, "--output=json"),
    `Reading pod ${pod}`,
  );
  if (!result.ok) fail(result.message);
  return result.value;
}

function checkLogRequest(request) {
  const tail = request.tail ?? 200;
  if (!TAILS.has(tail)) fail("tail must be 50, 200 or 500");
  if (typeof (request.previous ?? false) !== "boolean") fail("previous must be true or false");
  if (typeof request.uid !== "string" || !UID.test(request.uid)) fail("uid must be the pod's metadata.uid");
  return {
    namespace: checkName(request.namespace, LABEL, "namespace"),
    pod: checkName(request.pod, SUBDOMAIN, "pod"),
    container: checkName(request.container, LABEL, "container"),
    tail,
    previous: request.previous === true,
  };
}

function checkSamePod(object, uid, pod) {
  if (object?.metadata?.uid !== uid) fail(`Pod ${pod} was replaced (its UID changed); refresh the snapshot`);
}

async function logs(request) {
  const context = await checkContext(request.context);
  const { namespace, pod, container, tail, previous } = checkLogRequest(request);
  const before = await readPod(context, namespace, pod);
  checkSamePod(before, request.uid, pod);
  const names = [...(before.spec?.containers ?? []), ...(before.spec?.initContainers ?? [])].map((item) => item.name);
  if (!names.includes(container)) fail(`Pod ${pod} has no container ${container}`);
  const args = [
    "logs",
    `pod/${pod}`,
    `--namespace=${namespace}`,
    `--container=${container}`,
    `--tail=${tail}`,
    `--limit-bytes=${LOG_BYTES}`,
    "--timestamps",
  ];
  if (previous) args.push("--previous");
  const what = `Reading ${previous ? "previous " : ""}logs of ${pod}/${container}`;
  const result = await kubectl(scoped(context, ...args), what, LOG_BYTES + 64 * 1024);
  if (!result.ok) fail(result.message);
  checkSamePod(await readPod(context, namespace, pod), request.uid, pod);
  return { text: result.stdout, capturedAt: new Date().toISOString() };
}

const ACTIONS = { contexts, namespaces, snapshot, logs };

async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > STDIN_BYTES) fail("request is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
  } catch {
    return fail("request must be JSON");
  }
}

async function main() {
  const request = await readRequest();
  const action = Object.hasOwn(ACTIONS, request?.action ?? "") ? ACTIONS[request.action] : null;
  if (!action) fail("action must be contexts, namespaces, snapshot or logs");
  return action(request);
}

main()
  .catch((error) => ({ error: error instanceof Failure ? error.message : "The Kubernetes helper failed unexpectedly" }))
  .then((result) => process.stdout.write(`${JSON.stringify(result)}\n`));
