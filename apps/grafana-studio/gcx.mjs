// Read-only stdin JSON bridge to the grafana/gcx CLI. One request object on
// stdin, one response object on stdout. Every argv is built from a fixed
// read-only template; user values travel only as validated flag values.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const MAX_BYTES = 4 * 1024 * 1024; // cap on both gcx stdout and the bridge response
const TIMEOUT_MS = 45000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const TIME = /^(now([+-]\d{1,6}(ms|s|m|h|d|w|y))?|\d{9,19}|\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d))$/;
const STEP = /^\d{1,6}(ms|s|m|h|d)$/;
const LIMITS = { series: 500, points: 11000, lines: 1000, spans: 5000, text: 4096, attr: 1024 };

class BadRequest extends Error {}

function valid(value, pattern, max) {
  if (typeof value !== "string" || value.length > max || /[\0\r]/.test(value)) return false;
  return Boolean(value.trim()) && (!pattern || pattern.test(value));
}

function str(input, key, pattern, { optional = false, max = 200 } = {}) {
  const value = input[key];
  if (optional && (value == null || value === "")) return undefined;
  if (!valid(value, pattern, max)) throw new BadRequest(`Missing or invalid ${key}.`);
  return value;
}

function int(input, key, fallback, max) {
  const value = input[key] ?? fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new BadRequest(`${key} must be an integer from 1 to ${max}.`);
  }
  return value;
}

function oneOf(input, key, values) {
  const value = input[key];
  if (value == null || value === "") return undefined;
  if (!values.includes(value)) throw new BadRequest(`${key} must be one of ${values.join(", ")}.`);
  return value;
}

function opt(flag, value) {
  return value === undefined ? [] : [`${flag}=${value}`];
}

function range(input) {
  return [`--from=${str(input, "from", TIME, { max: 40 })}`, `--to=${str(input, "to", TIME, { max: 40 })}`];
}

function datasource(input) {
  return opt("--datasource", str(input, "datasource", NAME));
}

function expr(input, key = "expr") {
  return `--expr=${str(input, key, null, { max: 8000 })}`;
}

// ---- argv templates (read-only commands only) ----

const PLANS = {
  sources: () => ({ argv: ["datasources", "list"] }),
  values: (i) => {
    const plugin = oneOf(i, "plugin", ["prometheus", "loki"]);
    if (!plugin || (i.match && plugin !== "prometheus")) throw new BadRequest("Unsupported label lookup.");
    return {
      argv: [
        "datasources",
        plugin,
        "labels",
        ...datasource(i),
        `--label=${str(i, "label", /^[A-Za-z_][A-Za-z0-9_]*$/)}`,
        ...opt("--match", str(i, "match", null, { optional: true, max: 2000 })),
      ],
    };
  },
  contexts: () => ({ argv: ["config", "list-contexts"], context: false }),
  catalog: (i) => {
    const query = str(i, "query", null, { optional: true });
    const limit = `--limit=${int(i, "limit", 50, 500)}`;
    if (!query)
      return {
        argv: [
          "dashboards",
          "list",
          limit,
          ...opt("--continue", str(i, "cursor", null, { optional: true, max: 8192 })),
        ],
      };
    return { argv: ["dashboards", "search", limit], positional: query };
  },
  dashboard: (i) => ({ argv: ["dashboards", "get"], positional: str(i, "uid", NAME) }),
  alerts: (i) => ({
    argv: [
      "alert",
      "rules",
      "list",
      "--limit=0",
      ...opt("--state", oneOf(i, "state", ["firing", "pending", "inactive"])),
      ...opt("--folder", str(i, "folder", NAME, { optional: true })),
      ...opt("--group", str(i, "group", null, { optional: true })),
    ],
    limit: int(i, "limit", 200, 2000),
  }),
  metrics: (i) => ({
    argv: [
      "datasources",
      "prometheus",
      "query",
      ...datasource(i),
      expr(i),
      ...range(i),
      ...opt("--step", str(i, "step", STEP, { optional: true })),
    ],
  }),
  logs: (i) => ({
    argv: [
      "datasources",
      "loki",
      "query",
      ...datasource(i),
      expr(i),
      ...range(i),
      `--limit=${int(i, "limit", 100, LIMITS.lines)}`,
    ],
    direction: oneOf(i, "direction", ["backward", "forward"]) ?? "backward",
  }),
  traces: (i) => ({
    argv: [
      "datasources",
      "tempo",
      "query",
      ...datasource(i),
      `--expr=${str(i, "query", null, { max: 8000 })}`,
      ...range(i),
      `--limit=${int(i, "limit", 20, 200)}`,
    ],
  }),
  trace: (i) => ({
    argv: ["datasources", "tempo", "get", ...datasource(i), ...(i.from || i.to ? range(i) : [])],
    positional: str(i, "traceId", /^[0-9a-fA-F]{1,32}$/),
  }),
};

