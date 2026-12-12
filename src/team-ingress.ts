import { isAbsolute } from "node:path";
import type { TeamAck, TeamActor, TeamDelivery, TeamMessage, TeamPeer } from "./core/team.ts";
import type { Store, Trajectory } from "./store.ts";

interface Ingress {
  store: Store;
  insert: (name: string | undefined, dir: string) => Trajectory;
  added: (name: string) => void;
  changed: () => void;
  deliver: (t: Trajectory) => Promise<void>;
}

function sender(actor: TeamActor) {
  return `${actor.address} (${JSON.stringify(actor.name)}, owner person:${actor.owner})`;
}

function mailText(m: TeamMessage, target: string) {
  const lines = [`Team message ${m.id} from ${sender(m.from)} to ${target}`];
  if (m.task) lines.push(`Shared task ${m.task}`);
  if (m.request === target)
    lines.push(`Request for ${target}; answer via team_send with answers=${JSON.stringify(m.id)}.`);
  else if (m.request) lines.push(`Only ${m.request} can answer this request.`);
  if (m.answers) lines.push(`Answers team message ${m.answers}`);
  if (m.refs?.length) lines.push(`Origin references (not local): ${JSON.stringify(m.refs)}`);
  lines.push("", m.message);
  if (m.artifact) lines.push("", `Published text ${JSON.stringify(m.artifact.name)}:`, m.artifact.text);
  return lines.join("\n");
}

class Refused extends Error {}

function fresh(insert: Ingress["insert"], start: NonNullable<TeamDelivery["start"]>) {
  if (!isAbsolute(start.cwd)) throw new Refused("Remote start requires an absolute directory on this host.");
  try {
    return insert(start.name, start.cwd);
  } catch (error) {
    // A directory/name refusal is a final outcome; a database failure is not an acknowledgment.
    if (!(error instanceof Error) || ("code" in error && String(error.code).startsWith("ERR_SQLITE"))) throw error;
    throw new Refused(error.message);
  }
}

function recipient(store: Store, peer: TeamPeer, target: string, message: TeamMessage, from: TeamActor) {
  if (!target.startsWith(`${peer.id}/`) || !message.to.includes(target) || message.from.address !== from.address)
    throw new Refused("Invalid team delivery target or sender.");
  const t = store.trajectoryById(target.slice(peer.id.length + 1));
  if (!t || t.id === "workspace" || t.retired_at) throw new Refused("Agent is missing or retired.");
  return t;
}

function arrival(host: Ingress, delivery: TeamDelivery, peer: TeamPeer) {
  const { id, target, from, start, message } = delivery;
  if (start) {
    if (message || target !== peer.id || !peer.allowStart || peer.owner !== from.owner)
      throw new Refused("Remote start is not authorized.");
    const agent = fresh(host.insert, start);
    return { agent, text: `Team start ${id} from ${sender(from)}\n\n${start.message}`, wake: true };
  }
  if (!message) throw new Refused("Missing team message.");
  const agent = recipient(host.store, peer, target, message, from);
  const wake = message.wake ?? (from.address.startsWith("person:") || message.request === target || !!message.answers);
  return { agent, text: mailText(message, target), wake };
}

export function createTeamIngress(host: Ingress) {
  const { store } = host;
  return async (delivery: TeamDelivery, peer: TeamPeer, installation: string): Promise<TeamAck> => {
    const { id, from, start } = delivery;
    const prior = store.teamReceipt(id);
    if (prior) return prior;
    const ack: TeamAck = { id };
    let t: Trajectory;
    try {
      t = store.transaction(() => {
        const { agent: target, text, wake } = arrival(host, delivery, peer);
        if (start) ack.created = `${peer.id}/${target.id}`;
        // Facts do not impersonate local humans, release holds or create local reply debts.
        const fact = store.addFact(target.id, text, { wake });
        store.recordTeamReceipt(ack, installation, from.address, fact.id);
        if (wake) store.taskExecution.defer(target.id);
        return target;
      });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const refused = { id, error: error.message };
      store.recordTeamReceipt(refused, installation, from.address, null);
      return refused;
    }
    // Receipt means mailbox acceptance, not successful activation or execution. A crash
    // before dispatch leaves the same deferred wake that admission already recovers.
    if (start) host.added(t.name);
    else host.changed();
    void host.deliver(t).catch(() => {});
    return ack;
  };
}
