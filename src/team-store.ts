import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type {
  TeamAck,
  TeamActor,
  TeamDelivery,
  TeamReceipt,
  TeamHost,
  TeamMessage,
  TeamLookup,
  TeamPeer,
  TeamPublication,
  TeamRequest,
  TeamResult,
  TeamSnapshot,
  TeamTask,
} from "./core/team.ts";
import { editTeamTask, routeTeamMessage } from "./team-routing.ts";

// The hub owns only explicitly published collaboration data. Nothing here refers to
// local SQLite rows, scheduling, host process IDs, bearer tokens or browser sessions.
const schema = `
CREATE TABLE devices (
 host TEXT PRIMARY KEY, owner TEXT NOT NULL, installation TEXT NOT NULL UNIQUE,
 agents TEXT NOT NULL, seen INTEGER NOT NULL, allow_start INTEGER NOT NULL
) STRICT;
CREATE TABLE tasks (id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT;
CREATE TABLE messages (id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT;
CREATE TABLE deliveries (
 id TEXT PRIMARY KEY, host TEXT NOT NULL REFERENCES devices(host),
 record TEXT NOT NULL, message TEXT REFERENCES messages(id), wake INTEGER
) STRICT;
CREATE INDEX task_messages ON messages(record->>'task');
CREATE INDEX open_requests ON messages(id) WHERE record->>'request' IS NOT NULL AND record->>'answeredBy' IS NULL;
CREATE INDEX receipts ON deliveries(message);
CREATE INDEX starts ON deliveries(id) WHERE record->>'start' IS NOT NULL;
CREATE INDEX pending ON deliveries(host) WHERE record->>'status' = 'queued';
CREATE TABLE commands (
 actor TEXT NOT NULL, key TEXT NOT NULL, command TEXT NOT NULL, result TEXT NOT NULL,
 PRIMARY KEY(actor,key)
) STRICT;
PRAGMA user_version=1;`;

