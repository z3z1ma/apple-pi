// The library copies bundled files. Browsing, adding, updating, stopping and removing
// never execute an app, including setup.mjs. Setup runs in the opened app.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { catalog } from "../core/app-library.ts";
import type { Host } from "../host.ts";
import { resourceFile } from "../layout.ts";
import { refuse } from "../server-http.ts";
import { WORKSPACE } from "../store.ts";
import { directory, publish, read, stat, unregister, verified } from "./app-files.ts";
import { update, updating } from "./library-update.ts";
import { historyDb, revisionOf } from "./history.ts";

type Id = keyof typeof catalog;
const ids = Object.keys(catalog) as Id[];
const input = z.strictObject({ id: z.enum(ids), expected: z.string(), action: z.enum(["add", "remove", "stop"]) });
const sync = z.strictObject({ action: z.literal("sync") });
export type AppSync = z.infer<typeof sync>;
export type AppChange = z.infer<typeof input>;
export type LibraryApp = {
  id: Id;
  path: string;
  preview: string;
  installedRevision?: string;
  support: string[];
  stopRevision: string | null;
  expected: string;
  issue: string | null;
  status: "available" | "added" | "incomplete";
  update: boolean;
  updated: boolean;
  workerDisabled: boolean;
  active: boolean;
  service: string | null;
  actions: AppChange["action"][];
};
const digest = (value: unknown) => revisionOf(Buffer.from(JSON.stringify(value)));
const asset = (id: Id, name: string) => readFileSync(resourceFile(`apps/${id}/${name}`));
// A receipt can outlive this release. Accept only simple script names and
// the collector guide, even when a release drops a file.
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const supportName = z.string().regex(/^(?:[a-z0-9][a-z0-9-]*\.mjs|COLLECTORS\.md)$/);
const release = z.strictObject({ generation: z.uuid(), view: hash, support: z.record(supportName, hash) });
export type Release = z.infer<typeof release>;
const receipt = release.extend({ next: release.optional() });
type Receipt = z.infer<typeof receipt>;
function installation(host: Host, id: Id) {
  const row = historyDb(host).prepare("SELECT epoch,receipt FROM app_installs WHERE id=?").get(id);
  const saved = row?.receipt ? receipt.parse(JSON.parse(String(row.receipt))) : null;
  return { epoch: row?.epoch ?? 0, saved };
}
function bundle(host: Host, id: Id) {
  const entry = catalog[id];
  const path = join(host.sharedRoot, "apps", entry.file);
  const dir = join(host.sharedRoot, id);
  const view = asset(id, entry.file);
  const support = entry.support.map((name) => ({ name, path: join(dir, name), bytes: asset(id, name) }));
  const hashes = {
    view: revisionOf(view),
    support: Object.fromEntries(support.map((f) => [f.name, revisionOf(f.bytes)])),
  };
  const service = join(host.sharedRoot, "services", id);
  const marker = join(dir, ".active");
  return { id, entry, path, dir, service, marker, view, support, hashes, ...installation(host, id) };
}
export type Bundle = ReturnType<typeof bundle>;
const removing = (saved: Receipt) => `removing ${saved.generation}`;
function background(host: Host, app: Bundle, item: LibraryApp) {
  if (!item.support.length && !app.support.length && !item.update) return;
  const { saved, marker, service, dir } = app;
  const exists = directory(dir);
  if (!saved && exists && !app.epoch) refuse(409, `Directory already in use: ${dir}`);
  directory(join(host.sharedRoot, "services"));
  const registered = stat(service);
  item.active = !!registered || !!stat(marker);
  if (!item.active) return;
  if (!saved) return refuse(409, "A service or setup already exists. Check the shared home before adding this app.");
  inspectSetup(host, app, item, saved, !!registered);
}
function inspectSetup(host: Host, { marker, service }: Bundle, item: LibraryApp, saved: Receipt, registered: boolean) {
  const key = saved.generation;
  const lock = read(marker, key);
  if (!registered) {
    if (lock && [removing(saved), updating(saved)].includes(lock.toString())) item.active = false;
    return;
  }
  const bytes = read(service, key);
  item.service = host.store.extensionFiles().find((f) => f.path === service)?.state ?? "registered";
  // A workspace service can leave its exact executable as the interlock.
  // Even a broken page then has an owner-only, revision-bound emergency stop.
  if (item.support.length && bytes && lock?.equals(bytes)) {
    item.stopRevision = revisionOf(bytes);
    item.actions.push("stop");
  }
}
function inspectCopy(app: Bundle, item: LibraryApp, r: Receipt) {
  let complete = verified(app.path, r.generation, r.view);
  for (const [name, revision] of Object.entries(r.support)) {
    if (!verified(join(app.dir, name), r.generation, revision)) complete = false;
  }
  if (!item.active) item.actions.push("remove");
  if (complete) {
    item.status = "added";
    item.installedRevision = r.view;
  } else item.issue = "Missing files. Remove this copy before adding it again.";
}
function differs(a: Pick<Release, "view" | "support">, b: Release) {
  return (
    a.view !== b.view ||
    Object.keys(a.support).length !== Object.keys(b.support).length ||
    Object.entries(a.support).some(([key, sha]) => b.support[key] !== sha)
  );
}
function inspect(host: Host, app: Bundle, item: LibraryApp) {
  const { saved, id, hashes, path } = app;
  item.path = path;
  item.support = Object.keys(saved?.support ?? hashes.support);
  item.expected = digest([id, app.epoch, saved, hashes]);
  item.update = !!saved && (!!saved.next || differs(hashes, saved));
  if (!directory(host.sharedRoot)) refuse(409, "Shared home unavailable.");
  background(host, app, item);
  directory(join(host.sharedRoot, "apps"));
  if (saved?.next) item.issue = "Update interrupted. Refresh the library to finish it.";
  else if (saved) inspectCopy(app, item, saved);
  else {
    const conflict = [path, ...app.support.map((f) => f.path)].find((p) => stat(p));
    if (conflict) refuse(409, `Already in use outside the library: ${conflict}`);
    item.status = "available";
    item.actions = ["add"];
  }
}
function listing(host: Host, id: Id, app?: Bundle) {
  const item: LibraryApp = {
    id,
    path: "",
    support: [],
    stopRevision: null,
    preview: "",
    expected: "",
    issue: null,
    status: "incomplete",
    update: false,
    updated: false,
    workerDisabled: false,
    active: false,
    service: null,
    actions: [],
  };
  try {
    item.preview = `data:image/webp;base64,${asset(id, "preview.webp").toString("base64")}`;
    inspect(host, app ?? bundle(host, id), item);
  } catch (error) {
    item.issue = (error as Error).message;
  }
  item.expected = digest([item.expected, item.active, item.status, item.actions, item.stopRevision]);
  return item;
}
export function appLibrary(host: Host) {
  return ids.map((id) => listing(host, id));
}
function refresh(host: Host, id: Id) {
  let worker: string | undefined;
  try {
    const app = bundle(host, id);
    const item = listing(host, id, app);
    if (!item.update || item.active || (!app.saved?.next && item.status !== "added")) return item;
    worker = host.workers.list().find((w) => w.path === app.path)?.appId;
    update(host, app);
    return { ...listing(host, id), updated: true, workerDisabled: !!worker };
  } catch (error) {
    const workerDisabled = !!worker && !host.workers.list().some((w) => w.appId === worker);
    return { ...listing(host, id), issue: (error as Error).message, workerDisabled };
  }
}
export function checkAppDeletion(host: Host, path: string) {
  for (const id of ids) {
    const entry = catalog[id];
    if (join(host.sharedRoot, "apps", entry.file) === path && installation(host, id).saved)
      refuse(409, `Remove ${entry.name} in the App library so its other files aren’t left behind.`);
  }
}
function add(host: Host, app: Bundle) {
  const generation = randomUUID();
  // Commit ownership before publishing. After interruption even a partial
  // copy can be removed without replacing or deleting unrelated files.
  historyDb(host)
    .prepare("INSERT INTO app_installs(id,receipt) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET receipt=excluded.receipt")
    .run(app.id, JSON.stringify({ generation, ...app.hashes }));
  for (const f of app.support) publish(f.path, generation, f.bytes);
  publish(app.path, generation, app.view);
}
function remove(host: Host, app: Bundle) {
  const r = app.saved!;
  // Setup claims this name exclusively before starting any persistent work.
  // Keep a recoverable marker until every piece of code has gone.
  const lock = Object.keys(r.support).length && directory(app.dir);
  const revision = revisionOf(Buffer.from(removing(r)));
  if (lock && !verified(app.marker, r.generation, revision))
    writeFileSync(app.marker, removing(r), { flag: "wx", mode: 0o600 });
  unregister(app.path, r.generation, r.view);
  for (const [name, revision] of Object.entries(r.support)) unregister(join(app.dir, name), r.generation, revision);
  if (lock) unregister(app.marker, r.generation, revision);
  historyDb(host).prepare("UPDATE app_installs SET epoch=epoch+1,receipt=NULL WHERE id=?").run(app.id);
}
async function stop(host: Host, app: Bundle, revision: string) {
  const key = app.saved!.generation;
  directory(app.dir);
  if (!verified(app.marker, key, revision)) return refuse(409, "Setup changed. Refresh the library.");
  unregister(app.service, key, revision);
  await host.refreshSharedService(app.service);
  directory(join(host.sharedRoot, "services"));
  if (!stat(app.service)) unregister(app.marker, key, revision);
}
export async function changeApp(host: Host, body: unknown, signal: AbortSignal) {
  const request = z.discriminatedUnion("action", [input, sync]).parse(body);
  signal.throwIfAborted();
  if (request.action === "sync") return ids.map((id) => refresh(host, id));
  const app = bundle(host, request.id);
  const current = listing(host, app.id, app);
  if (request.expected !== current.expected || !current.actions.includes(request.action))
    return refuse(409, "The installation changed. Refresh the app library before trying again.");
  if (request.action === "stop") await stop(host, app, current.stopRevision!);
  else {
    host.store.appTrust.clear(app.path);
    try {
      if (request.action === "add") add(host, app);
      else remove(host, app);
    } finally {
      host.workers.remove(app.path);
      host.trustChanged();
      host.refreshApp(WORKSPACE, app.entry.file);
    }
  }
  return appLibrary(host);
}
