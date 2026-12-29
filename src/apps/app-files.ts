// The destinations are fixed by the bundled recipes. Neither a request nor a
// receipt can nominate an arbitrary file to run, replace or delete.
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { refuse } from "../server-http.ts";
import { revisionOf } from "./history.ts";

export const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
export function directory(path: string, create = false) {
  if (create && !stat(path)) mkdirSync(path, { mode: 0o700 });
  const info = stat(path);
  if (info && !info.isDirectory()) refuse(409, `Not a local directory: ${path}`);
  return !!info;
}

// The last link may have survived a crash between publishing a complete file
// and dropping its private name. Do not accept other multiply-linked files.
export const pending = (path: string, key: string) => join(dirname(path), `.adding-${key}`);
export function interrupted(path: string, key: string) {
  if (path === pending(path, key)) return false;
  const info = stat(path);
  const tmp = stat(pending(path, key));
  return info && tmp && info.dev === tmp.dev && info.ino === tmp.ino;
}
export function read(path: string, key: string, limit = 8 * 1024 * 1024) {
  if (!stat(path)) return null;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > limit || info.nlink !== (interrupted(path, key) ? 2 : 1))
      return refuse(409, `Check linked, oversized or irregular file: ${path}`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function publish(path: string, key: string, bytes: Buffer, mode = 0o600) {
  directory(dirname(path), true);
  const tmp = pending(path, key);
  writeFileSync(tmp, bytes, { flag: "wx", mode, flush: true });
  try {
    linkSync(tmp, path);
  } finally {
    unlinkSync(tmp);
  }
}

export function verified(path: string, key: string, expected: string | null) {
  const bytes = read(path, key);
  if (bytes && revisionOf(bytes) !== expected)
    refuse(409, `Modified file: ${path}. Local changes kept. Move it aside before removing the app.`);
  return !!bytes;
}

export function unregister(path: string, key: string, expected: string | null) {
  directory(dirname(path));
  const present = verified(path, key, expected);
  const tmp = pending(path, key);
  if (stat(tmp)?.isFile()) unlinkSync(tmp);
  if (present) unlinkSync(path);
}
