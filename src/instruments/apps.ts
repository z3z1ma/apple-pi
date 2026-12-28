// A built-in page is just an opt-in copy into shared/instruments. The one app
// with a collector has its own setup code; no hooks run from installed files.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { catalog } from "../core/app-library.ts";
import type { Host } from "../host.ts";
import { resourceFile } from "../layout.ts";
import { refuse } from "../server-http.ts";
import { WORKSPACE } from "../store.ts";
import { directory, publish, stat, unregister, verified } from "./app-files.ts";
import { historyDb, revisionOf } from "./history.ts";
import { reviewDesk, deskSetup, deskReceipt } from "./review-desk.ts";

type Id = keyof typeof catalog;
const ids = Object.keys(catalog) as Id[];
const input = z.strictObject({
  id: z.enum(ids),
  expected: z.string(),
  action: z.enum(["add", "remove", "restore", "erase", "stop"]),
  ...deskSetup,
});
export type AppChange = z.infer<typeof input>;
const receipt = z.strictObject({ generation: z.uuid(), view: z.string(), desk: deskReceipt.nullable() });
export type LibraryApp = {
  id: Id;
  path: string;
  preview: string;
  expected: string;
  issue: string | null;
  status: "available" | "added" | "saved" | "incomplete";
  update: boolean;
  mode: z.infer<typeof deskReceipt>["mode"] | null;
  login: string | null;
  service: string | null;
  actions: AppChange["action"][];
};
const digest = (value: unknown) => revisionOf(Buffer.from(JSON.stringify(value)));
const location = (host: Host, id: Id) => join(host.sharedRoot, "instruments", catalog[id].file);
function installation(host: Host, id: Id) {
  const row = historyDb(host).prepare("SELECT epoch,receipt FROM app_installs WHERE id=?").get(id);
  return { epoch: row?.epoch ?? 0, saved: row?.receipt ? receipt.parse(JSON.parse(String(row.receipt))) : null };
}
// Moving just the page to Deleted would leave the polling process running.
export function checkAppDeletion(host: Host, path: string) {
  const id = ids.find((id) => location(host, id) === path);
  if (id && installation(host, id).saved?.desk?.mode === "live" && stat(join(host.sharedRoot, "services", id)))
    refuse(
      409,
      `This page has a polling service. Remove ${catalog[id].name} in the App library to stop it and keep its data.`,
    );
}
function bundle(host: Host, id: Id) {
  const asset = (file: string) => readFileSync(resourceFile(`apps/${id}/${file}`));
  const desk = id === "github-reviews" ? reviewDesk(host.sharedRoot, asset("desk.mjs")) : null;
  const view = asset(catalog[id].file);
  const version = revisionOf(view);
  const { epoch, saved } = installation(host, id);
  const preview = `data:image/webp;base64,${asset("preview.webp").toString("base64")}`;
  return { id, path: location(host, id), view, version, epoch, saved, desk, preview };
}
type Bundle = ReturnType<typeof bundle>;
function listing(app: Bundle): LibraryApp {
  const { id, path, preview, saved, version, desk } = app;
  const script = desk?.version;
  const setup = saved?.desk;
  return {
    id,
    path,
    preview,
    status: "incomplete",
    mode: setup?.mode ?? null,
    login: setup?.login ?? null,
    expected: digest([id, app.epoch, saved, version, script]),
    issue: null,
    actions: [],
    update: !!saved && (saved.view !== version || setup?.script !== script),
    service: null,
  };
}
function available({ path, desk }: Bundle, item: LibraryApp) {
  const conflict = [path, ...(desk?.destinations() ?? [])].find((file) => stat(file));
  if (conflict) refuse(409, `Already in use outside the app library: ${conflict}. Your files haven’t been changed.`);
  item.status = "available";
  item.actions = ["add"];
}
function inspect(host: Host, app: Bundle) {
  const { saved, desk } = app;
  const item = listing(app);
  try {
    if (!directory(host.sharedRoot)) refuse(409, "Shared home unavailable.");
    if (saved?.desk && desk) {
      if (desk.polling(saved.desk, saved.generation)) {
        item.actions.push("stop");
        item.service = host.store.extensionFiles().find((f) => f.path === desk.command)?.state ?? null;
      }
    }
    directory(join(host.sharedRoot, "instruments"));
    if (saved) inspectCopy(app, item, saved);
    else available(app, item);
  } catch (error) {
    item.issue = (error as Error).message;
  }
  item.expected = digest([item.expected, item.status, item.actions]);
  return item;
}
function inspectCopy(app: Bundle, item: LibraryApp, r: z.infer<typeof receipt>) {
  const page = verified(app.path, r.generation, r.view);
  const extras = app.desk && r.desk && app.desk.inspect(r.desk, r.generation, item.actions.includes("stop"));
  if (!page && extras?.saved) {
    item.expected = digest([item.expected, extras.saved]);
    item.status = "saved";
    item.actions = ["restore", "erase"];
  } else if (page && (!app.desk || extras?.complete)) {
    item.status = "added";
    item.actions = ["remove"];
  } else {
    item.actions.push("remove");
    item.issue = "Some files are missing. Remove this installation before adding it again.";
  }
}
export function appLibrary(host: Host) {
  return ids.map((id) => inspect(host, bundle(host, id)));
}
function checked(host: Host, request: AppChange) {
  const app = bundle(host, request.id);
  const current = inspect(host, app);
  if (current.expected !== request.expected || !current.actions.includes(request.action))
    return refuse(409, "The installation changed. Refresh the app library before trying again.");
  return app;
}
async function prepare(app: Bundle, request: AppChange, signal: AbortSignal) {
  const adding = ["add", "restore"].includes(request.action);
  if ((request.mode || request.login) && (!app.desk || request.action !== "add"))
    refuse(400, "Unexpected connection settings.");
  if (!adding) return null;
  const generation = randomUUID();
  const desk = app.desk && (await app.desk.prepare(request, app.saved?.desk, signal));
  const next = { generation, view: app.version, desk: desk?.receipt ?? null };
  return (host: Host) => {
    // Commit ownership first. Even across an interrupted installation or a
    // host upgrade, the subset actually published can be removed safely.
    historyDb(host)
      .prepare(
        "INSERT INTO app_installs(id,receipt) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET receipt=excluded.receipt",
      )
      .run(app.id, JSON.stringify(next));
    host.store.instrumentTrust.clear(app.path);
    desk?.install(generation);
    publish(app.path, generation, app.view);
    desk?.start(generation);
  };
}
function remove(host: Host, app: Bundle, action: AppChange["action"]) {
  const r = app.saved!;
  if (action === "erase") app.desk!.erase();
  else {
    if (r.desk) app.desk!.stop(r.desk, r.generation);
    if (action === "stop") return;
    host.store.instrumentTrust.clear(app.path);
    unregister(app.path, r.generation, r.view);
    if (r.desk && app.desk!.remove(r.desk, r.generation)) return;
  }
  // Forget all settings but do not let a stale Add re-enable polling after removal.
  historyDb(host).prepare("UPDATE app_installs SET epoch=epoch+1, receipt=NULL WHERE id=?").run(app.id);
}
// One writer per app through preparation and service shutdown, including a
// second owner in another tab. Recheck after every remote read, before commit.
const active = new Set<string>();
export async function changeApp(host: Host, body: unknown, signal: AbortSignal) {
  const request = input.parse(body);
  const app = checked(host, request);
  if (active.has(app.path)) return refuse(409, "An installation change is already in progress. Refresh shortly.");
  active.add(app.path);
  try {
    const install = await prepare(app, request, signal);
    signal.throwIfAborted();
    checked(host, request);
    try {
      if (install) install(host);
      else remove(host, app, request.action);
    } finally {
      host.trustChanged();
      host.refreshInstrument(WORKSPACE, catalog[app.id].file);
      if (app.desk) await host.refreshSharedService(app.desk.command);
    }
    return appLibrary(host);
  } finally {
    active.delete(app.path);
  }
}
