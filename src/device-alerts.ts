import { createHmac } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { Elicitation } from "./core/elicitation.ts";
import type { Host } from "./host.ts";
import type { Store } from "./store.ts";

function questionKey(e: Elicitation, person: string) {
  const direct = !e.targetPerson || e.targetPerson.id === person;
  const invited = e.invitedPeople?.find((p) => p.id === person);
  if (!direct && !invited) return null;
  return ["question", e.id, e.revision ?? 1, direct ? e.createdAt : invited!.createdAt];
}

// Match ui/attention.needsOf, without browser-specific deferrals. Only these
// durable identities go into the keyed fingerprint, never the startup time.
function pendingNeeds(store: Store, services: string) {
  const questions = store.elicitations.pending();
  const consultations = store.consultations.active();
  return (person: string) => {
    const ids: unknown[] = [];
    for (const e of questions) {
      const key = questionKey(e, person);
      if (key) ids.push(key);
    }
    for (const c of consultations) {
      if (c.phase !== "awaiting_decision" || c.elicitationId !== null) continue;
      if (!c.targetPerson || c.targetPerson.id === person) ids.push(["consultation", c.id, c.createdAt]);
    }
    if (services !== "[]") ids.push(["services", services]);
    return ids;
  };
}

type Pair = { id: string; personId: string; hash: string };
function alertStream({ hash, personId }: Pair, response: ServerResponse) {
  let latest = "";
  let blocked = false;
  let pending = false;
  function write() {
    if (response.destroyed) return;
    if (blocked) {
      pending = true;
      return;
    }
    pending = false;
    if (!response.write(latest)) {
      blocked = true;
      response.once("drain", () => {
        blocked = false;
        if (pending) write();
      });
    }
  }
  function update(needs: ReturnType<typeof pendingNeeds>) {
    const ids = needs(personId);
    const revision = createHmac("sha256", hash).update(JSON.stringify(ids)).digest("base64url");
    const line = JSON.stringify({ revision, count: ids.length }) + "\n";
    if (latest === line) return;
    latest = line;
    write();
  }
  return { response, update, heartbeat: write };
}

// Unlike subscribe(), onChanges doesn't force a full workspace snapshot on
// every burst. Share one small epoch read across devices; unpack the decision
// records only when those or waiting services changed, and never retain them.
export function deviceAlerts(host: Host) {
  const active = new Map<string, ReturnType<typeof alertStream>>();
  let epoch: ReturnType<Store["alertEpoch"]> | undefined;
  let unsubscribe: (() => void) | undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  let queued: NodeJS.Timeout | undefined;
  function refresh() {
    queued = undefined;
    try {
      const next = host.store.alertEpoch();
      if (next.revision === epoch?.revision && next.services === epoch.services) return;
      const needs = pendingNeeds(host.store, next.services);
      for (const stream of active.values()) stream.update(needs);
      epoch = next;
    } catch {
      // Let clients retry rather than heartbeat a stale snapshot.
      for (const stream of active.values()) stream.response.destroy();
    }
  }
  function close(id: string) {
    const stream = active.get(id);
    if (!stream) return;
    active.delete(id);
    stream.response.destroy();
    if (active.size) return;
    unsubscribe?.();
    clearInterval(heartbeat);
    clearTimeout(queued);
    queued = undefined;
    epoch = undefined;
  }
  function open(device: Pair, response: ServerResponse) {
    if (response.destroyed) return;
    close(device.id);
    if (!active.size) {
      unsubscribe = host.onChanges(() => {
        queued ??= setTimeout(refresh, 250).unref();
      });
      heartbeat = setInterval(() => {
        for (const stream of active.values()) stream.heartbeat();
      }, 25_000).unref();
    }
    const stream = alertStream(device, response);
    active.set(device.id, stream);
    response.once("close", () => {
      if (active.get(device.id) === stream) close(device.id);
    });
    response.writeHead(200, { "content-type": "application/x-ndjson", "x-accel-buffering": "no" });
    clearTimeout(queued);
    epoch = undefined;
    refresh();
  }
  function clear() {
    for (const id of active.keys()) close(id);
  }
  return { open, close, clear };
}
