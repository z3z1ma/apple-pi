import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import type { BrowserSession, Person } from "./browser-contract.ts";
import type { DeviceInvite, DeviceList } from "./core/devices.ts";
import { bindInvitation, webScope } from "./device-binding.ts";
import { deviceAlerts } from "./device-alerts.ts";
import type { Host } from "./host.ts";
import { refuse } from "./server-http.ts";

const secret = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const invalid = () => refuse(401, "Device access expired, cancelled or unknown. Pair again from Settings.");
const device = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  personId: z.string(),
  origin: z.string(),
  createdAt: z.int(),
  lastUsedAt: z.int(),
  hash: z.string().regex(/^[\da-f]{64}$/),
});
type Device = z.infer<typeof device>;

// The host already holds the exclusive profile lock. Only a verifier persists;
// even an approved invitation dies at restart until the phone has claimed it.
function deviceFile(stateDir: string) {
  const file = join(stateDir, "devices.json");
  let records: Device[] | undefined;
  function read() {
    if (records) return records;
    try {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) return (records = []);
      if (!stat.isFile() || (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077)))
        throw new Error("Unsafe device file.");
      return (records = z.array(device).parse(JSON.parse(readFileSync(file, "utf8"))));
    } catch {
      return refuse(503, "Cannot read private devices.json in the host profile.");
    }
  }
  function save(next: Device[]) {
    const temp = `${file}.${randomUUID()}`;
    try {
      writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx", flush: true });
      renameSync(temp, file);
      records = next;
    } catch {
      rmSync(temp, { force: true });
      refuse(503, "Could not save paired devices.");
    }
  }
  return { read, save };
}

type Invitation = {
  id: string;
  origin: string;
  owner: BrowserSession;
  expiresAt: number;
  stage:
    | ({ notify: ((match: string) => void) | undefined } & ReturnType<typeof bindInvitation>)
    | { claim: string; name: string; match: string; approved: boolean };
};

function invitations(pinFor: (origin: string) => string | undefined) {
  const active = new Map<string, Invitation>();
  function live() {
    for (const [key, item] of active) if (item.expiresAt <= Date.now()) active.delete(key);
    return [...active.values()];
  }
  function invite(
    owner: BrowserSession,
    origin: string | undefined,
    notify?: (match: string) => void,
    key = secret(),
  ): DeviceInvite {
    if (!origin) return refuse(409, "Configure an HTTPS origin before pairing.");
    const id = randomUUID();
    const expiresAt = Date.now() + 5 * 60_000;
    const bound = bindInvitation(origin, pinFor(origin), key);
    active.set(owner.person.id, { id, origin, owner, expiresAt, stage: { ...bound, notify } });
    return { id, uri: `applepi://pair?origin=${encodeURIComponent(origin)}&${bound.parameter}=${key}`, expiresAt };
  }
  function pair(origin: string, code: string, name: string) {
    const item = live().find((i) => i.origin === origin && "code" in i.stage && i.stage.code === code);
    if (!item || !("code" in item.stage)) return invalid();
    const { notify, prove } = item.stage;
    const claim = secret();
    const match = String(randomInt(1_000_000)).padStart(6, "0");
    item.stage = { claim, name, match, approved: false };
    notify?.(match);
    return { id: item.id, expiresAt: item.expiresAt, claim, match, proof: prove?.(item.id, claim, match) };
  }
  function pending(owner: BrowserSession) {
    const item = live().find((i) => i.owner === owner);
    if (!item || !("claim" in item.stage) || item.stage.approved) return null;
    return { id: item.id, name: item.stage.name, match: item.stage.match, expiresAt: item.expiresAt };
  }
  function decide(owner: BrowserSession, id: string, approve: boolean) {
    const item = live().find((i) => i.owner === owner && i.id === id);
    if (!item) return refuse(404, "No such invitation.");
    if (!approve) active.delete(owner.person.id);
    else if ("claim" in item.stage) item.stage.approved = true;
    else return refuse(409, "Waiting for a device.");
    return { ok: true };
  }
  function claim(origin: string, key: string, register: (record: Device) => void) {
    const item = live().find((i) => i.origin === origin && "claim" in i.stage && i.stage.claim === key);
    if (!item || !("claim" in item.stage)) return invalid();
    if (!item.stage.approved) return { status: "pending" };
    const personId = item.owner.person.id;
    const credential = secret();
    const createdAt = Date.now();
    register({
      id: item.id,
      name: item.stage.name,
      personId,
      origin,
      hash: digest(credential),
      createdAt,
      lastUsedAt: createdAt,
    });
    active.delete(personId);
    return { status: "approved", id: item.id, credential };
  }
  return { invite, pair, pending, decide, claim, clear: () => active.clear() };
}

type Launch = { code: string; origin: string; person: Person; expires: number };
type Active = { token: string; origin: string; session: BrowserSession; responses: Set<ServerResponse> };

