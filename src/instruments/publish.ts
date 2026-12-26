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
import { validateInstrument } from "./validate.ts";

type Instrument = { path: string; task?: number | undefined; revision: string; owner: string };
const changed = () => refuse(409, "The instrument or its owner changed. Review the current file and try again.");

function ownerDirectory(host: Host, { task, owner }: Instrument) {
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
function checkPath(host: Host, instrument: Instrument, real: string) {
  const dir = ownerDirectory(host, instrument);
  const { path } = instrument;
  const name = basename(path);
  if (path !== join(dir, "instruments", name) || !/\.(json|html)$/.test(name)) changed();
  if (!lstatSync(dir).isDirectory() || !lstatSync(dirname(path)).isDirectory()) changed();
  const root = dir.startsWith(host.stateDir + sep)
    ? join(realpathSync(host.stateDir), dir.slice(host.stateDir.length))
    : realpathSync(dir);
  if (real !== join(root, "instruments", name) || realpathSync(path) !== real) changed();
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
  if (size > versionLimitBytes) refuse(413, "This instrument is too large for version history.");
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

async function current(host: Host, instrument: Instrument) {
  const { path, task, owner, revision } = instrument;
  const home = await viewHome(host, path, task).catch(changed);
  if (home.task?.id !== task || (home.agent && home.agent.id !== owner)) return changed();
  checkPath(host, instrument, home.real);
  return { ...snapshot(path, revision), real: home.real };
}

export async function checkInstrument(host: Host, instrument: Instrument) {
  return (await current(host, instrument)).bytes;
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
  instrument: Instrument,
  prior: Awaited<ReturnType<typeof current>>,
  bytes: Buffer,
  beforeRename?: () => void,
) {
  const { path, owner, task } = instrument;
  const temp = join(dirname(path), `.publish-${randomUUID()}`);
  accessSync(path, constants.W_OK);
  const fd = openSync(temp, "wx", 0o600);
  let cleared = false;
  let installed = false;
  try {
    const staged = stage(fd, bytes, prior.info.mode);
    beforeRename?.();
    checkPath(host, instrument, prior.real);
    unchanged(path, prior.info);
    snapshot(path, instrument.revision);
    // Commit this first: even a crash immediately after rename must not restore a grant.
    host.store.instrumentTrust.clear(path);
    cleared = true;
    unchanged(temp, staged);
    unchanged(path, prior.info);
    renameSync(temp, path);
    installed = true;
    try {
      captureVersion(host, path, owner, bytes);
    } catch {
      refuse(500, "The instrument was updated, but recording the new version failed. Reopen history to retry.");
    }
  } finally {
    if (cleared) {
      host.trustChanged();
      if (task === undefined) host.refreshInstrument(owner, basename(path));
    }
    if (!installed) rmSync(temp, { force: true });
  }
}

async function install(host: Host, instrument: Instrument, next: () => Buffer, beforeRename?: () => void) {
  const prior = await current(host, instrument);
  const bytes = next();
  const revision = revisionOf(bytes);
  if (revision === instrument.revision) return refuse(409, "This version is already current.");
  captureVersion(host, instrument.path, instrument.owner, prior.bytes);
  replace(host, instrument, prior, bytes, beforeRename);
  return { revision };
}

export function publish(host: Host, instrument: Instrument, bytes: Buffer, beforeRename?: () => void) {
  return install(
    host,
    instrument,
    () => {
      limit(bytes.length);
      if (!isUtf8(bytes)) return refuse(400, "Drafts must contain UTF-8 text.");
      const text = bytes.toString("utf8");
      if (instrument.path.endsWith(".html")) {
        if (!text.trim()) return refuse(400, "Cannot publish an empty HTML page.");
      } else {
        const result = validateInstrument(text);
        if (!result.ok) return refuse(400, result.errors.join("\n"));
      }
      return bytes;
    },
    beforeRename,
  );
}

export function rollback(host: Host, instrument: Instrument, target: string) {
  return install(host, instrument, () => readVersion(host, instrument.path, instrument.owner, target));
}