function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function openDatabase(dir: string) {
  const db = new DatabaseSync(join(dir, "team.db"));
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    const version = db.prepare("PRAGMA user_version").get()?.user_version;
    if (version === 0) transaction(db, () => db.exec(schema));
    else if (version !== 1) throw new Error("Unsupported team database version.");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

type Person = { id: string; name: string };
function registry(db: DatabaseSync, peers: TeamPeer[], people: Person[]) {
  // Liveness does not survive a hub restart. Stored cards remain addressable offline.
  const connected = new Set<string>();
  function host(id: string): TeamHost {
    const peer = peers.find((p) => p.id === id);
    if (!peer) throw new Error(`Unknown team host: ${id}`);
    const row = db.prepare("SELECT * FROM devices WHERE host=?").get(id);
    const { owner, name } = peer;
    if (!row) return { id, owner, name, allowStart: false, lastSeen: 0, online: false, installation: "", agents: [] };
    if (row.owner !== owner) throw new Error("Paired host owner changed; use a new host ID.");
    const allowStart = peer.allowStart && row.allow_start === 1;
    const lastSeen = Number(row.seen);
    const online = connected.has(id) && Date.now() - lastSeen < 15000;
    const installation = String(row.installation);
    const agents: TeamHost["agents"] = JSON.parse(String(row.agents));
    return { id, owner, name, allowStart, lastSeen, online, installation, agents };
  }
  function publish(peer: TeamPeer, publication: TeamPublication) {
    const current = host(peer.id);
    const { installation, agents } = publication;
    if (new Set(agents.map((a) => a.id)).size !== agents.length) throw new Error("Duplicate published agent ID.");
    if (!installation || (current.installation && current.installation !== installation))
      throw new Error("Host installation mismatch.");
    const existing = db.prepare("SELECT host FROM devices WHERE installation=?").get(installation);
    if (existing && existing.host !== peer.id)
      throw new Error("This installation is already paired to another host ID.");
    db.prepare(
      `INSERT INTO devices VALUES (?,?,?,?,?,?) ON CONFLICT(host) DO UPDATE SET
       agents=excluded.agents, seen=excluded.seen, allow_start=excluded.allow_start`,
    ).run(
      peer.id,
      current.owner,
      installation,
      JSON.stringify(agents),
      Date.now(),
      Number(publication.allowStart !== false),
    );
  }
  function person(id: string): TeamActor {
    const user = people.find((p) => p.id === id);
    if (!user) throw new Error(`Unknown person: ${id}`);
    return { address: `person:${id}`, name: user.name, owner: id };
  }
  function agent(card: TeamHost, id: string): TeamActor {
    const published = card.agents.find((a) => a.id === id);
    if (!published) throw new Error(`Unknown or unpublished agent: ${card.id}/${id}`);
    return { address: `${card.id}/${id}`, name: published.name, owner: card.owner };
  }
  function actor(peer: TeamPeer, agentId?: string, installation?: string): TeamActor {
    const card = host(peer.id);
    if (!installation || installation !== card.installation)
      throw new Error("Host installation mismatch; sync before acting.");
    return agentId === undefined ? person(card.owner) : agent(card, agentId);
  }
  function addresses() {
    const targets = new Map<string, string | null>();
    for (const p of people) targets.set(`person:${p.id}`, null);
    for (const peer of peers) {
      for (const a of host(peer.id).agents) targets.set(`${peer.id}/${a.id}`, peer.id);
    }
    return targets;
  }
  return { host, actor, publish, addresses, connected };
}

// Normalize message payloads so a broadcast does not persist one artifact per member.
const deliveryRows = `SELECT d.record, m.record AS message, d.wake FROM deliveries d LEFT JOIN messages m ON m.id=d.message`;
function readDelivery(row: Record<string, unknown>): TeamDelivery {
  const value: TeamDelivery = JSON.parse(String(row.record));
  if (row.message) value.message = { ...JSON.parse(String(row.message)), wake: Boolean(row.wake) };
  return value;
}
function acknowledge(db: DatabaseSync, host: string, ack: TeamAck) {
  const row = db.prepare("SELECT record FROM deliveries WHERE id=? AND host=?").get(ack.id, host);
  if (!row) throw new Error("Unknown delivery for this host.");
  const delivery: TeamDelivery = JSON.parse(String(row.record));
  if (delivery.status !== "queued") return; // response to an earlier sync may have been lost
  if (ack.error) {
    delivery.status = "failed";
    delivery.error = ack.error;
  } else {
    if (delivery.start) {
      if (!ack.created?.startsWith(`${host}/`) || ack.created.length === host.length + 1)
        throw new Error("Expected created agent on this host.");
      delivery.created = ack.created;
    }
    delivery.status = "delivered";
  }
  db.prepare("UPDATE deliveries SET record=? WHERE id=?").run(JSON.stringify(delivery), ack.id);
}

function record<T>(row: Record<string, unknown>): T {
  return JSON.parse(String(row.record));
}
function taskById(db: DatabaseSync, id: string) {
  const task = db.prepare("SELECT record FROM tasks WHERE id=?").get(id);
  if (!task) throw new Error("Unknown shared task.");
  return record<TeamTask>(task);
}
function replyTo(db: DatabaseSync, id: string, actor: TeamActor) {
  const row = db.prepare("SELECT record FROM messages WHERE id=?").get(id);
  if (!row) throw new Error("Unknown team request.");
  const message = record<TeamMessage>(row);
  if (message.request !== actor.address) throw new Error("Only the named responder can answer a team request.");
  if (message.answeredBy) throw new Error("Team request already answered.");
  return message;
}

const receiptRows = `SELECT d.record, d.message, d.wake FROM deliveries d`;
function readReceipt(row: Record<string, unknown>): TeamReceipt {
  const receipt = record<TeamReceipt>(row);
  if (row.message) receipt.message = { id: String(row.message), wake: Boolean(row.wake) };
  return receipt;
}

// Keep recent context bounded without losing outstanding work or the result of an
// uncertain creation. Exact lookups and task threads are independent of that window.
function history(db: DatabaseSync, lookup: TeamLookup) {
  const { message, delivery, task } = lookup;
  if ([message, delivery, task].filter(Boolean).length > 1) throw new Error("Specify at most one team lookup.");
  if (delivery) {
    const deliveries = db.prepare(`${receiptRows} WHERE d.id=?`).all(delivery).map(readReceipt);
    const messages = db
      .prepare("SELECT record FROM messages WHERE id=(SELECT message FROM deliveries WHERE id=?)")
      .all(delivery)
      .map(record<TeamMessage>);
    return { messages, deliveries };
  }
  if (message) {
    const deliveries = db.prepare(`${receiptRows} WHERE d.message=? ORDER BY d.rowid`).all(message).map(readReceipt);
    const messages = db
      .prepare("SELECT record FROM messages WHERE id=?")
      .all(message)
      .map(record<TeamMessage>);
    return { messages, deliveries };
  }
  if (task) {
    const deliveries = db
      .prepare(`${receiptRows} JOIN messages m ON m.id=d.message WHERE m.record->>'task'=? ORDER BY d.rowid`)
      .all(task)
      .map(readReceipt);
    const messages = db
      .prepare(`SELECT record FROM messages WHERE record->>'task'=? ORDER BY rowid`)
      .all(task)
      .map(record<TeamMessage>);
    return { messages, deliveries };
  }
  const messages = db
    .prepare(`SELECT record FROM messages WHERE rowid IN (
 SELECT rowid FROM (SELECT rowid FROM messages ORDER BY rowid DESC LIMIT 100)
 UNION SELECT rowid FROM messages WHERE record->>'request' IS NOT NULL AND record->>'answeredBy' IS NULL
 ) ORDER BY rowid`)
    .all()
    .map(record<TeamMessage>);
  const deliveries = db
    .prepare(`${receiptRows} WHERE d.rowid IN (
 SELECT rowid FROM (SELECT rowid FROM deliveries ORDER BY rowid DESC LIMIT 100)
 UNION SELECT rowid FROM deliveries WHERE record->>'status'='queued'
 UNION SELECT rowid FROM deliveries WHERE record->>'start' IS NOT NULL
 ) ORDER BY d.rowid`)
    .all()
    .map(readReceipt);
  return { messages, deliveries };
}

export function openTeamStore(dir: string, peers: TeamPeer[], people: Person[]) {
  const db = openDatabase(dir);
  const directory = registry(db, peers, people);
  try {
    for (const peer of peers) directory.host(peer.id);
  } catch (error) {
    db.close();
    throw error;
  }
  function sync(peer: TeamPeer, publication: TeamPublication, acks: TeamAck[]): TeamDelivery[] {
    const queue = transaction(db, () => {
      directory.publish(peer, publication);
      for (const ack of acks) acknowledge(db, peer.id, ack);
      return db
        .prepare(`${deliveryRows} WHERE d.host=? AND d.record->>'status'='queued' ORDER BY d.rowid LIMIT 20`)
        .all(peer.id)
        .map(readDelivery);
    });
    directory.connected.add(peer.id);
    return queue;
  }
  function enqueue(host: string, delivery: TeamDelivery, message?: string, wake?: boolean) {
    db.prepare("INSERT INTO deliveries VALUES (?,?,?,?,?)").run(
      delivery.id,
      host,
      JSON.stringify(delivery),
      message ?? null,
      wake === undefined ? null : Number(wake),
    );
  }
  function send(actor: TeamActor, request: Extract<TeamRequest, { kind: "send" }>): TeamResult {
    const answered = request.answers ? replyTo(db, request.answers, actor) : undefined;
    const task = request.task ?? answered?.task;
    const addresses = directory.addresses();
    const { message, wake, skipped } = routeTeamMessage(
      actor,
      request,
      task ? taskById(db, task) : undefined,
      answered,
      addresses,
    );
    db.prepare("INSERT INTO messages VALUES (?,?)").run(message.id, JSON.stringify(message));
    if (answered)
      db.prepare("UPDATE messages SET record=? WHERE id=?").run(
        JSON.stringify({ ...answered, answeredBy: message.id }),
        answered.id,
      );
    let queued = 0;
    for (const target of message.to) {
      const host = addresses.get(target);
      if (!host) continue;
      enqueue(host, { id: randomUUID(), from: actor, target, status: "queued" }, message.id, wake(target));
      queued++;
    }
    const note = skipped ? ` Skipped ${skipped} no longer published task members.` : "";
    return { id: message.id, text: `Recorded team message ${message.id}; ${queued} agent deliveries queued.${note}` };
  }
  function apply(actor: TeamActor, request: TeamRequest): TeamResult {
    switch (request.kind) {
      case "send":
        return send(actor, request);
      case "start": {
        const host = directory.host(request.host);
        if (actor.owner !== host.owner || !host.allowStart) throw new Error("Remote start not permitted on this host.");
        const { kind: _kind, host: target, id: _key, ...start } = request;
        const id = randomUUID();
        enqueue(target, { id, from: actor, target, status: "queued", start });
        return { id, text: `Start queued on ${target}; check delivery ${id} for the created address or failure.` };
      }
      case "task": {
        const task: TeamTask = {
          id: randomUUID(),
          title: request.title,
          body: request.body ?? "",
          members: [actor.address],
          closed: false,
          revision: 1,
        };
        db.prepare("INSERT INTO tasks VALUES (?,?)").run(task.id, JSON.stringify(task));
        return { id: task.id, text: `Created shared task ${task.id} at revision 1.` };
      }
      default: {
        const task = editTeamTask(taskById(db, request.task), actor, request);
        db.prepare("UPDATE tasks SET record=? WHERE id=?").run(JSON.stringify(task), task.id);
        return { id: task.id, text: `Shared task ${task.id} at revision ${task.revision}.` };
      }
    }
  }
  function act(actor: TeamActor, request: TeamRequest): TeamResult {
    return transaction(db, () => {
      const prior = db
        .prepare("SELECT command,result FROM commands WHERE actor=? AND key=?")
        .get(actor.address, request.id);
      const command = JSON.stringify(request);
      if (prior) {
        if (!isDeepStrictEqual(JSON.parse(String(prior.command)), JSON.parse(command)))
          throw new Error("Team command ID already used for different input.");
        return JSON.parse(String(prior.result));
      }
      const result = apply(actor, request);
      db.prepare("INSERT INTO commands VALUES (?,?,?,?)").run(
        actor.address,
        request.id,
        command,
        JSON.stringify(result),
      );
      return result;
    });
  }
  function snapshot(viewer: TeamActor, lookup: TeamLookup = {}): TeamSnapshot {
    return {
      viewer,
      people: people.map(({ id, name }) => ({ id, name })),
      hosts: peers.map((peer) => directory.host(peer.id)),
      tasks: db
        .prepare("SELECT record FROM tasks ORDER BY rowid")
        .all()
        .map(record<TeamTask>),
      ...history(db, lookup),
    };
  }
  return { close: () => db.close(), sync, snapshot, act, actor: directory.actor };
}
