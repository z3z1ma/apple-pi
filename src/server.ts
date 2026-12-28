import { appFetchRoute, apiTarget } from "./core/app-fetch.ts";
import { appCaller, type AppCaller } from "./apps/fetch.ts";
import { validateReferenceRules } from "./core/work-object.ts";
import { supervisorSettings } from "./supervisor-settings.ts";
import type { ReportArgs, ReportName } from "./reports.ts";
import type { inspectionReports } from "./inspection-reports.ts";
import { retireBatch } from "./batch-retirement.ts";
import { browserWriter } from "./browser-stream.ts";
import { networkBrowser, ownerApi } from "./network-browser.ts";
import { presenceRoom } from "./presence.ts";
import { checkProject, viewRoot } from "./view-root.ts";
import { browserAccess, checkMemberAccess } from "./browser-access.ts";
import { currentPerson, currentSession, withSession } from "./people.ts";
import { isCommandGeneration, taskViewBatchSize, type BrowserSession } from "./browser-contract.ts";
import { browseDirectories, directoryIdentity } from "./base-directory.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { hostListeners } from "./host-listeners.ts";
import { join } from "node:path";
import { hostPerformance } from "./host-performance.ts";
import { eventEncoder } from "./event-encoder.ts";
import { webScope } from "./device-binding.ts";
import { deviceRegistry } from "./device-registry.ts";
import { deviceApi, privateBody } from "./device-api.ts";
import { deviceAccess } from "./device-access.ts";
import { readPublicOrigin } from "./startup-config.ts";
import type { Host } from "./host.ts";
import type { DecisionHistoryFilter, HostEvent, HostState } from "./browser-contract.ts";
import { usageGroups, usagePeriods, type UsageGroup, type UsagePeriod } from "./core/usage-history.ts";
import { connected, discoverOperations, invokeOperation } from "./server-operations.ts";
import {
  choose,
  listApps,
  listTaskViews,
  pathFacts,
  readTaskFile,
  readViewSource,
  reportViewError,
  taskFiles,
  taskSummary,
  viewChoices,
  viewNamed,
  watchPaths,
} from "./apps/files.ts";
import { appLibrary, changeApp } from "./apps/library.ts";
import { editApp } from "./apps/improve.ts";
import { changeTrust } from "./apps/trust.ts";
import { deleteApp, deletedApps, restoreApp } from "./apps/trash.ts";
import { showViews } from "./apps/sources.ts";

import { serveStatic } from "./server-assets.ts";
import { attachmentDisposition } from "./attachments.ts";
import { isImageMimeType, MAX_ATTACHMENT_BYTES } from "./core/attachments.ts";
import { acceptsJson, readJson, send, refuse } from "./server-http.ts";
import { mentionEntries } from "./mention-entries.ts";
import { skills } from "./skills.ts";
import { getPrompt, listPrompts } from "./prompt-library.ts";
import { captureWorkspacePatch, changeSource, listWorkspaceChanges, workspaceHistory } from "./workspace-changes.ts";
import { mutateWorkspaceGit } from "./workspace-git-mutations.ts";
import { workspaceAttribution } from "./workspace-attribution.ts";
import {
  codebaseEntries,
  codebaseSearch,
  codebaseFile,
  taskPreview,
  saveCodebaseFile,
  MAX_CODEBASE_SAVE_BODY,
} from "./codebase-files.ts";
import { maxPreferenceBytes, readDesktopPreferences, saveDesktopPreferences } from "./desktop-preferences.ts";
import { maxCanvasBody } from "./canvas-store.ts";
import { codebaseGrep } from "./codebase-grep.ts";

const bearer = (request: IncomingMessage) => /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];

const sendJson = (response: ServerResponse, status: number, value: unknown) =>
  send(response, status, "application/json", JSON.stringify(value));

function sendError(response: ServerResponse, error: unknown, plain: boolean): void {
  if (response.destroyed) return;
  const { message, status = 400 } = error as Error & { status?: number };
  if (response.headersSent) {
    response.end();
    return;
  }
  if (plain) send(response, status, "text/plain; charset=utf-8", `${message}\n`);
  else sendJson(response, status, { error: message });
}

// An event stream is one JSON event per line, for as long as the request stays open.
const openEvents = (response: ServerResponse) =>
  response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
const writeEvent = (response: ServerResponse) => (event: unknown) => response.write(`${JSON.stringify(event)}\n`);

interface Call {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  params: string[];
  body: any;
  // The calling trajectory's name, or null for the human.
  caller: string | null;
  app?: AppCaller | undefined;
}

function validRevision(revision: unknown) {
  return revision === undefined || Number.isSafeInteger(revision);
}

function decisionInteger(name: string, value: string, minimum: number) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < minimum) refuse(400, `Invalid ${name}.`);
  return n;
}

function inferenceWindow(params: URLSearchParams) {
  if (!params.has("from")) return undefined;
  const from = decisionInteger("from", params.get("from")!, 0);
  const through = decisionInteger("through", params.get("through") ?? String(Number.MAX_SAFE_INTEGER), 0);
  const include =
    params
      .get("include")
      ?.split(",")
      .map((id) => decisionInteger("include", id, 1)) ?? [];
  if (from > through || include.length > 128) refuse(400, "Invalid inference window.");
  return { from, through, include };
}

// The unqualified endpoint is also consumed by apps, in ascending order.
function taskMail(host: Host, id: number, params: URLSearchParams) {
  if (!params.has("limit")) return host.store.taskMessages(id);
  const limit = Math.min(100, decisionInteger("limit", params.get("limit")!, 1));
  const before = decisionInteger("before", params.get("before") ?? String(Number.MAX_SAFE_INTEGER), 1);
  const query = params.get("q")?.trim() ?? "";
  if (query.length > 512) refuse(400, "Message search is limited to 512 characters.");
  const rows = host.store.taskMessages(id, { before, query, limit: limit + 1 });
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}

function reviewSearch(query: URLSearchParams) {
  return {
    query: query.get("q") ?? "",
    scope: query.get("scope") ?? "all",
    locale: query.get("locale") ?? "",
    zone: query.get("zone") ?? "",
  };
}

function decisionScope(params: URLSearchParams): DecisionHistoryFilter {
  const requesterId = params.get("requesterId");
  const task = params.get("task");
  const filter: DecisionHistoryFilter = {};
  if (requesterId) filter.requesterId = requesterId;
  if (task !== null) filter.task = task === "none" ? task : decisionInteger("task", task, 1);
  return filter;
}

function decisionEnum<T extends string>(name: string, value: string | null, options: readonly T[]): T | undefined {
  if (value === null) return undefined;
  if (!options.includes(value as T)) refuse(400, `Invalid decision ${name}.`);
  return value as T;
}

