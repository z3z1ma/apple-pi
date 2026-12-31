import { z } from "zod";
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { desktopPreferences, storedDesktopPreferences, type DesktopPreferences } from "./core/desktop-preferences.ts";
import { refuse } from "./server-http.ts";

export const maxPreferenceBytes = 256 * 1024;
const path = (stateDir: string) => join(stateDir, "desktop-preferences.json");

export function readDesktopPreferences(stateDir: string): DesktopPreferences {
  try {
    const file = path(stateDir);
    const info = lstatSync(file);
    if (info.isFile() && info.size <= maxPreferenceBytes) {
      const stored = JSON.parse(readFileSync(file, "utf8"));
      // Retiring the transcript mode must not invalidate other saved settings.
      if (stored && typeof stored === "object") delete stored["apple-pi-chat-detail"];
      return storedDesktopPreferences.parse(stored);
    }
  } catch {
    // Missing, damaged or stale preferences must not prevent sign-in.
  }
  return {};
}

// Synchronous read/merge/rename: writes from different views can't lose unrelated changes.
export function saveDesktopPreferences(stateDir: string, patch: unknown) {
  const result = desktopPreferences.safeParse(patch);
  if (!result.success) return refuse(400, "Invalid desktop preferences.");
  const json = JSON.stringify({ ...readDesktopPreferences(stateDir), ...result.data });
  if (Buffer.byteLength(json) > maxPreferenceBytes) return refuse(413, "Desktop preferences too large.");
  return writePrivate(path(stateDir), json);
}

function writePrivate(file: string, json: string) {
  const temp = `${file}.${randomUUID()}`;
  try {
    writeFileSync(temp, json, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
  return { ok: true };
}

// Explicit bookmarks, separate from presentation preferences. Never index,
// resolve or open the saved paths on launch: a folder may no longer exist.
const bookmarks = z.strictObject({
  folders: z
    .array(
      z
        .string()
        .startsWith("/")
        .regex(/^[^\0]*$/),
    )
    .max(4096),
});
const favoriteFile = (dir: string) => join(dir, "desktop-favorite-folders.json");
export function readDesktopFavorites(dir: string): string[] {
  try {
    const file = favoriteFile(dir);
    const info = lstatSync(file);
    if (info.isFile() && info.size <= maxPreferenceBytes)
      return bookmarks.parse(JSON.parse(readFileSync(file, "utf8"))).folders;
  } catch {
    // As with preferences, a missing or damaged file must not block sign-in.
  }
  return [];
}
export function saveDesktopFavorites(dir: string, body: unknown) {
  const result = bookmarks.safeParse(body);
  if (!result.success) return refuse(400, "Invalid favorite folders.");
  const json = JSON.stringify(result.data);
  if (Buffer.byteLength(json) > maxPreferenceBytes) return refuse(413, "Favorite folders too large.");
  return writePrivate(favoriteFile(dir), json);
}
