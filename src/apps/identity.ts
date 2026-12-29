import type { Host } from "../host.ts";
import type { WorkerTarget } from "../core/page-api.d.ts";
import { commandHome } from "./files.ts";
import { appId, manifest } from "./metadata.ts";
import { ownerOf } from "./run.ts";

export async function appSource(host: Host, target: WorkerTarget) {
  const { path, revision, task } = target;
  const home = await commandHome(host, path, task, revision);
  const owner = ownerOf(host, home).id;
  if (home.task && host.store.task(home.task.id).status === "closed") throw new Error("The app’s task is closed.");
  if (appId(home.task ?? owner, path) !== target.appId || !path.endsWith(".html"))
    throw new Error("The app identity changed.");
  return { ...manifest(home.bytes, revision), owner };
}
export async function workerSource(host: Host, target: WorkerTarget) {
  const { worker: spec, code, owner, settings } = await appSource(host, target);
  if (!spec || !code) throw new Error("No worker script.");
  if (spec.error) throw new Error(spec.error);
  return { appId: target.appId, spec, code, owner, settings };
}