// ---- redaction ----

const SECRET_PATTERNS = [
  [/(authorization|cookie|x-api-key)\s*[:=]\s*\S+(\s+\S+)?/gi, "$1: [redacted]"],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]"],
  [/\b(glsa|glc|glpat|gho|ghp|eyJ)[A-Za-z0-9._~+/=-]{10,}/g, "[redacted]"],
  [/((?:token|secret|password|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',&]+/gi, "$1[redacted]"],
  [/(\/\/)[^/\s:@]+:[^/\s@]+@/g, "$1[redacted]@"],
];

function redact(text) {
  let out = String(text ?? "");
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out.length > 2048 ? `${out.slice(0, 2048)}…` : out;
}

function cleanUrl(value) {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol)) return undefined;
    return `${url.protocol}//${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return undefined;
  }
}

// ---- process ----

// Drop every variable that could retarget gcx (GRAFANA_SERVER/TOKEN, GCX_CONFIG,
// agent mode, auto-approve, verbose payload logging). The explicit --context and
// the user's default config file are the only source of the Grafana target.
function childEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(GCX_|GRAFANA_)/.test(key)) env[key] = value;
  }
  return { ...env, NO_COLOR: "1", DO_NOT_TRACK: "1", GCX_NO_UPDATE_NOTIFIER: "1", GCX_TELEMETRY: "false" };
}

class CliError extends Error {
  constructor(code, message, stderr) {
    super(message);
    this.code = code;
    this.stderr = stderr;
  }
}

function failure(run) {
  const code = run.error?.code;
  if (code === "ENOENT") return new CliError("not_found_cli", "gcx is not installed or not on PATH.");
  if (code === "ENOBUFS") return new CliError("too_large", "gcx output exceeded the bridge limit.");
  if (code === "ETIMEDOUT" || run.signal) return new CliError("timeout", "gcx timed out.");
  const stderr = redact(run.stderr);
  const message = stderr.split("\n").find((line) => line.trim()) || `gcx exited with ${run.status}.`;
  const notFound = /not found|404/i.test(stderr) ? "not_found" : "cli_failed";
  return new CliError(notFound, message.slice(0, 300), stderr);
}

function gcx(argv) {
  const run = spawnSync("gcx", argv, {
    encoding: "utf8",
    env: childEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    timeout: TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: MAX_BYTES,
  });
  if (run.error || run.status !== 0) throw failure(run);
  try {
    return JSON.parse(run.stdout);
  } catch {
    throw new CliError("bad_output", "gcx did not return JSON.", redact(run.stdout.slice(0, 200)));
  }
}

// ---- shape helpers ----

// First defined value among dotted paths of obj.
function pick(obj, ...paths) {
  for (const path of paths) {
    const value = path.split(".").reduce((v, k) => (v == null ? undefined : v[k]), obj);
    if (value != null) return value;
  }
  return undefined;
}

function need(ok, what) {
  if (!ok) throw new CliError("bad_output", `gcx returned an unexpected ${what} shape.`);
}

const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const text = (v, max = LIMITS.text) => (typeof v === "string" ? v.slice(0, max) : undefined);

function items(raw, ...keys) {
  if (Array.isArray(raw)) return raw;
  for (const key of ["items", ...keys]) if (Array.isArray(raw?.[key])) return raw[key];
  return need(false, "list");
}

function strMap(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [k, v] of Object.entries(value)) out[k] = text(String(v), LIMITS.attr);
  return out;
}

function nsToMs(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n / 1e6) : null;
}

// ---- catalog ----

function catalogItem(item) {
  const folder = item.metadata?.annotations?.["grafana.app/folder"];
  return {
    uid: pick(item, "metadata.name", "uid", "name"),
    folder: pick(item, "folderTitle", "folderName"),
    title: pick(item, "spec.title", "title", "metadata.name"),
    folderUid: pick(item, "spec.folder", "folderUid") ?? folder ?? null,
    tags: arr(pick(item, "spec.tags", "tags")),
  };
}

function catalog(raw) {
  return {
    cursor: pick(raw, "metadata.continue", "continue", "continueToken"),
    dashboards: items(raw, "hits", "dashboards")
      .map(catalogItem)
      .filter((d) => d.uid),
  };
}

// ---- dashboard ----

function signal(type) {
  const t = String(type ?? "").toLowerCase();
  if (t.includes("prometheus") || t.includes("mimir")) return "metrics";
  if (t.includes("loki")) return "logs";
  if (t.includes("tempo")) return "traces";
  return "other";
}

function dsRef(value) {
  if (isObj(value)) return { type: value.type ?? value.group, uid: value.uid ?? value.name };
  if (typeof value === "string") return { uid: value, legacy: true };
  return {};
}

function targetExpr(t) {
  const expr = t.expr ?? t.query ?? t.rawSql ?? t.expression ?? t.queryText;
  // Never send a truncated expression back as a runnable query.
  return typeof expr === "string" && expr.length <= 8000 ? expr : "";
}

function classicQuery(target, panelDs) {
  const ds = target.datasource ? dsRef(target.datasource) : panelDs;
  return {
    refId: target.refId ?? "",
    expr: targetExpr(target),
    datasource: ds,
    kind: signal(ds.type),
    hide: target.hide === true,
  };
}

function classicPanel(panel, row) {
  const ds = dsRef(panel.datasource);
  return {
    id: panel.id,
    title: panel.title ?? "",
    type: panel.type,
    row,
    gridPos: panel.gridPos,
    datasource: ds,
    queries: arr(panel.targets).map((t) => classicQuery(t, ds)),
  };
}

function classicPanels(spec) {
  const out = [];
  let row;
  const visit = (panel) => {
    if (panel.type !== "row") return out.push(classicPanel(panel, row));
    row = panel.title ?? "";
    arr(panel.panels).forEach(visit);
  };
  arr(spec.panels).forEach(visit);
  return out;
}

function v2Query(entry) {
  const spec = entry.spec ?? {};
  const query = spec.query ?? {};
  const ds = { type: query.group ?? query.kind, uid: query.datasource?.name ?? spec.datasource?.uid };
  return {
    refId: spec.refId ?? "",
    expr: targetExpr(query.spec ?? {}),
    datasource: ds,
    kind: signal(ds.type),
    hide: spec.hidden === true,
  };
}

function v2Panels(spec) {
  return Object.entries(spec.elements ?? {}).map(([key, element]) => {
    const p = element.spec ?? {};
    const queries = arr(p.data?.spec?.queries).map(v2Query);
    return {
      id: pick(p, "id") ?? key,
      title: pick(p, "title") ?? "",
      type: pick(p, "vizConfig.group", "vizConfig.kind"),
      datasource: pick(queries, "0.datasource") ?? {},
      queries,
    };
  });
}

function variableQuery(s) {
  const definition = pick(s, "query.spec", "query");
  const query = isObj(definition) ? pick(definition, "query", "expr") : definition;
  const source = pick(s, "datasource", "query.datasource");
  return {
    query: typeof query === "string" && query.length <= 2000 ? query : undefined,
    labelName: text(definition?.label),
    selector: text(definition?.metric),
    plugin: pick(s, "pluginId", "query.group"),
    datasource: source ? dsRef(source) : undefined,
  };
}

function variable(v) {
  const s = v.spec ?? v;
  return {
    name: s.name,
    type: String(pick(v, "type", "kind") ?? "")
      .replace(/Variable$/i, "")
      .toLowerCase(),
    label: s.label,
    ...variableQuery(s),
    current: s.current ? { text: s.current.text, value: s.current.value } : undefined,
    value: s.value,
    multi: !!s.multi,
    includeAll: !!s.includeAll,
    allValue: text(s.allValue),
    regex: text(s.regex),
    options: arr(s.options)
      .slice(0, 200)
      .map((o) => ({ text: o.text, value: o.value })),
  };
}

function folderOf(raw) {
  return raw.metadata?.annotations?.["grafana.app/folder"] ?? null;
}

function dashboardSpec(raw) {
  const spec = raw.spec ?? raw.dashboard ?? raw;
  need(isObj(spec) && ("title" in spec || "elements" in spec || "panels" in spec), "dashboard");
  return spec;
}

function dashboard(raw, uid) {
  const spec = dashboardSpec(raw);
  const v2 = isObj(spec.elements);
  const all = v2 ? v2Panels(spec) : classicPanels(spec);
  const panels = all.filter((p) => p.queries.length);
  const vars = v2 ? arr(spec.variables) : arr(spec.templating?.list);
  const inputs = arr(spec.__inputs).filter(
    (input) => input.type === "datasource" && !vars.some((v) => v.name === input.name),
  );
  return {
    data: {
      uid: pick(raw, "metadata.name") ?? pick(spec, "uid") ?? uid,
      title: pick(spec, "title") ?? "",
      tags: arr(spec.tags),
      folderUid: folderOf(raw),
      schema: v2 ? "v2" : "classic",
      time: pick(spec, "time", "timeSettings"),
      variables: [...vars, ...inputs].map(variable),
      panels,
    },
    meta: { panelsWithoutQueries: all.length - panels.length },
  };
}

// ---- alerts ----

function alertRule(rule, group) {
  const alerts = arr(rule.alerts);
  const active = alerts
    .map((a) => a.activeAt)
    .filter(Boolean)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .concat([null])[0];
  return {
    uid: pick(rule, "uid") ?? null,
    title: pick(rule, "name", "title") ?? null,
    state: pick(rule, "state") ?? "unknown",
    health: pick(rule, "health") ?? null,
    folderUid: pick(rule, "folderUid") ?? pick(group, "folderUid") ?? null,
    group: pick(group, "name") ?? null,
    labels: strMap(rule.labels),
    annotations: strMap(rule.annotations),
    lastEvaluation: pick(rule, "lastEvaluation") ?? null,
    activeAt: active,
    instances: alerts.length,
    paused: rule.isPaused === true,
    query: text(rule.query, 8000) ?? null,
    datasources: arr(rule.queriedDatasourceUIDs),
  };
}

function alertRules(raw, limit) {
  const groups = items(pick(raw, "data") ?? raw, "groups");
  const rules = groups.flatMap((g) =>
    Array.isArray(g.rules) ? g.rules.map((r) => alertRule(r, g)) : [alertRule(g, {})],
  );
  return { data: { rules: rules.slice(0, limit) }, truncated: rules.length > limit };
}

// ---- metrics / logs ----

function point(pair) {
  const value = pair?.[1] == null || pair[1] === "" ? NaN : Number(pair[1]);
  return [Math.round(Number(pair?.[0]) * 1000), Number.isFinite(value) ? value : null];
}

function series(s) {
  const all = arr(s.values ?? (s.value ? [s.value] : []));
  const truncated = all.length > LIMITS.points;
  return { labels: strMap(s.metric), points: all.slice(0, LIMITS.points).map(point), truncated };
}

function metrics(raw) {
  const result = raw?.data?.result;
  need(Array.isArray(result), "metrics");
  const shaped = result.slice(0, LIMITS.series).map(series);
  const truncated = result.length > LIMITS.series || shaped.some((s) => s.truncated);
  return { data: { series: shaped, resultType: raw.data.resultType ?? null }, truncated };
}

function logs(raw, direction) {
  need(Array.isArray(raw?.data?.result), "logs");
  const lines = raw.data.result.flatMap((stream) =>
    arr(stream.values).map((entry) => ({
      tsNs: String(pick(entry, "timestamp", "0") ?? ""),
      tsMs: nsToMs(pick(entry, "timestamp", "0")),
      line: text(pick(entry, "line", "1") ?? "") ?? "",
      labels: { ...strMap(stream.stream), ...strMap(entry.structuredMetadata) },
    })),
  );
  const sign = direction === "forward" ? 1 : -1;
  lines.sort((a, b) => sign * (a.tsNs.length - b.tsNs.length || a.tsNs.localeCompare(b.tsNs)));
  const cut = lines.length > LIMITS.lines || lines.some((l) => l.line.length === LIMITS.text);
  return { data: { lines: lines.slice(0, LIMITS.lines) }, truncated: cut };
}

// ---- traces ----

function traceSummary(t) {
  need(typeof (t.traceID ?? t.traceId) === "string", "trace ID");
  const stats = Object.values(t.serviceStats ?? {});
  const summed = stats.length ? stats.reduce((n, s) => n + (s.spanCount ?? 0), 0) : null;
  return {
    traceId: pick(t, "traceID", "traceId") ?? null,
    rootService: pick(t, "rootServiceName") ?? null,
    rootName: pick(t, "rootTraceName") ?? null,
    startMs: nsToMs(t.startTimeUnixNano),
    durationMs: Number.isFinite(t.durationMs) ? t.durationMs : null,
    spanCount: pick(t, "spanCount") ?? summed,
  };
}

function attrValue(value) {
  if (!isObj(value)) return value;
  const inner = Object.values(value)[0];
  return isObj(inner) || Array.isArray(inner) ? JSON.stringify(inner) : inner;
}

function attrs(list) {
  const out = {};
  for (const a of arr(list)) out[a.key] = text(String(attrValue(a.value) ?? ""), LIMITS.attr);
  return out;
}

function hexId(value, bytes) {
  if (typeof value !== "string" || !value) return null;
  if (value.length === bytes * 2 && /^[0-9a-f]+$/i.test(value)) return value.toLowerCase();
  const buf = Buffer.from(value, "base64");
  return buf.length === bytes ? buf.toString("hex") : value;
}

function span(s, service) {
  const start = nsToMs(s.startTimeUnixNano);
  const end = nsToMs(s.endTimeUnixNano);
  return {
    spanId: hexId(s.spanId, 8),
    parentSpanId: hexId(s.parentSpanId, 8),
    service,
    name: s.name ?? "",
    kind:
      String(s.kind ?? "")
        .replace(/^SPAN_KIND_/, "")
        .toLowerCase() || null,
    startMs: start,
    durationMs: start != null && end != null ? end - start : null,
    status:
      String(s.status?.code ?? "")
        .replace(/^STATUS_CODE_/, "")
        .toLowerCase() || null,
    attributes: attrs(s.attributes),
  };
}

function rawSpans(trace) {
  const batches = pick(trace, "resourceSpans", "batches");
  need(Array.isArray(batches), "trace");
  return batches.flatMap((rs) => {
    const service = attrs(rs.resource?.attributes)["service.name"] ?? "unknown";
    return arr(rs.scopeSpans ?? rs.instrumentationLibrarySpans).flatMap((ss) =>
      arr(ss.spans).map((s) => span(s, service)),
    );
  });
}

function withDepth(spans) {
  const byId = new Map(spans.map((s) => [s.spanId, s]));
  const depth = (s, seen = 0) => {
    const parent = s.parentSpanId && byId.get(s.parentSpanId);
    return parent && seen < 256 ? depth(parent, seen + 1) + 1 : 0;
  };
  return spans.map((s) => ({ ...s, depth: depth(s) }));
}

function trace(raw, traceId) {
  const spans = rawSpans(pick(raw, "trace") ?? raw ?? {}).sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
  const kept = withDepth(spans.slice(0, LIMITS.spans));
  return {
    data: { traceId: traceId.toLowerCase(), spans: kept },
    truncated: spans.length > LIMITS.spans || raw?.partial === true,
  };
}

// ---- dispatch ----

const SHAPERS = {
  values: (raw) => {
    const values = items(raw?.data ?? raw, "values", "labelValues");
    need(
      values.every((v) => typeof v === "string"),
      "label values",
    );
    return { data: { values: values.slice(0, 500) }, truncated: values.length > 500 };
  },
  sources: (raw) => {
    const sources = items(raw, "datasources").map(({ uid, name, type }) => ({ uid, name, type, kind: signal(type) }));
    return { data: { sources: sources.filter((s) => s.kind !== "other") } };
  },
  contexts: (raw) => {
    const contexts = items(raw, "contexts").map((c) => ({
      name: c.name,
      current: c.current === true,
      server: cleanUrl(c.server),
    }));
    return { data: { current: contexts.find((c) => c.current)?.name ?? null, contexts } };
  },
  catalog: (raw) => ({ data: catalog(raw) }),
  dashboard: (raw, req) => dashboard(raw, req.uid),
  alerts: (raw, _req, plan) => alertRules(raw, plan.limit),
  metrics: (raw) => metrics(raw),
  logs: (raw, _req, plan) => logs(raw, plan.direction),
  traces: (raw) => ({ data: { traces: items(raw, "traces").map(traceSummary) } }),
  trace: (raw, req) => trace(raw, req.traceId),
};

function verifyServer(context, server) {
  const raw = gcx(["--no-color", ...PLANS.contexts().argv, "--output=json"]);
  const rows = SHAPERS.contexts(raw).data.contexts.filter((c) => c.name === context);
  if (rows.length !== 1 || !server || rows[0].server !== server)
    throw new BadRequest("Grafana context changed. Choose it again in Settings.");
}

function execute(req) {
  if (!isObj(req) || !Object.hasOwn(PLANS, req.op))
    throw new BadRequest(`Unknown op. Use one of ${Object.keys(PLANS).join(", ")}.`);
  const plan = PLANS[req.op](req);
  // Every Grafana-touching op needs an explicit context; only listing contexts doesn't.
  const context = plan.context === false ? undefined : str(req, "context", NAME, { max: 64 });
  if (context) verifyServer(context, req.server);
  // Flags first; "--" ends option parsing so a positional can never become a flag.
  const tail = plan.positional === undefined ? [] : ["--", plan.positional];
  const argv = [...opt("--context", context), "--no-color", ...plan.argv, "--output=json", ...tail];
  const started = Date.now();
  const shaped = SHAPERS[req.op](gcx(argv), req, plan);
  const meta = {
    argv: ["gcx", ...argv.map((a) => redact(a))],
    ms: Date.now() - started,
    truncated: shaped.truncated === true,
  };
  const response = {
    ok: true,
    op: req.op,
    context: context ?? null,
    data: shaped.data,
    meta: { ...meta, ...shaped.meta },
  };
  if (Buffer.byteLength(JSON.stringify(response)) > MAX_BYTES) {
    throw new CliError("too_large", "Result exceeds 4 MiB; narrow the query or lower the limit.");
  }
  return response;
}

function errorBody(error) {
  if (error instanceof CliError) {
    const body = { code: error.code, message: error.message };
    return error.stderr ? { ...body, stderr: error.stderr } : body;
  }
  if (error instanceof BadRequest || error instanceof SyntaxError)
    return { code: "bad_request", message: error.message };
  return { code: "internal", message: "Unexpected bridge error." };
}

function main() {
  let req;
  try {
    req = JSON.parse(readFileSync(0, "utf8") || "{}");
    return execute(req);
  } catch (error) {
    const op = typeof req?.op === "string" ? req.op.slice(0, 40) : null;
    return { ok: false, op, error: errorBody(error) };
  }
}

process.stdout.write(`${JSON.stringify(main())}\n`);
