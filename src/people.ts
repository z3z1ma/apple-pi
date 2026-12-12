import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { z } from "zod";
import type { BrowserSession, Person } from "./browser-contract.ts";

const person = z.strictObject({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/)
    .refine((id) => id !== "solo", "Reserved solo ID"),
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\p{Cc}]+$/u),
  role: z.enum(["owner", "member"]).default("member"),
});
const roster = z.strictObject({ users: z.array(person).min(1) });

function accountName() {
  try {
    const name = userInfo().username.trim();
    if (name) return name;
  } catch {
    // A minimal container may have no passwd entry for this UID.
  }
  return process.env.USER?.trim() || process.env.LOGNAME?.trim() || process.env.USERNAME?.trim() || "Local owner";
}

// IDs, not labels, are durable. In particular no roster entry can inherit solo's records.
export function readPeople(path = process.env.APPLE_PI_USERS_FILE): Person[] {
  if (path === undefined) return [{ id: "solo", name: accountName(), role: "owner" }];
  try {
    const { users } = roster.parse(JSON.parse(readFileSync(path, "utf8")));
    const ids = new Set<string>();
    for (const { id } of users) {
      if (ids.has(id)) throw new Error(`Duplicate person ID: ${id}`);
      ids.add(id);
    }
    return users;
  } catch (error) {
    throw new Error(`Invalid APPLE_PI_USERS_FILE ${path}: ${(error as Error).message}`, { cause: error });
  }
}

// Keep the authenticated human separate from agent caller identities. Never propagate a bearer
// token downstream, or leave an actor on timers and background work after the request finishes.
const active = new AsyncLocalStorage<{ session: BrowserSession | undefined }>();
export const currentSession = () => active.getStore()?.session;
export const currentPerson = () => currentSession()?.person;
export async function withSession<T>(session: BrowserSession | undefined, handle: () => T) {
  const scope = { session };
  try {
    return await active.run(scope, handle);
  } finally {
    scope.session = undefined;
  }
}
