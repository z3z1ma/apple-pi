import { createHash } from "node:crypto";
import { z } from "zod";
import type { NetworkDecision, Peer } from "./core/network.ts";
import type { ElicitationSpec } from "./core/elicitation.ts";
import { readable } from "./core/network.ts";
import { MAX_TOTAL_ATTACHMENT_BYTES } from "./core/attachments.ts";
import { evidenceFields, snapshot, snapshots } from "./network-evidence.ts";
import { reviewedAdvisor } from "./network-perspectives.ts";
import { advisorName, parseDecisions, parseContribution, publicSpec, sharedAdvice } from "./core/network-decisions.ts";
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
// Browser callers select local uploaded IDs and reviewed, private responses. On
// the wire only the approved bytes and credit cross, never local handles.
const post = sharedAdvice.omit({ consultation: true }).extend({
  attachments: evidenceFields.attachments,
  advisor: advisorName.optional(),
});
const download = z.strictObject({ id: z.uuid(), contribution: z.int().positive(), attachment: z.uuid() });
type Published = z.infer<typeof post>;
const unavailable = "This shared decision is unavailable or changed. Refresh before contributing.";
export function networkDecisions(
  store: Store,
  scope: string,
  access: Access,
  network: () => Network,
  changed: () => void,
) {
  function publish(from: Peer, advice: Published) {
    const { id, key } = advice;
    if (!access.canRead(from, id) || !access.canWrite(from, id)) throw new Error(unavailable);
    const peer = JSON.stringify(publicPeer(from));
    const digest = createHash("sha256").update(JSON.stringify(advice)).digest("hex");
    const entry = store.rooms.publish(scope, peer, key, digest, () => record(from, advice));
    changed();
    return entry;
  }
  function record(from: Peer, advice: Published) {
    const { id, decision, revision, body, answer, replyTo, advisor } = advice;
    // The conversation may also have private contributions. Check scope before
    // the ordinary room write verifies the exact parent decision and revision.
    if (store.elicitations.owner(decision) !== id) throw new Error(unavailable);
    if (replyTo && !store.rooms.sharedContribution(scope, id, replyTo)) throw new Error(unavailable);
    const author = { kind: "person" as const, id: `network:${from.id}`, name: `${from.owner} · ${from.id}` };
    const entry = store.rooms.contribute(decision, revision, author, {
      body,
      ...(answer && { answer }),
      ...(replyTo && { replyTo }),
    });
    return { ...entry, ...(advisor && { advisor }), ...copies(advice) };
  }
  function copies(advice: Published) {
    if (!advice.attachments?.length) return {};
    const attachments = advice.attachments.map((file) => store.putAttachment(file));
    if (attachments.reduce((sum, item) => sum + item.size, 0) > MAX_TOTAL_ATTACHMENT_BYTES)
      throw new Error(unavailable);
    return { attachments };
  }
  function prepare(peer: Peer, input: Advice) {
    const { consultation, attachments, ...advice } = input;
    const { id, body, decision, revision, answer } = advice;
    return post.parse({
      ...advice,
      ...(consultation && {
        advisor: reviewedAdvisor(store, scope, peer, id, consultation, body, decision, revision, answer),
      }),
      ...(attachments && { attachments: snapshots(store, network().self.id, attachments) }),
    });
  }
  function readCopy(from: Peer, { id, contribution, attachment }: z.infer<typeof download>) {
    if (!access.canRead(from, id)) throw new Error(unavailable);
    const entry = store.rooms.sharedContribution(scope, id, contribution);
    if (!entry?.attachments?.some((file) => file.id === attachment)) throw new Error(unavailable);
    return snapshots(store, network().self.id, [attachment])[0]!;
  }
  async function request(peer: string, body: string | Published | z.infer<typeof download>) {
    let result = "";
    for await (const chunk of network().request(peer, { kind: "decisions", body }, AbortSignal.timeout(20000))) {
      result += chunk;
      if (result.length > limit) throw new Error("Decision response too large.");
    }
    return JSON.parse(result) as unknown;
  }
  return {
    scope,
    receive(from: Peer, input: unknown) {
      try {
        if (typeof input === "string") {
          if (!access.canRead(from, input)) throw new Error(unavailable);
          return cards(store, scope, input);
        }
        const read = download.safeParse(input);
        return read.success ? readCopy(from, read.data) : publish(from, post.parse(input));
      } catch {
        throw new Error(unavailable);
      }
    },
    async list(peer: string, id: string) {
      return parseDecisions(await request(peer, id));
    },
    async attachment(peer: string, id: string, contribution: number, attachment: string) {
      return snapshot.parse(await request(peer, { id, contribution, attachment }));
    },
    async contribute(peer: string, advice: Advice) {
      const destination = network()
        .peers()
        .find((p) => p.id === peer);
      if (!destination) throw new Error(unavailable);
      return parseContribution(await request(peer, prepare(destination, advice)));
    },
    reply(advice: Advice) {
      if (!advice.replyTo || advice.consultation) throw new Error(unavailable);
      const shared =
        readable(store.network.access(scope, advice.id)) ||
        store.network.exceptions(scope).some((rule) => rule.agent === advice.id && readable(rule.visibility));
      if (!shared) throw new Error(unavailable);
      const { self } = network();
      return publish(self, prepare(self, advice));
    },
  };
}
