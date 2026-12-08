// A private, on-disk Slack browser-session jar: the opaque token and cookie a signed-in
// browser already holds. It authenticates ordinary read-only Web API calls. No transport here.
import { chmodSync, mkdirSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface SlackSession {
  version: 1;
  workspaceId: string;
  token: string;
  cookie: string;
  capturedAt: string;
}
const team = (v: unknown): v is string => typeof v === 'string' && /^[TE][A-Z0-9]{2,63}$/.test(v);
const token = (v: unknown): v is string => typeof v === 'string' && /^xoxc-[A-Za-z0-9-]{10,4096}$/.test(v);
const cookie = (v: unknown): v is string => typeof v === 'string' && /^xoxd-[A-Za-z0-9%+/.=_-]{10,8192}$/.test(v);
const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

export function validSlackSession(v: unknown): v is SlackSession {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const s = v as Record<string, unknown>;
  return Object.keys(s).every(k => ['version', 'workspaceId', 'token', 'cookie', 'capturedAt'].includes(k)) &&
    s.version === 1 && team(s.workspaceId) && token(s.token) && cookie(s.cookie) && iso(s.capturedAt);
}

/** Default private location for the jar. One host user only; not a sandbox. */
export const defaultSessionPath = () => join(homedir(), '.apple-pi-activity', 'slack-session.json');

/** Reads a session jar, refusing anything but a private regular file owned by this user. */
export function readSlackSession(path: string, uid = process.getuid?.() ?? -1): SlackSession {
  if (!isAbsolute(path)) throw new Error('session_path_not_absolute');
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.uid !== uid || (stat.mode & 0o777) !== 0o600) throw new Error('session_file_not_private');
  const value = JSON.parse(readFileSync(path, 'utf8'));
  if (!validSlackSession(value)) throw new Error('session_invalid');
  return value;
}

/** Writes the jar atomically with owner-only permissions. Never logs the values. */
export function writeSlackSession(session: SlackSession, path = defaultSessionPath()): void {
  if (!validSlackSession(session) || !isAbsolute(path)) throw new Error('session_invalid');
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== (process.getuid?.() ?? -1) || (stat.mode & 0o777) !== 0o700) throw new Error('session_dir_not_private');
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(session), { mode: 0o600, flag: 'wx' });
    try { chmodSync(temporary, 0o600); } catch {}
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}