// One short-lived launch grant and one live WebView per device. A token never
// enters the desktop, CLI or tunnel registries, and cannot outlive revocation.
function deviceSessions(people: Person[], cwd: string) {
  const grants = new Map<string, Launch>();
  const sessions = new Map<string, Active>();
  function close(id: string) {
    grants.delete(id);
    const current = sessions.get(id);
    sessions.delete(id);
    if (current) for (const response of current.responses) response.destroy();
  }
  function launch(record: Device, person: Person, webPort?: number) {
    const code = secret();
    const origin = webPort ? webScope(record.origin, webPort) : record.origin;
    grants.set(record.id, { code, origin, person, expires: Date.now() + 60_000 });
    return { code };
  }
  function exchange(code: unknown, origin: string) {
    for (const [id, grant] of grants) {
      if (grant.code !== code || grant.origin !== origin) continue;
      if (grant.expires <= Date.now()) return invalid();
      close(id);
      const session = { person: grant.person, people, cwd, sessionId: randomUUID() };
      const token = secret();
      sessions.set(id, { token, session, origin, responses: new Set() });
      return { session, token };
    }
    return undefined;
  }
  function lookup(token: string, origin: string, response: ServerResponse) {
    for (const entry of sessions.values()) {
      if (entry.token !== token || entry.origin !== origin) continue;
      entry.responses.add(response);
      response.once("close", () => entry.responses.delete(response));
      return entry.session;
    }
    return undefined;
  }
  function activeWeb(scope: string) {
    return (
      [...grants.values()].some((g) => g.origin === scope && g.expires > Date.now()) ||
      [...sessions.values()].some((s) => s.origin === scope)
    );
  }
  function clear() {
    grants.clear();
    for (const id of sessions.keys()) close(id);
  }
  return { close, launch, exchange, lookup, activeWeb, clear };
}

export function deviceRegistry(host: Host, pinFor: (origin: string) => string | undefined) {
  const {
    stateDir,
    cwd,
    store: { people },
  } = host;
  const alerts = deviceAlerts(host);
  const file = deviceFile(stateDir);
  const invites = invitations(pinFor);
  const sessions = deviceSessions(people, cwd);
  function list(owner: BrowserSession, origin: string | undefined, port: number): DeviceList {
    const devices = file
      .read()
      .filter((d) => d.personId === owner.person.id)
      .map(({ id, name, createdAt, lastUsedAt }) => ({ id, name, createdAt, lastUsedAt }));
    return { devices, origin: origin ?? null, port, pending: invites.pending(owner) };
  }
  // Private profile socket only. As in Settings, a separate session for each
  // invitation means one terminal cannot approve a different terminal's scan.
  function terminal(ownerId: string, origin: string | undefined, notify: (match: string) => void) {
    const person = people.find((p) => p.id === ownerId && p.role === "owner");
    if (!person) return { error: "Specify a valid owner ID: apple-pi pair <owner-id>." };
    if (!origin) return { error: "Configure an HTTPS origin on the host before pairing." };
    const owner = { person, people, cwd, sessionId: randomUUID() };
    // Distinct lengths select the protocol before the first network request.
    const pinned = pinFor(origin) !== undefined;
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    const manual = Array.from(randomBytes(pinned ? 24 : 20), (byte) => alphabet[byte & 31]).join("");
    const code = createHash("sha256")
      .update(`apple-pi/pair/${pinned ? "v2" : "v1"}:${manual}`)
      .digest("base64url");
    const invite = invites.invite(owner, origin, notify, code);
    return { invite, manual, origin, decide: (approve: boolean) => invites.decide(owner, invite.id, approve) };
  }
  function revoke(personId: string, id: string) {
    const next = file.read().filter((d) => d.personId !== personId || d.id !== id);
    if (next.length === file.read().length) return refuse(404, "No such device.");
    file.save(next);
    sessions.close(id);
    alerts.close(id);
    return { ok: true };
  }
  function authenticate(
    origin: string,
    credential: string,
    action: string,
    response: ServerResponse,
    webPort?: number,
  ) {
    const hash = digest(credential);
    const record = file.read().find((d) => d.origin === origin && d.hash === hash);
    if (!record) return invalid();
    if (action === "/api/devices/forget") return revoke(record.personId, record.id);
    const person = people.find((p) => p.id === record.personId && p.role === "owner");
    if (!person) return invalid();
    if (action === "/api/devices/alerts") return alerts.open(record, response);
    if (!!pinFor(origin) !== !!webPort) return refuse(400, "Unsupported workspace transport.");
    file.save(file.read().map((d) => (d === record ? { ...record, lastUsedAt: Date.now() } : d)));
    return sessions.launch(record, person, webPort);
  }
  return {
    // A change of listener ends all in-flight pairings and short-lived sessions.
    // Persisted device credentials survive and can reconnect at the same origin.
    disconnect() {
      invites.clear();
      sessions.clear();
      alerts.clear();
    },
    list,
    terminal,
    invite: invites.invite,
    decide: invites.decide,
    pair: invites.pair,
    revoke,
    authenticate,
    claim: (origin: string, key: string) => invites.claim(origin, key, (record) => file.save([...file.read(), record])),
    exchange: sessions.exchange,
    lookup: sessions.lookup,
    activeWeb: sessions.activeWeb,
  };
}
