import { randomUUID } from "node:crypto";
import type { BrowserSession } from "./browser-contract.ts";
import { heartbeat, type Heartbeat, type Viewer } from "./core/presence.ts";
import { refuse } from "./server-http.ts";

interface Lease {
  viewer: Viewer | null;
  sequence: number;
  expires: number;
}

function visible(leases: Map<string, Lease>, self: string, owner: boolean) {
  const others: Viewer[] = [];
  for (const [key, { viewer }] of leases) {
    if (key === self || !viewer) continue;
    others.push(!owner && viewer.anchor?.kind === "code" ? { ...viewer, anchor: null } : viewer);
  }
  return others;
}

// Keep a short tombstone on leave so a delayed heartbeat can't undo the opt-out.
function update(leases: Map<string, Lease>, session: BrowserSession, beat: Heartbeat, now: number) {
  const { tab, sequence, sharing, anchor } = beat;
  const { person, sessionId } = session;
  const self = `${sessionId}:${tab}`;
  const prior = leases.get(self);
  if (sequence <= (prior?.sequence ?? 0)) return self;
  if (!prior && leases.size >= 512) return refuse(429, "Too many active tabs.");
  const viewer = sharing
    ? { key: prior?.viewer?.key ?? randomUUID(), person: person.id, name: person.name, anchor }
    : null;
  leases.set(self, { viewer, sequence, expires: now + 10_000 });
  return self;
}

// Process-local and pull-only. No writes to the host, durable log, or chat stream.
export function presenceRoom() {
  const leases = new Map<string, Lease>();
  return (session: BrowserSession | undefined, body: unknown, now = performance.now()) => {
    if (!session) return refuse(403, "Sign in to view presence.");
    const parsed = heartbeat.safeParse(body);
    if (!parsed.success) return refuse(400, "Invalid presence update.");
    const owner = session.person.role === "owner";
    if (!owner && parsed.data.anchor?.kind === "code") return refuse(403, "Codebase is restricted to owners.");
    for (const [key, lease] of leases) if (lease.expires <= now) leases.delete(key);
    const self = update(leases, session, parsed.data, now);
    return visible(leases, self, owner);
  };
}
