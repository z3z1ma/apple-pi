import { appId } from "./metadata.ts";
import type { Invocation } from "./worker-fetch.ts";
import { z } from "zod";
import type { Host } from "../host.ts";
import { refuse } from "../server-http.ts";
import { commandHome } from "./files.ts";
import { ownerOf } from "./run.ts";

const identity = z.strictObject({
  path: z.string().regex(/\.html$/i),
  revision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  task: z.int().positive().optional(),
});

function projectRoot(url: URL, cwd: string) {
  if (/^\/api\/(workspace|codebase)\//.test(url.pathname) && !url.searchParams.has("root"))
    url.searchParams.set("root", cwd);
}
// Only the authenticated shell or scheduler supplies the revision. Resolve ownership
// here, on the host that will actually execute the call, after reading the body.
export async function appCaller(host: Host, encoded: string | Invocation, url: URL, project?: string) {
  const app = typeof encoded === "string" ? identity.parse(JSON.parse(decodeURIComponent(encoded))) : encoded;
  const { path, task, revision } = app;
  const home = await commandHome(host, path, task, revision).catch(() =>
    refuse(409, "The app changed or is unavailable. Reopen the current revision."),
  );
  if (home.task && host.store.task(home.task.id).status === "closed") refuse(409, "The app's task is closed.");
  const owner = ownerOf(host, home);
  if (owner.held) refuse(403, `${owner.name} is stopped and cannot act for this app.`);
  projectRoot(url, owner.cwd);
  const id = appId(home.task ?? owner.id, path);
  if (typeof encoded !== "string" && encoded.appId !== id) return refuse(409, "Worker identity changed.");
  return {
    appId: id,
    actor: owner.id,
    runId: typeof encoded === "string" ? undefined : encoded.runId,
    project,
    path,
    revision,
    ...(task === undefined ? {} : { task }),
    caller: owner.name,
  };
}
export type AppCaller = Awaited<ReturnType<typeof appCaller>>;

const target = identity.extend({
  appId: z.string().regex(/^[0-9a-f]{64}$/),
});
const management = target.extend({
  expectedSettings: z.int().nonnegative().optional(),
  action: z.enum(["enable", "pause", "resume", "stop", "disable", "inspect", "run"]),
});
const settings = target.extend({ save: z.unknown().optional() });
export function manageSettings(host: Host, body: unknown) {
  const { save, task, ...target } = settings.parse(body);
  return host.workers.settings({ ...target, ...(task === undefined ? {} : { task }) }, save);
}
export function manageWorker(host: Host, body: unknown) {
  const { action, task, expectedSettings, ...target } = management.parse(body);
  return host.workers.control(
    { ...target, ...(task === undefined ? {} : { task }) },
    action,
    undefined,
    expectedSettings,
  );
}
export async function self(host: Host, app: AppCaller | undefined, body: unknown) {
  if (!app) return refuse(403, "An app revision is required.");
  const { caller: _, project: _project, actor, runId: _run, ...target } = app;
  const { action, data } = body as { action: string; data?: unknown };
  if (action === "settings") return host.workers.settings(target);
  if (action === "identity") return target;
  if (action === "run") return host.workers.control(target, "run", data);
  if (action === "status") {
    const { worker, runs } = await host.workers.control(target, "inspect");
    return { worker, runs };
  }
  return host.appState.apply(target, actor, body);
}
