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

// Only the authenticated shell supplies the path and revision. Resolve ownership
// here, on the host that will actually execute the call, after reading the body.
export async function appCaller(host: Host, encoded: string, url: URL, project?: string) {
  const app = identity.parse(JSON.parse(decodeURIComponent(encoded)));
  const { path, task, revision } = app;
  const home = await commandHome(host, path, task, revision).catch(() =>
    refuse(409, "The app changed or is unavailable. Reopen the current revision."),
  );
  if (home.task && host.store.task(home.task.id).status === "closed") refuse(409, "The app's task is closed.");
  const owner = ownerOf(host, home);
  if (owner.held) refuse(403, `${owner.name} is stopped and cannot act for this app.`);
  if (/^\/api\/(workspace|codebase)\//.test(url.pathname) && !url.searchParams.has("root"))
    url.searchParams.set("root", owner.cwd);
  return { project, path, revision, ...(task === undefined ? {} : { task }), caller: owner.name };
}
export type AppCaller = Awaited<ReturnType<typeof appCaller>>;
