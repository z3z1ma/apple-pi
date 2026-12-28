import { isUtf8 } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import type { Host } from "../host.ts";
import { refuse } from "../server-http.ts";
import { WORKSPACE } from "../store.ts";
import { revisionOf, viewHome } from "./files.ts";
import { captureVersion, readVersion, taskOwner, versionLimitBytes } from "./history.ts";
import { validateApp } from "./validate.ts";

type App = { path: string; task?: number | undefined; revision: string; owner: string };
const changed = () => refuse(409, "The app or its owner changed. Review the current file and try again.");

function ownerDirectory(host: Host, { task, owner }: App) {
  if (task !== undefined) {
    const current = host.store.task(task);
    if (current.status === "closed" || taskOwner(current) !== owner) return changed();
    return current.dir;
  }
  if (owner === WORKSPACE) return host.sharedRoot;
  const agent = host.store.trajectoryById(owner);
  if (!agent || agent.retired_at || host.store.isSupervisor(owner)) return changed();
  return join(host.agentsRoot, owner);
}

// Require the exact library name, not another path through which the file can be read.
function checkPath(host: Host, app: App, real: string) {
  const dir = ownerDirectory(host, app);
  const { path } = app;
  const name = basename(path);
  if (path !== join(dir, "apps", name) || !/\.(json|html)$/.test(name)) changed();
  if (!lstatSync(dir).isDirectory() || !lstatSync(dirname(path)).isDirectory()) changed();
  const root = dir.startsWith(host.stateDir + sep)
    ? join(realpathSync(host.stateDir), dir.slice(host.stateDir.length))
    : realpathSync(dir);
  if (real !== join(root, "apps", name) || realpathSync(path) !== real) changed();
}

function unchanged(path: string, info: Stats) {
  const current = lstatSync(path, { throwIfNoEntry: false });
  if (
    !current ||
    current.dev !== info.dev ||
    current.ino !== info.ino ||
    current.ctimeMs !== info.ctimeMs ||
    current.size !== info.size ||
    current.mtimeMs !== info.mtimeMs
  )
    changed();
}

function limit(size: number) {
  if (size > versionLimitBytes) refuse(413, "This app is too large for version history.");
}

function snapshot(path: string, revision: string) {
  if (!lstatSync(path).isFile()) return changed();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) return changed();
    limit(info.size);
    const bytes = readFileSync(fd);
    if (revisionOf(bytes) !== revision) return changed();
    unchanged(path, info);
    return { bytes, info };
  } finally {
    closeSync(fd);
  }
}

async function current(host: Host, app: App) {
  const { path, task, owner, revision } = app;
  const home = await viewHome(host, path, task).catch(changed);
  if (home.task?.id !== task || (home.agent && home.agent.id !== owner)) return changed();
  checkPath(host, app, home.real);
  return { ...snapshot(path, revision), real: home.real };
}

export async function checkApp(host: Host, app: App) {
  return (await current(host, app)).bytes;
}

function stage(fd: number, bytes: Buffer, mode: number) {
  try {
    writeFileSync(fd, bytes);
    fchmodSync(fd, mode & 0o777);
    fsyncSync(fd);
    return fstatSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Keep the file continuously available, with no await between final check and atomic
// replacement. As in Codebase, POSIX rename isn't a CAS against independent editors.
function replace(
  host: Host,
  app: App,
  prior: Awaited<ReturnType<typeof current>>,
  bytes: Buffer,
  beforeRename?: () => void,
) {
  const { path, owner, task } = app;
  const temp = join(dirname(path), `.publish-${randomUUID()}`);
  accessSync(path, constants.W_OK);
  const fd = openSync(temp, "wx", 0o600);
  let cleared = false;
  let installed = false;
  try {
    const staged = stage(fd, bytes, prior.info.mode);
    beforeRename?.();
    checkPath(host, app, prior.real);
    unchanged(path, prior.info);
    snapshot(path, app.revision);
    // Commit this first: even a crash immediately after rename must not restore a grant.
    host.workers.remove(path);
    host.store.appTrust.clear(path);
    cleared = true;
    unchanged(temp, staged);
    unchanged(path, prior.info);
    renameSync(temp, path);
    installed = true;
    try {
      captureVersion(host, path, owner, bytes);
    } catch {
      refuse(500, "The app was updated, but recording the new version failed. Reopen history to retry.");
    }
  } finally {
    if (cleared) {
      host.trustChanged();
      if (task === undefined) host.refreshApp(owner, basename(path));
    }
    if (!installed) rmSync(temp, { force: true });
  }
}

async function install(host: Host, app: App, next: () => Buffer, beforeRename?: () => void) {
  const prior = await current(host, app);
  const bytes = next();
  const revision = revisionOf(bytes);
  if (revision === app.revision) return refuse(409, "This version is already current.");
  captureVersion(host, app.path, app.owner, prior.bytes);
  replace(host, app, prior, bytes, beforeRename);
  return { revision };
}

export function publish(host: Host, app: App, bytes: Buffer, beforeRename?: () => void) {
  return install(
    host,
    app,
    () => {
      limit(bytes.length);
      if (!isUtf8(bytes)) return refuse(400, "Drafts must contain UTF-8 text.");
      const text = bytes.toString("utf8");
      if (app.path.endsWith(".html")) {
        if (!text.trim()) return refuse(400, "Cannot publish an empty HTML page.");
      } else {
        const result = validateApp(text);
        if (!result.ok) return refuse(400, result.errors.join("\n"));
      }
      return bytes;
    },
    beforeRename,
  );
}

export function rollback(host: Host, app: App, target: string) {
  return install(host, app, () => readVersion(host, app.path, app.owner, target));
}
