// An operator-provisioned credential; the recipe never captures or writes a browser session.
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

export interface SlackSession {
  version: 1;
  workspaceId: string;
  token: string;
  cookie: string;
  capturedAt: string;
}
const team = (v: unknown): v is string => typeof v === "string" && /^[TE][A-Z0-9]{2,63}$/.test(v);
const token = (v: unknown): v is string => typeof v === "string" && /^xoxc-[A-Za-z0-9-]{10,4096}$/.test(v);
const cookie = (v: unknown): v is string => typeof v === "string" && /^xoxd-[A-Za-z0-9%+/.=_-]{10,8192}$/.test(v);
const iso = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

export function validSlackSession(v: unknown): v is SlackSession {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const s = v as Record<string, unknown>;
  return (
    Object.keys(s).every((k) => ["version", "workspaceId", "token", "cookie", "capturedAt"].includes(k)) &&
    s.version === 1 &&
    team(s.workspaceId) &&
    token(s.token) &&
    cookie(s.cookie) &&
    iso(s.capturedAt)
  );
}

/** Reads a session jar, refusing anything but a private regular file owned by this user. */
export function readSlackSession(path: string, uid = process.getuid?.() ?? -1): SlackSession {
  if (!isAbsolute(path)) throw new Error("session_path_not_absolute");
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.uid !== uid || (stat.mode & 0o777) !== 0o600) throw new Error("session_file_not_private");
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (!validSlackSession(value)) throw new Error("session_invalid");
  return value;
}
