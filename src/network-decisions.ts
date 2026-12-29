import { createHash } from "node:crypto";
import { z } from "zod";
import type { NetworkDecision, Peer } from "./core/network.ts";
import type { ElicitationSpec } from "./core/elicitation.ts";
import { parseDecisions, parseContribution, publicSpec, sharedAdvice } from "./core/network-decisions.ts";
import { publicPeer } from "./network-link.ts";
import type { Network } from "./network-transport.ts";
import type { Store } from "./store.ts";

function questions(spec?: ElicitationSpec) {
  return (spec?.fields ?? []).map((field) =>
    "options" in field ? `${field.label}: ${field.options.map((option) => option.label).join(" / ")}` : field.label,
  );
}

const limit = 16 * 1024 * 1024;
// Newest first within each revision, but return the visible window in conversation order.
function perspectives(store: Store, scope: string, id: number, revision: number) {
  const contributions = [];
  let bytes = 0;
  for (const entry of store.rooms.sharedContributions(scope, id, revision)) {
    bytes += Buffer.byteLength(JSON.stringify(entry));
    if (contributions.length === 100 || bytes > 1024 * 1024)
      return { contributions: contributions.reverse(), moreContributions: true as const };
    contributions.push(entry);
  }
  return { contributions: contributions.reverse() };
}
function* visible(store: Store, scope: string, agent: string): Generator<NetworkDecision> {
  for (const { seq, spec, ...item } of store.rooms.shared(scope, agent)) {
    yield {
      type: "elicitation",
      ...item,
      title: spec.title,
      description: spec.description,
      questions: questions(spec),
      spec: publicSpec(spec),
      ...perspectives(store, scope, item.id, item.revision),
      ...(seq !== null && seq >= 0 && store.network.publicSequence(agent, seq) && { seq }),
    };
  }
  for (const c of store.consultations.active()) {
    if (c.requesterId === agent && !c.dismissed && !c.resolvedAt)
      yield {
        type: "consultation",
        id: c.id,
        title: c.title,
        description: c.description,
        questions: questions(c.elicitation),
      };
  }
}
function cards(store: Store, scope: string, agent: string) {
  let bytes = 2;
  const result = [];
  for (const item of visible(store, scope, agent)) {
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > limit || result.length === 1024) break;
    result.push(item);
  }
  return result;
}
type Access = { canRead: (peer: Peer, id: string) => boolean; canWrite: (peer: Peer, id: string) => boolean };
type Advice = z.infer<typeof sharedAdvice>;
const unavailable = "This shared decision is unavailable or changed. Refresh before contributing.";
export function networkDecisions(
  store: Store,
  scope: string,
  access: Access,
  network: () => Network,
  changed: () => void,
) {
  function handle(from: Peer, input: unknown) {
    if (typeof input === "string") {
      if (!access.canRead(from, input)) throw new Error(unavailable);
      return cards(store, scope, input);
    }
    const advice = sharedAdvice.parse(input);
    const { id, decision, revision, key, body, answer } = advice;
    if (!access.canRead(from, id) || !access.canWrite(from, id)) throw new Error(unavailable);
    const peer = JSON.stringify(publicPeer(from));
    const digest = createHash("sha256").update(JSON.stringify(advice)).digest("hex");
    const author = { kind: "person" as const, id: `network:${from.id}`, name: `${from.owner} · ${from.id}` };
    const entry = store.rooms.publish(scope, peer, key, digest, () => {
      // The decision ID is host-wide. Deny missing, unrelated and private decisions identically.
      if (store.elicitations.owner(decision) !== id) throw new Error(unavailable);
      return store.rooms.contribute(decision, revision, author, { body, ...(answer && { answer }) });
    });
    changed();
    return entry;
  }
  async function request(peer: string, body: string | Advice) {
    let result = "";
    for await (const chunk of network().request(peer, { kind: "decisions", body }, AbortSignal.timeout(10000))) {
      result += chunk;
      if (result.length > limit) throw new Error("Decision response too large.");
    }
    return JSON.parse(result) as unknown;
  }
  return {
    receive(from: Peer, input: unknown) {
      try {
        return handle(from, input);
      } catch {
        throw new Error(unavailable);
      }
    },
    async list(peer: string, id: string) {
      return parseDecisions(await request(peer, id));
    },
    async contribute(peer: string, advice: Advice) {
      return parseContribution(await request(peer, advice));
    },
  };
}