function decisionHistoryFilter(params: URLSearchParams): DecisionHistoryFilter {
  const filter = decisionScope(params);
  const type = decisionEnum("type", params.get("type"), ["elicitation", "consultation"] as const);
  const status = decisionEnum("status", params.get("status"), [
    "pending",
    "settled",
    "answered",
    "complete",
    "cancelled",
  ] as const);
  const query = params.get("query");
  if (type !== undefined) filter.type = type;
  if (status !== undefined) filter.status = status;
  if (query !== null) filter.query = query;
  if (params.has("offset")) filter.offset = decisionInteger("offset", params.get("offset")!, 0);
  if (params.has("limit")) filter.limit = decisionInteger("limit", params.get("limit")!, 1);
  return filter;
}

// The page exchanges a person-bound launch code once; trajectories hold independent bearer tokens.
export async function serve(host: Host, port: number, onStopRequested: () => void, bind?: string) {
  const desktop = process.env.APPLE_PI_DESKTOP === "1";
  const people = host.store.people;
  const access = browserAccess(people);
  const sessionDetails = (session: BrowserSession) =>
    access.desktop(session) ? { ...session, preferences: readDesktopPreferences(host.stateDir) } : session;
  let origin = "";
  // Never trust forwarded headers to establish the public authority.
  const explicit = readPublicOrigin();
  const devices = deviceRegistry(host, (address) =>
    listeners.managed?.origin === address ? listeners.managed.pin : undefined,
  );
  const managers = new WeakSet<BrowserSession>();

  const presence = presenceRoom();
  // Only a local desktop launch can mint these sessions. In particular, the
  // loopback owner token used by network workspace tunnels is never desktop.
  function desktopSession() {
    const session = currentSession();
    if (!session || !access.desktop(session) || session.person.role !== "owner")
      return refuse(403, "A desktop owner session is required.");
    return session.sessionId;
  }
  const local = host.browsers.local;
  const encoder = eventEncoder();
  const compact = eventEncoder(true);
  let metrics: ReturnType<typeof hostPerformance>;
  // Abort queued work or kill an active reader if a tab goes away during an expensive scan.
  async function report<K extends ReportName>(response: ServerResponse, name: K, ...args: ReportArgs<K>) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (response.destroyed) abort();
    response.once("close", abort);
    try {
      return await host.report(name, controller.signal, ...args);
    } finally {
      response.off("close", abort);
    }
  }
  async function jsonReport<K extends keyof typeof inspectionReports>(
    response: ServerResponse,
    name: K,
    ...args: ReportArgs<K>
  ) {
    const bytes = await report(response, name, ...args);
    if (!response.destroyed) send(response, 200, "application/json", bytes);
  }
  function readingAgent(key: string) {
    const person = currentPerson() ?? refuse(403, "A browser session is required.");
    const agent = host.store.record(key) ?? refuse(404, `No agent ${key}.`);
    if (person.role !== "owner" && host.store.isSupervisor(agent.id)) refuse(403, "Owner required.");
    return agent.id;
  }
  const routes: [string, RegExp, (call: Call) => unknown][] = [
    [
      "GET",
      /^\/api\/supervisor(?:\/reviewed\/(\d+))?$/,
      ({ caller, response, url, params: [run] }) => {
        if (caller !== null || currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        if (run) return { reviewed: host.store.reviewed(run) };
        const query = url.searchParams;
        if (query.get("view") === "review") return jsonReport(response, "supervisorDetail", query.get("id"));
        if (query.get("view") === "inbox") {
          return jsonReport(response, "supervisorInbox", query.get("before"), reviewSearch(query));
        }
        return jsonReport(response, "supervision", query.get("agent"), query.get("id"), query.get("before"));
      },
    ],
    [
      "POST",
      /^\/api\/supervisor(?:\/([a-f0-9-]{36}))?$/,
      ({ params: [agent] }) => {
        if (currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        host.review(agent);
        return { ok: true };
      },
    ],
    [
      "POST",
      /^\/api\/supervisor\/dismiss$/,
      ({ caller, body }) => {
        const person = currentPerson();
        if (caller !== null || person?.role !== "owner") return refuse(403, "Owner required.");
        const match = typeof body.id === "string" && /^review-([1-9]\d*)$/.exec(body.id);
        if (!match || !Number.isSafeInteger(Number(match[1]))) return refuse(400, "Invalid review ID.");
        if (!host.dismissReview(Number(match[1]), person.id)) return refuse(409, "This review is no longer queued.");
        return { ok: true };
      },
    ],
    [
      "POST",
      /^\/api\/supervisor\/settings$/,
      ({ caller, body }) => {
        if (caller !== null || currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        return host.configureSupervisor(
          supervisorSettings.parse(body.expected),
          supervisorSettings.parse(body.settings),
        );
      },
    ],
    [
      "POST",
      /^\/api\/reference-rules(\/preview)?$/,
      ({ caller, body, params: [preview], response }) => {
        if (caller !== null || currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        if (!Number.isSafeInteger(body?.revision) || body.revision < 0) return refuse(400, "Invalid rules revision.");
        const conflict = () => refuse(409, "Reference rules changed elsewhere. Reload the latest rules and try again.");
        const current = host.store.referenceRules();
        if (body.revision !== current.revision) return conflict();
        const next = { revision: current.revision, rules: validateReferenceRules(body.rules, current.rules) };
        if (preview) return report(response, "previewReferenceRules", current, next);
        return host.saveReferenceRules(next) ?? conflict();
      },
    ],
    ["POST", /^\/api\/presence$/, ({ body }) => presence(currentSession(), body)],
    [
      "GET",
      /^\/api\/diagnostics\/performance$/,
      ({ caller }) => {
        if (caller !== null || currentPerson()?.role !== "owner") refuse(403, "A host owner session is required.");
        return metrics.snapshot();
      },
    ],
    ["GET", /^\/api\/session$/, () => sessionDetails(currentSession()!)],
    ["GET", /^\/api\/state$/, () => encoder.visible(host.state(), currentPerson()?.role === "member")],
    [
      "POST",
      /^\/api\/desktop-preferences$/,
      ({ body }) =>
        access.desktop(currentSession()!) ? saveDesktopPreferences(host.stateDir, body) : refuse(404, "Not found."),
    ],
    ["GET", /^\/api\/decisions$/, ({ url }) => host.store.decisions.page(decisionHistoryFilter(url.searchParams))],
    [
      "GET",
      /^\/api\/decisions\/(elicitation|consultation)\/(\d+)$/,
      ({ params: [type, id] }) => {
        const n = Number(id);
        if (!Number.isSafeInteger(n) || n < 1) refuse(400, "Invalid decision ID.");
        try {
          const record =
            type === "elicitation"
              ? { ...host.store.elicitations.get(n), room: host.store.rooms.get(n) }
              : host.store.consultations.get(n);
          const updates = host.store.decisions.updates(`${type}:${n}`);
          return { type, record, ...(updates.length && { updates }) };
        } catch (error) {
          if (error instanceof Error && error.message === `No ${type} ${n}.`) refuse(404, error.message);
          throw error;
        }
      },
    ],
    [
      "GET",
      /^\/api\/directories$/,
      async ({ caller, url }) => {
        if (caller !== null) refuse(403, "Only the human can browse directories.");
        const listing = await browseDirectories(url.searchParams.get("path") ?? "~");
        if (url.searchParams.has("project")) checkProject(host, listing.path, true);
        return listing;
      },
    ],
    ["GET", /^\/api\/models$/, () => host.models],
    [
      "GET",
      /^\/api\/mcp-settings$/,
      () => {
        const root = currentSession()!.cwd;
        host.mcp.refresh(root);
        return host.mcp.settings(root);
      },
    ],
    ["POST", /^\/api\/mcp-settings$/, ({ body }) => host.mcp.change(body, currentSession()!.cwd)],
    [
      "GET",
      /^\/api\/mcp$/,
      async ({ caller, url }) => {
        const cwd = caller === null ? viewRoot(host, url) : host.acting(caller).cwd;
        if (caller !== null) await host.mcp.discover(cwd);
        return { servers: host.mcp.servers(cwd) };
      },
    ],
    [
      "POST",
      /^\/api\/mcp\/([^/]+)$/,
      ({ caller, body, params: [name], response, url }) =>
        connected(response, (signal) =>
          host.mcp.invoke(
            caller === null ? null : host.acting(caller),
            name!,
            body,
            signal,
            url.searchParams.get("revision"),
            currentSession()?.cwd,
          ),
        ),
    ],
    ["GET", /^\/api\/providers$/, () => host.login.list()],
    ["POST", /^\/api\/provider-login$/, ({ body }) => host.login.request(currentSession()!.sessionId, body)],
    [
      "GET",
      /^\/api\/workspace\/history$/,
      ({ caller, url, app }) => {
        if (caller !== null && !app) refuse(403, "Only the human or an app can inspect workspace Git history.");
        return workspaceHistory(viewRoot(host, url, true), url.searchParams.get("ref") ?? undefined);
      },
    ],
    [
      "GET",
      /^\/api\/workspace\/changes$/,
      ({ caller, url, app }) => {
        if (caller !== null && !app) refuse(403, "Only the human or an app can inspect workspace Git changes.");
        return listWorkspaceChanges(viewRoot(host, url, true), changeSource(url.searchParams.get("source")), {
          base: url.searchParams.get("base") ?? "",
          target: url.searchParams.get("target") ?? "",
        });
      },
    ],
    [
      "POST",
      /^\/api\/workspace\/git\/mutate$/,
      ({ caller, body, url }) => {
        if (caller !== null) refuse(403, "Only the human can mutate workspace Git.");
        return mutateWorkspaceGit(viewRoot(host, url, true), body);
      },
    ],
    [
      "GET",
      /^\/api\/workspace\/changes\/attribution$/,
      ({ caller, url, app }) => {
        if (caller !== null && !app) refuse(403, "Only the human or an app can inspect workspace Git attribution.");
        return workspaceAttribution(host, viewRoot(host, url, true), url.searchParams);
      },
    ],
    [
      "POST",
      /^\/api\/workspace\/changes\/patch$/,
      ({ caller, url }) => {
        if (caller !== null) refuse(403, "Only the human can capture workspace Git patches.");
        return captureWorkspacePatch(
          viewRoot(host, url, true),
          host.sharedRoot,
          changeSource(url.searchParams.get("source")),
          url.searchParams.get("file") ?? "",
          { base: url.searchParams.get("base") ?? "", target: url.searchParams.get("target") ?? "" },
        );
      },
    ],
    [
      "GET",
      /^\/api\/usage$/,
      ({ response, url }) => {
        const period = (url.searchParams.get("period") ?? "7d") as UsagePeriod;
        const group = (url.searchParams.get("group") ?? "agent") as UsageGroup;
        if (!usagePeriods.includes(period) || !usageGroups.includes(group))
          refuse(400, "Invalid usage period or grouping.");
        return report(response, "usage", period, group);
      },
    ],
    ["POST", /^\/api\/attachments$/, ({ body }) => host.store.putAttachment(body)],
    [
      "GET",
      /^\/api\/attachments\/([^/]+)\/meta$/,
      ({ params: [id] }) => host.store.attachmentMetadata(id!) ?? refuse(404, "Attachment not found."),
    ],
    [
      "GET",
      /^\/api\/attachments\/([^/]+)$/,
      ({ params: [id], response }) => {
        const attachment = host.store.attachment(id!) ?? refuse(404, "Attachment not found.");
        const inline = isImageMimeType(attachment.mimeType);
        response.writeHead(200, {
          "content-type": inline ? attachment.mimeType : "application/octet-stream",
          "content-disposition": attachmentDisposition(attachment.name, inline),
          "content-length": attachment.size,
          "x-content-type-options": "nosniff",
          "content-security-policy": "sandbox; default-src 'none'",
          "cache-control": "private, no-store",
        });
        response.end(attachment.bytes);
      },
    ],
    [
      "GET",
      /^\/api\/skills$/,
      async ({ caller, url }) => {
        const root = caller === null ? viewRoot(host, url) : host.acting(caller).cwd;
        const list = await skills(root, caller === null ? "human" : "agent");
        const word = url.searchParams.get("q")?.trim().toLowerCase();
        return { skills: word ? list.filter((s) => `${s.name} ${s.description}`.toLowerCase().includes(word)) : list };
      },
    ],
    ["GET", /^\/api\/canvases$/, ({ url }) => host.store.canvases.list(url.searchParams.get("archived") === "true")],
    [
      "GET",
      /^\/api\/canvases\/([a-zA-Z0-9_-]{1,80})$/,
      ({ params: [id], url }) => {
        const revision = url.searchParams.get("revision");
        if (revision !== null && (!/^[1-9]\d*$/.test(revision) || !Number.isSafeInteger(Number(revision))))
          refuse(400, "Invalid canvas revision.");
        return (
          host.store.canvases.get(id!, revision === null ? undefined : Number(revision)) ??
          refuse(404, "Canvas or revision not found.")
        );
      },
    ],
    [
      "POST",
      /^\/api\/canvases$/,
      ({ body }) => {
        const person = currentPerson() ?? refuse(403, "A browser session is required.");
        return host.store.canvases.save(body, { actor: `person:${person.id}`, author: person.name });
      },
    ],
    [
      "GET",
      /^\/api\/prompts$/,
      ({ caller, url }) => {
        if (caller !== null) refuse(403, "Only the human can read the spellbook.");
        return listPrompts(viewRoot(host, url), host.stateDir);
      },
    ],
    [
      "GET",
      /^\/api\/prompts\/([^/]+)$/,
      ({ caller, url, params: [id] }) => {
        if (caller !== null) refuse(403, "Only the human can read the spellbook.");
        return getPrompt(viewRoot(host, url), id!, host.stateDir) ?? refuse(404, "Spell not found.");
      },
    ],
    [
      "GET",
      /^\/api\/events$/,
      ({ request, response, url }) => {
        const rosterOnly = url.searchParams.get("roster") === "1";
        const streamEncoder = request.headers["apple-pi-roster"] === "1" ? compact : encoder;
        openEvents(response);
        // A page that reads slower than the host changes holds no queue here: while its socket is full, only the latest
        // state and each agent's latest partial wait, and an entry is dropped, since the state's last_seq tells the page
        // to read it.
        const member = currentPerson()?.role === "member";
        let sent = encoder.visible(host.state(), member);
        const pressure = metrics.connect(response);
        let stalled = false;
        let latest: HostState | null = null;
        const partials = new Map<string, HostEvent>();
        const writeLine = (encoded: string) => {
          pressure.write();
          if (!response.write(encoded) && !stalled) {
            pressure.stall();
            stalled = true;
            response.once("drain", drain);
          }
        };
        const write = (event: HostEvent) => writeLine(encoder.line(event));
        const send = (state: HostState) => {
          state = encoder.visible(state, member);
          writeLine(streamEncoder.delta(sent, state));
          sent = state;
        };
        function drain() {
          pressure.resume();
          stalled = false;
          const waiting = [...partials.values()];
          partials.clear();
          if (latest) send(latest);
          latest = null;
          waiting.forEach(write);
        }
        write({ type: "state", state: sent });
        if (!rosterOnly) host.partials().forEach(write);
        request.on(
          "close",
          host.subscribe((event) => {
            if (rosterOnly && event.type !== "state") return;
            if (!stalled) return event.type === "state" ? send(event.state) : write(event);
            pressure.defer();
            if (event.type === "state") latest = event.state;
            else
              partials.set(
                event.trajectory,
                event.type === "partial" ? event : { type: "partial", trajectory: event.trajectory, event: null },
              );
          }),
        );
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)$/,
      ({ params: [key] }) => host.store.record(key!) ?? refuse(404, `No agent ${key}.`),
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/(turn|profile)$/,
      ({ response, params: [key, report] }) => {
        return jsonReport(response, report === "profile" ? "profile" : "turn", readingAgent(key!));
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/entry-mentions$/,
      ({ params: [key], url, response }) =>
        mentionEntries(
          host.store,
          host.store.record(key!)?.id ?? host.store.requireTrajectory(key!).id,
          url.searchParams.get("q") ?? "",
          () => response.destroyed,
        ),
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/entries$/,
      ({ response, params: [key], url }) => {
        // A window of the record: the entries after a seq, or `count` of them before a seq, around an entry, or at the end.
        const count = url.searchParams.get("count");
        const id = host.store.record(key!)?.id ?? host.store.requireTrajectory(key!).id;
        if (count === null) return jsonReport(response, "entries", id);
        const window: { after?: number; before?: number; at?: number; around?: string } = {};
        for (const name of ["after", "before", "at"] as const) {
          if (url.searchParams.has(name)) window[name] = Number(url.searchParams.get(name));
        }
        const around = url.searchParams.get("around");
        if (around !== null) window.around = around;
        return jsonReport(response, "window", id, window, Number(count));
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/replies$/,
      ({ response, params: [key], url }) => {
        const before = url.searchParams.get("before");
        const id = readingAgent(key!);
        return jsonReport(response, "replies", id, before === null ? undefined : decisionInteger("before", before, 0));
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/decision-anchors$/,
      ({ response, params: [key], url }) => {
        const seq = (name: string) => {
          const value = url.searchParams.get(name) ?? "";
          return value === "-1" ? -1 : decisionInteger(name, value, 0);
        };
        const from = seq("from"),
          through = seq("through");
        if (from > through) refuse(400, "Invalid decision anchor range.");
        const id = host.store.record(key!)?.id ?? host.store.requireTrajectory(key!).id;
        return jsonReport(response, "decisionAnchors", id, from, through);
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/edits$/,
      ({ response, params: [key] }) =>
        jsonReport(response, "stackEdits", host.store.record(key!)?.id ?? host.store.requireTrajectory(key!).id),
    ],
    [
      "GET",
      /^\/api\/score$/,
      ({ response, url }) => {
        const number = (name: string) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined);
        const span: { from?: number; to?: number } = {};
        for (const name of ["from", "to"] as const) {
          const value = number(name);
          if (value !== undefined) span[name] = value;
        }
        return jsonReport(response, "score", span, number("buckets") ?? 1, number("pitch") ?? 1);
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/inferences$/,
      ({ response, url, params: [name] }) =>
        jsonReport(
          response,
          "inferences",
          host.store.record(name!)?.id ?? null,
          decisionInteger("after", url.searchParams.get("after") ?? "0", 0),
          inferenceWindow(url.searchParams),
        ),
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/commands$/,
      ({ response, url, params: [name] }) => {
        const id = host.store.record(name!)?.id ?? null;
        const after = url.searchParams.get("after");
        if (after === null) return jsonReport(response, "commands", id);
        const pending =
          url.searchParams
            .get("pending")
            ?.split(",")
            .map((n) => decisionInteger("pending", n, 1)) ?? [];
        return jsonReport(response, "commandTail", id, decisionInteger("after", after, 0), pending);
      },
    ],
    [
      "GET",
      /^\/api\/trajectories\/([^/]+)\/script-calls$/,
      ({ response, url, params: [name] }) =>
        jsonReport(
          response,
          "scriptCalls",
          host.store.record(name!)?.id ?? null,
          decisionInteger("after", url.searchParams.get("after") ?? "0", 0),
        ),
    ],
    [
      "GET",
      /^\/api\/returns(?:\/summary)?$/,
      ({ response, url }) => {
        const at = Number(url.searchParams.get("at"));
        const id = Number(url.searchParams.get("id"));
        if (!Number.isSafeInteger(at) || at < 0 || at > 8640000000000000 || !Number.isSafeInteger(id) || id < 0)
          return refuse(400, "Invalid reading mark.");
        const person = currentPerson()?.id ?? refuse(403, "A browser session is required.");
        if (url.pathname.endsWith("/summary")) return jsonReport(response, "catchUpSummary", at, id, person);
        return jsonReport(
          response,
          "workReturns",
          Number(url.searchParams.get("before")) || undefined,
          at,
          id,
          url.searchParams.get("unread") === "1",
          person,
        );
      },
    ],
    [
      "POST",
      /^\/api\/returns\/read$/,
      ({ body }) => {
        if (
          typeof body?.trajectory === "string" &&
          Array.isArray(body.entries) &&
          body.entries.every((id: unknown) => typeof id === "string")
        )
          return host.store.readChatReplies(body.trajectory, body.entries, currentPerson()!.id);
        if (!Number.isSafeInteger(body?.runId) || body.runId < 1 || typeof body.all !== "boolean")
          return refuse(400, "Invalid reading receipt.");
        if (!host.store.readReturns(body.runId, body.all, currentPerson()!.id))
          return refuse(404, "No matching result.");
        return { ok: true };
      },
    ],
    [
      "GET",
      /^\/api\/returns\/(\d+)$/,
      ({ params: [id] }) =>
        host.store.workReturn(Number(id), currentPerson()?.id) ?? refuse(404, `No result for run ${id}.`),
    ],
    ["GET", /^\/api\/timeline$/, ({ response }) => jsonReport(response, "timeline")],
    [
      "GET",
      /^\/api\/timeline\/exchange$/,
      ({ response, url }) => jsonReport(response, "exchange", url.searchParams.get("thread") ?? ""),
    ],
    [
      "GET",
      /^\/api\/timeline\/compare\/(\d+)\/(\d+)$/,
      ({ response, params: [before, after] }) => jsonReport(response, "compare", Number(before), Number(after)),
    ],
    [
      "GET",
      /^\/api\/inferences\/(\d+)\/stack$/,
      ({ params: [id], response }) => {
        const { stack, sha256, recorded, wire } = host.dispatched(Number(id)) ?? refuse(404, `No inference ${id}.`);
        response.setHeader("x-request-sha256", recorded);
        if (wire) response.setHeader("x-wire-sha256", wire);
        return sha256 === recorded
          ? stack
          : refuse(
              409,
              `The request rebuilt for inference ${id} is not what was dispatched: its sha256 is ${sha256}, the one recorded at dispatch ${recorded}.`,
            );
      },
    ],
    [
      "GET",
      /^\/api\/entries\/([^/]+)$/,
      ({ params: [id] }) => host.store.entryOwner(id!, true) ?? refuse(404, `No entry ${id}.`),
    ],
    [
      "GET",
      /^\/api\/codebase\/entries$/,
      ({ url }) => {
        const params = url.searchParams;
        return codebaseEntries(
          viewRoot(host, url),
          host.stateDir,
          params.get("path") ?? "",
          decisionInteger("count", params.get("count") ?? "500", 1),
          decisionInteger("offset", params.get("offset") ?? "0", 0),
        );
      },
    ],
    [
      "GET",
      /^\/api\/codebase\/search$/,
      ({ url, response }) =>
        codebaseSearch(viewRoot(host, url), host.stateDir, url.searchParams.get("q") ?? "", () => response.destroyed),
    ],
    [
      "GET",
      /^\/api\/codebase\/grep$/,
      async ({ url, response }) => {
        const disconnected = new AbortController();
        const abort = () => disconnected.abort();
        if (response.destroyed) abort();
        response.once("close", abort);
        try {
          return await codebaseGrep(
            viewRoot(host, url),
            host.stateDir,
            url.searchParams.get("q") ?? "",
            url.searchParams.get("regex") === "1",
            disconnected.signal,
          );
        } finally {
          response.off("close", abort);
        }
      },
    ],
    [
      "GET",
      /^\/api\/codebase\/file$/,
      ({ url }) => {
        const root = viewRoot(host, url);
        const identity = directoryIdentity(root);
        return { ...codebaseFile(root, host.stateDir, url.searchParams.get("path") ?? ""), identity };
      },
    ],
    [
      "POST",
      /^\/api\/codebase\/file$/,
      ({ body, response, url }) => {
        const root = viewRoot(host, url, true);
        if (body?.identity !== directoryIdentity(root))
          refuse(409, "Project directory changed. Your draft was not saved.");
        const result = saveCodebaseFile(root, host.stateDir, body);
        sendJson(response, result.ok ? 200 : 409, result);
      },
    ],
    [
      "GET",
      /^\/api\/path$/,
      ({ url, caller, app }) =>
        pathFacts(
          host,
          url.searchParams.get("path") ?? "",
          (caller === null || app) && url.searchParams.has("root") ? viewRoot(host, url) : app?.project,
        ),
    ],
    [
      "GET",
      /^\/api\/mentions$/,
      ({ response, url }) => jsonReport(response, "mentions", url.searchParams.get("text") ?? ""),
    ],
    [
      "GET",
      /^\/api\/(?:tasks\/(\d+)\/work|related-work)$/,
      ({ caller, params: [task], url }) => {
        if (caller !== null || currentPerson()?.role !== "owner")
          return refuse(403, "A host owner session is required.");
        return host.store.workObjects(task ? Number(task) : (url.searchParams.get("id") ?? ""));
      },
    ],
    ["GET", /^\/api\/tasks\/(\d+)$/, ({ params: [id] }) => taskSummary(host, Number(id))],
    [
      "GET",
      /^\/api\/observations$/,
      ({ url }) => host.store.observations(Number(url.searchParams.get("before")) || undefined),
    ],
    [
      "GET",
      /^\/api\/observations\/(\d+)$/,
      ({ params: [id] }) => host.store.observations(undefined, Number(id))[0] ?? refuse(404, `No observation ${id}.`),
    ],
    [
      "GET",
      /^\/api\/messages\/(\d+)\/work$/,
      ({ params: [id] }) => host.store.messageWork(Number(id)) ?? refuse(404, "No such local human message."),
    ],
    [
      "GET",
      /^\/api\/messages\/(\d+)$/,
      ({ params: [id] }) => host.store.message(Number(id)) ?? refuse(404, `No message ${id}.`),
    ],
    ["GET", /^\/api\/tasks\/(\d+)\/messages$/, ({ params: [id], url }) => taskMail(host, Number(id), url.searchParams)],
    [
      "GET",
      /^\/api\/tasks\/(\d+)\/file$/,
      ({ caller, params: [id], url }) => {
        if (caller !== null || currentPerson()?.role !== "owner")
          return refuse(403, "A host owner session is required.");
        return taskPreview(host.store.task(Number(id)), host.stateDir, url.searchParams.get("path") ?? "");
      },
    ],
    [
      "GET",
      /^\/api\/tasks\/(\d+)\/files$/,
      ({ params: [id], url }) =>
        taskFiles(
          host,
          Number(id),
          url.searchParams.get("path") ?? "",
          Number(url.searchParams.get("count")) || Infinity,
        ),
    ],
    [
      "GET",
      /^\/api\/tasks\/(\d+)\/links$/,
      ({ params: [id], url }) => host.store.taskLinks(Number(id), Number(url.searchParams.get("count")) || -1),
    ],
    [
      "GET",
      /^\/api\/tasks\/apps$/,
      ({ url }) => {
        const ids = (url.searchParams.get("ids") ?? "").split(",");
        if (ids.length > taskViewBatchSize) refuse(400, "Too many tasks.");
        return listTaskViews(host, [...new Set(ids.map((id) => decisionInteger("task", id, 1)))]);
      },
    ],
    ["GET", /^\/api\/tasks\/(\d+)\/apps$/, ({ params: [id] }) => listApps(host, Number(id))],
    [
      "POST",
      /^\/api\/retire-batch$/,
      ({ caller, body }) => {
        if (caller !== null || currentPerson()?.role !== "owner") refuse(403, "Only an owner can retire agents.");
        return retireBatch(host, body);
      },
    ],

    [
      "POST",
      /^\/api\/apps\/change$/,
      ({ caller, body }) => {
        const person = currentPerson();
        if (caller !== null || person?.role !== "owner") return refuse(403, "Owner required.");
        return editApp(host, person.id, body);
      },
    ],
    [
      "GET",
      /^\/api\/apps\/trust$/,
      ({ caller }) => {
        const person = currentPerson();
        if (caller !== null || person?.role !== "owner") return refuse(403, "Owner required.");
        return host.store.appTrust.list(person.id);
      },
    ],
    [
      "POST",
      /^\/api\/apps\/trust$/,
      ({ caller, body }) => {
        const person = currentPerson();
        if (caller !== null || person?.role !== "owner") return refuse(403, "Owner required.");
        return changeTrust(host, person.id, body);
      },
    ],
    [
      "GET",
      /^\/api\/apps\/library$/,
      ({ caller }) => {
        if (caller !== null || currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        return appLibrary(host);
      },
    ],
    [
      "POST",
      /^\/api\/apps\/library$/,
      ({ caller, body, response }) => {
        if (caller !== null || currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        return connected(response, (signal) => changeApp(host, body, signal));
      },
    ],
    [
      "GET",
      /^\/api\/apps\/deleted$/,
      ({ caller }) => {
        if (caller !== null || currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        return deletedApps(host);
      },
    ],
    [
      "POST",
      /^\/api\/apps\/(delete|restore)$/,
      ({ caller, params: [action], body }) => {
        if (caller !== null || currentPerson()?.role !== "owner") return refuse(403, "Owner required.");
        return action === "delete" ? deleteApp(host, body) : restoreApp(host, body);
      },
    ],
    // A view reference as read where it was written; an agent's own reference is read from its own directory.
    [
      "GET",
      /^\/api\/view$/,
      ({ url, caller, app }) =>
        viewNamed(
          host,
          url.searchParams.get("ref") ?? "",
          url.searchParams.get("from") ??
            app?.path ??
            (caller ? join(host.agentsRoot, host.store.requireTrajectory(caller).id) : null),
        ),
    ],
    ["GET", /^\/api\/choices$/, ({ url }) => viewChoices(host, url.searchParams.get("view") ?? "")],
    [
      "GET",
      /^\/api\/file$/,
      async ({ url, response, app }) => {
        const file = await readTaskFile(host, url.searchParams.get("path") ?? "", app?.project);
        response.writeHead(200, {
          "content-type": file.type,
          "x-revision": file.revision,
          "x-content-type-options": "nosniff",
          "content-security-policy": "sandbox",
        });
        response.end(file.bytes);
      },
    ],
    [
      "GET",
      /^\/api\/terminals\/([^/]+)\/stream$/,
      ({ request, response, url, params: [id], caller }) => {
        // Terminal bytes travel only on a view's own stream, never on the shared event stream.
        const view = caller === null ? url.searchParams.get("view") : null;
        request.on("close", host.terminals.attach(id!, view, writeEvent(response)));
        openEvents(response);
      },
    ],
    [
      "GET",
      /^\/api\/local-browser\/desktop$/,
      ({ response }) => {
        const close = local.register(desktopSession(), { send: writeEvent(response), end: () => response.end() });
        response.once("close", close);
        openEvents(response);
        response.flushHeaders();
      },
    ],
    [
      "POST",
      /^\/api\/local-browser\/([^/]+)\/update$/,
      ({ params: [id], body }) => local.update(desktopSession(), id!, body),
    ],
    [
      "POST",
      /^\/api\/local-browser\/grant$/,
      ({ body }) =>
        local.grant(desktopSession(), body, (agent) => {
          const target = host.store.trajectoryById(agent);
          return target?.retired_at === null && !target.held;
        }),
    ],
    [
      "GET",
      /^\/api\/local-browser\/([^/]+)\/commands$/,
      ({ params: [id], response }) => {
        const close = local.connect(desktopSession(), id!, { send: writeEvent(response), end: () => response.end() });
        response.once("close", close);
        openEvents(response);
        response.flushHeaders();
      },
    ],
    [
      "POST",
      /^\/api\/local-browser\/([^/]+)\/reply$/,
      ({ params: [id], body }) => local.reply(desktopSession(), id!, body),
    ],
    ["POST", /^\/api\/local-browser\/([^/]+)\/revoke$/, ({ params: [id] }) => local.revoke(desktopSession(), id!)],
    [
      "POST",
      /^\/api\/browser-agent$/,
      ({ request, body, app }) => {
        // A token can be retired while the request body is streaming.
        const caller = app?.caller ?? host.trajectoryOf(bearer(request)!);
        return caller ? host.browsers.agent(caller, body) : refuse(403, "An agent identity is required.");
      },
    ],
    ["POST", /^\/api\/browsers$/, () => host.browsers.open()],
    [
      "POST",
      /^\/api\/browsers\/([^/]+)\/([a-z]+)$/,
      ({ params: [id, action], body }) => host.browsers.action(id!, currentSession()!, action!, body),
    ],
    [
      "GET",
      /^\/api\/browsers\/([^/]+)\/stream$/,
      ({ params: [id], request, response, url }) => {
        const session = currentSession();
        if (!session) return refuse(403, "A browser session is required.");
        response.setHeader("x-accel-buffering", "no");
        response.once(
          "close",
          host.browsers.attach(
            id!,
            session,
            url.searchParams.get("view"),
            browserWriter(response, request.headers.accept),
          ),
        );
      },
    ],
    ["GET", /^\/api\/tools$/, (call) => discoverOperations(host, call, "tools")],
    ["POST", /^\/api\/tools\/([^/]+)$/, (call) => invokeOperation(host, call, "tools")],
    ["GET", /^\/api\/controls$/, (call) => discoverOperations(host, call, "controls")],
    ["POST", /^\/api\/controls\/([^/]+)$/, (call) => invokeOperation(host, call, "controls")],
    ["POST", /^\/api\/stop$/, async () => (await host.stopAll(), {})],
    [
      "POST",
      /^\/api\/retry$/,
      async ({ body }) => {
        if (typeof body.trajectory !== "string" || typeof body.runId !== "string")
          refuse(400, "Retry requires a trajectory ID and a failed run ID.");
        await host.retryTrajectory(body.trajectory, body.runId);
        return {};
      },
    ],
    [
      "POST",
      /^\/api\/rewind$/,
      async ({ body }) => {
        if (typeof body.trajectory !== "string" || typeof body.entry !== "string")
          refuse(400, "Rewind requires a trajectory ID and an entry ID.");
        await host.rewindTrajectory(body.trajectory, body.entry);
        return {};
      },
    ],
    [
      "POST",
      /^\/api\/needs\/dismiss$/,
      ({ body }) => {
        const match = typeof body.key === "string" && /^(elicitation|consultation):([1-9]\d*)$/.exec(body.key);
        if (!match || !Number.isSafeInteger(Number(match[2]))) return refuse(400, "Expected a pending question.");
        const kind = match[1] as "elicitation" | "consultation";
        if (!validRevision(body.revision)) refuse(400, "Expected a decision revision.");
        host.dismissNeed(kind, Number(match[2]), body.revision);
        return { text: `Dismissed ${kind} ${match[2]}.` };
      },
    ],
    ["POST", /^\/api\/services$/, ({ body }) => host.answerServices(body.start === true)],
    [
      "POST",
      /^\/api\/trajectories\/([^/]+)\/model$/,
      async ({ params: [name], body: { model, effort } }) => (
        await host.setModel(name!, { model: model || undefined, effort: effort || undefined }),
        {}
      ),
    ],
    ["POST", /^\/api\/bash\/budget$/, ({ body }) => (host.setBashBudget(Number(body.total)), host.state().bash)],
    // Older hosts ignored the body of /cancel. A distinct path fails closed in both upgrade directions.
    ["POST", /^\/api\/commands\/(\d+)\/cancel$/, () => refuse(409, "Reload the page to stop a specific command run.")],
    [
      "POST",
      /^\/api\/commands\/(\d+)\/cancel-generation$/,
      ({ params: [id], body }) => {
        const command = decisionInteger("command ID", id!, 1);
        if (!isCommandGeneration(body?.generation) || Object.keys(body).length !== 1)
          return refuse(400, "Expected a command generation.");
        if (!host.cancelCommand(command, body.generation))
          return refuse(409, "That command run ended or is already stopping. No new stop was requested.");
        return { requested: true };
      },
    ],
    ["POST", /^\/api\/choices$/, ({ body }) => choose(host, body)],
    [
      "POST",
      /^\/api\/views\/errors$/,
      ({ body, app }) => reportViewError(host, app ? { ...app, message: String(body.message) } : body),
    ],
    [
      "POST",
      /^\/api\/views\/read$/,
      ({ body, response }) => {
        // A page that goes away no longer waits for a command it asked for.
        const gone = new AbortController();
        response.on("close", () => gone.abort());
        return readViewSource(host, body, gone.signal);
      },
    ],
    [
      "POST",
      /^\/api\/views\/data$/,
      async ({ body, response }) => {
        // Each source of the views a page shows, as it gives a new value, for as long as the page asks; a source shared
        // with the stream this one replaces is not read again.
        let gone = false;
        response.on("close", () => (gone = true));
        const sent: unknown[] = [];
        let write: (event: unknown) => void = (event) => void sent.push(event);
        const close = await showViews(
          host,
          Array.isArray(body.views) ? body.views.map(String) : [],
          (view, name, outcome) => write({ view, name, ...outcome }),
        );
        if (gone) return close();
        response.on("close", close);
        openEvents(response);
        response.flushHeaders();
        write = writeEvent(response);
        sent.forEach(write);
      },
    ],
    [
      "GET",
      /^\/api\/watch$/,
      async ({ response, url, caller, app }) => {
        const project = (caller === null || app) && url.searchParams.has("root") ? viewRoot(host, url) : app?.project;
        // One event, naming the path as asked, per change in a directory a page's view reads, for as long as the page asks.
        const paths = [
          ...url.searchParams.getAll("flat").map((path) => ({ path, deep: false })),
          ...url.searchParams.getAll("deep").map((path) => ({ path, deep: true })),
        ];
        const close = await watchPaths(
          host,
          paths,
          (path) => {
            if (response.headersSent && !response.destroyed) writeEvent(response)({ path });
          },
          project,
        );
        if (response.destroyed) return close();
        response.on("close", close);
        openEvents(response);
        response.flushHeaders();
      },
    ],
    ["GET", /^\/api\/terminals\/([^/]+)$/, ({ params: [id] }) => host.terminals.record(id!)],
    [
      "POST",
      /^\/api\/terminals$/,
      async ({ body, url }) => ({ id: await host.terminals.openForHuman(body.view, viewRoot(host, url, true)) }),
    ],
    [
      "POST",
      /^\/api\/terminals\/([^/]+)\/([a-z]+)$/,
      async ({ params: [id, action], body: { view, ...rest } }) => (
        await host.terminals.humanAction(id!, view, action!, rest),
        {}
      ),
    ],
    ["POST", /^\/api\/host\/stop$/, () => (setImmediate(onStopRequested), {})],
  ];

  function identify(request: IncomingMessage, response: ServerResponse, source: string) {
    const token = bearer(request);
    if (token) {
      const session = access.lookup(token, source) ?? devices.lookup(token, source, response);
      if (session) return { caller: null, session };
      if (source.startsWith("mobile:")) return refuse(401, "Device session required.");
      const caller = host.trajectoryOf(token);
      if (caller !== undefined) return { caller, session };
    }
    return refuse(401, "No valid identity: open a view from the host's terminal, or present a trajectory token.");
  }

  function remoteAuthority(name: string | undefined, remote: string) {
    const url = new URL(remote);
    return name === url.host || (!url.port && name === `${url.host}:443`) ? remote : undefined;
  }

  async function requestOrigin(name: string | undefined, direct: boolean) {
    // Only the loopback listener can ever issue a local session, regardless of Host.
    if (!direct && `http://${name}` === origin) return origin;
    const remote = await publicOrigin.refresh();
    if (!direct && listeners.managed) return;
    if (!remote) return;
    // A discovered proxy is not an authority on the independent TLS listener.
    if (direct && remote !== (explicit ?? listeners.fallback)) return;
    return remoteAuthority(name, remote);
  }

  function phoneScope(address: string, name: string, from: string | undefined) {
    const port = Number(name.slice(10));
    const scope = webScope(address, port);
    if (name !== `127.0.0.1:${port}` || (from !== undefined && from !== `http://${name}`))
      return refuse(403, "Invalid mobile workspace origin.");
    if (!devices.activeWeb(scope)) return refuse(401, "Device session required.");
    return scope;
  }

  async function checkOrigin(request: IncomingMessage, direct: boolean) {
    const { host: name, origin: from } = request.headers;
    if (direct && listeners.managed && name?.startsWith("127.0.0.1:")) {
      return phoneScope(listeners.managed.origin, name, from);
    }
    const source = await requestOrigin(name, direct);
    if (!source) return refuse(403, "Unrecognized host.");
    if (request.headers.origin !== undefined && request.headers.origin !== source)
      refuse(403, `Requests from ${request.headers.origin} are refused.`);
    return source;
  }

  async function exchangeLaunchCode(request: IncomingMessage, response: ServerResponse, source: string) {
    response.setHeader("cache-control", "no-store");
    const code = (await privateBody(request))?.code;
    const { token, session } = devices.exchange(code, source) ?? access.exchange(code, source);
    if (source === origin) managers.add(session);
    sendJson(response, 200, { token, ...sessionDetails(session) });
  }

  async function deviceRequest(request: IncomingMessage, response: ServerResponse, url: URL, source: string) {
    response.setHeader("cache-control", "no-store");
    const lookup = () => {
      const { session } = identify(request, response, source);
      return session && managers.has(session) ? session : undefined;
    };
    const value = await deviceApi(devices, request, response, url, source, lookup, publicOrigin);
    if (value !== undefined) sendJson(response, 200, value);
  }

  function checkRouteAccess(session: BrowserSession | undefined, method: string, url: URL, app: boolean) {
    if (session) {
      if (session.person.role !== "owner") checkMemberAccess(method, url);
      return;
    }
    const path = url.pathname;
    if (app && path === "/api/views/errors") return;
    if (["/api/session", "/api/presence", "/api/providers", "/api/mcp-settings"].includes(path))
      refuse(403, "A browser session is required.");
    if (method !== "GET" && !/^\/api\/(?:(?:tools|controls|mcp)\/|browser-agent$)/.test(path))
      refuse(403, "Only the human can do this.");
    if (!app && path.startsWith("/api/codebase/")) refuse(403, "Only the human or an app can read Codebase.");
  }

  function routeBody(request: IncomingMessage, path: string) {
    if (request.method !== "POST") return undefined;
    // JSON parser diagnostics may quote submitted credentials.
    if (path === "/api/mcp-settings" || path.startsWith("/api/mcp/"))
      return readJson(request, 4 * 1024 * 1024).catch((error: unknown) => {
        if (error instanceof SyntaxError) return refuse(400, "Invalid MCP JSON.");
        throw error;
      });
    if (path === "/api/provider-login")
      return readJson(request, 32 * 1024).catch(() => refuse(400, "Invalid login request."));
    return readJson(request, bodyLimit(path));
  }

  function bodyLimit(path: string) {
    if (path.startsWith("/api/local-browser/"))
      return path.endsWith("/reply") ? 12 * 1024 * 1024 : path.endsWith("/update") ? 128 * 1024 : 4096;
    if (path.startsWith("/api/browser")) return 512 * 1024;
    return bodyLimits.get(path);
  }
  const bodyLimits = new Map([
    ["/api/presence", 2048],
    ["/api/views/errors", 65536],
    ["/api/reference-rules", 512 * 1024],
    ["/api/reference-rules/preview", 512 * 1024],
    ["/api/returns/read", 2048],
    ["/api/desktop-preferences", maxPreferenceBytes],
    ["/api/apps/trust", 32768],
    ["/api/apps/change", 65536],
    ["/api/apps/library", 1024],
    ["/api/apps/delete", 32768],
    ["/api/apps/restore", 1024],
    ["/api/attachments", Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 4096],
    ["/api/workspace/git/mutate", 128 * 1024],
    ["/api/codebase/file", MAX_CODEBASE_SAVE_BODY],
    ["/api/canvases", maxCanvasBody],
    ["/api/controls/canvas", 4096],
  ]);

  function matchRoute(request: IncomingMessage, url: URL) {
    for (const [method, pattern, handle] of routes) {
      const match = request.method === method && pattern.exec(url.pathname);
      if (match)
        return {
          method,
          handle,
          params: match.slice(1).map((part) => (part === undefined ? part : decodeURIComponent(part))),
        };
    }
    return refuse(404, "Not found.");
  }

  // An app borrows the browser's connection, never its identity. Switch to the
  // app principal before running the ordinary access checks and route handler.
  function principal(request: IncomingMessage, response: ServerResponse, source: string, url: URL) {
    const user = identify(request, response, source);
    const wrapped = appFetchRoute.exec(url.pathname);
    if (!wrapped) return { ...user, encoded: undefined, project: undefined };
    if (user.session?.person.role !== "owner") return refuse(403, "An owner session is required to run an app.");
    url.pathname = wrapped[2]!;
    return { session: undefined, caller: null, encoded: wrapped[1]!, project: user.session.cwd };
  }

  async function dispatchRoute(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    plain: boolean,
    source: string,
  ) {
    const { caller, session, encoded, project } = principal(request, response, source, url);
    response.setHeader("cache-control", "private, no-store");
    if (/^\/api\/network(?:\/|$)/.test(url.pathname)) {
      if (session?.person.id !== "solo") return refuse(403, "A local owner browser session is required.");
      return networkBrowser(host.network, url, request, response);
    }
    const { method, params, handle } = matchRoute(request, url);
    checkRouteAccess(session, method, url, !!encoded);
    const body = await routeBody(request, url.pathname);
    const app = encoded ? await appCaller(host, encoded, url, project) : undefined;
    if (response.destroyed) return; // The device may have been revoked during upload.
    const value = await withSession(session, () =>
      handle({ request, response, url, params, body, app, caller: app?.caller ?? caller }),
    );
    if (response.destroyed || response.headersSent) return;
    return plain
      ? send(response, 200, "text/plain; charset=utf-8", `${(value as { text: string }).text}\n`)
      : sendJson(response, 200, value);
  }

  const listeners = await hostListeners(
    port,
    async (request, response, direct) => {
      if (!origin) return sendJson(response, 503, { error: "Host starting." });
      const url = URL.parse(request.url ?? "/", origin);
      if (!url) return sendJson(response, 400, { error: "Invalid request URL." });
      const path = url.pathname;
      const target = apiTarget(path);
      metrics.request(response, target);
      // Both discovery and invocation default to plain text for shell callers.
      const plain = /^\/api\/(?:tools|controls)(\/|$)/.test(target) && !acceptsJson(request);
      try {
        const source = await checkOrigin(request, direct);
        if (/^\/api\/devices(?:\/|$)/.test(path)) return await deviceRequest(request, response, url, source);
        if (await serveStatic(request, response, path)) return;
        if (request.method === "POST" && path === "/api/session")
          return await exchangeLaunchCode(request, response, source);
        await dispatchRoute(request, response, url, plain, source);
      } catch (error) {
        sendError(response, error, plain);
      }
    },
    host.stateDir,
    bind,
  );

  origin = `http://127.0.0.1:${listeners.port}`;
  const publicOrigin = deviceAccess(listeners, explicit, devices);
  metrics = hostPerformance(host);
  async function close() {
    await listeners.close();
    metrics.close();
  }
  try {
    if (host.network) {
      const { token } = access.exchange(access.issue(host.cwd, "solo", false, origin), origin);
      host.network.start(ownerApi(origin, token));
    }
    host.serving(origin);
  } catch (error) {
    await close();
    throw error;
  }
  return {
    url: `${origin}/`,
    people,
    pair: async (ownerId: string, notify: (match: string) => void) =>
      devices.terminal(ownerId, await publicOrigin.refresh(), notify),
    // The code is in the fragment, which browsers never send to a server; the page exchanges it once for a token.
    launch: (cwd = host.cwd, personId = "solo", desktopView = desktop, launchOrigin = origin) =>
      `${origin}/#code=${access.issue(cwd, personId, desktopView, launchOrigin)}`,
    close,
  };
}
