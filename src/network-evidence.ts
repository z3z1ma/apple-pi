import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { z } from "zod";
import { decodeAttachment, type AttachmentInput } from "./attachments.ts";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_TOTAL_ATTACHMENT_BYTES } from "./core/attachments.ts";
import { readable, type Peer } from "./core/network.ts";
import { readTranscript } from "./network-mail-transcript.ts";
import type { RemoteSend } from "./peer-send.ts";
import { parseReference } from "./references.ts";
import type { Store } from "./store.ts";

const citation = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\p{Cc}]+$/u);
const snapshot = z.strictObject({
  name: z.string().max(255),
  mimeType: z.string().max(127),
  data: z.string().max(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4),
});
export const evidenceFields = {
  refs: z.array(citation).max(32).optional(),
  attachments: z.array(snapshot).max(MAX_ATTACHMENTS).optional(),
};
export const evidenceQuery = z.strictObject({ kind: z.literal("evidence"), ref: citation });
const hidden = "Evidence unavailable. Check its revision and sharing, or send an explicit attachment.";

function parseEvidence(written: string) {
  const { ref, kind, key, revision, fragment } = parseReference(citation.parse(written));
  const suffix = fragment === null ? "" : `#${fragment}`;
  if (kind === "file" && revision && /^sha256:[0-9a-f]{64}$/.test(revision)) {
    const file = /^([\w-]{0,64})(\/.+)$/.exec(key);
    if (file) return { kind, host: file[1]!, path: file[2]!, revision, suffix, ref } as const;
  }
  if (kind === "entry" && revision === null) {
    const entry = /^(?:([\w-]{1,64})\/)?([^/\s]+)\/([^/\s]+)$/.exec(key);
    if (entry) return { kind, host: entry[1] ?? "", agent: entry[2]!, id: entry[3]!, suffix, ref } as const;
  }
  return recordRef(kind, key, revision, suffix, ref);
}

function recordRef(kind: string, key: string, revision: string | null, suffix: string, ref: string) {
  const match = /^(?:([\w-]{1,64})\/)?([1-9]\d*)$/.exec(key);
  if (match && (kind === "run" || kind === "observation" || kind === "task")) {
    const id = match[2]!;
    if (!Number.isSafeInteger(Number(id))) throw new Error(hidden);
    if (revision !== null && !(kind === "task" && /^[1-9]\d*$/.test(revision))) throw new Error(hidden);
    return { kind, host: match[1] ?? "", id, revision, suffix, ref } as const;
  }
  throw new Error(
    "Expected entry:[host/]agent/id, file:[host]/path@sha256:<hex>, run:[host/]id, observation:[host/]id or task:[host/]id@completionId.",
  );
}
type Evidence = ReturnType<typeof parseEvidence>;
type FileRef = Extract<Evidence, { kind: "file" }>;
function verify(bytes: Buffer, revision: string) {
  if (`sha256:${createHash("sha256").update(bytes).digest("hex")}` !== revision)
    throw new Error("File does not match its SHA-256 revision.");
}

// Bound reads even if a file grows while being read. Never follow the final
// symlink, block on a FIFO or accept anything but the cited revision.
function fileBytes({ path, revision }: FileRef) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_ATTACHMENT_BYTES) throw new Error("Expected a regular file up to 10 MiB.");
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) break;
      offset += n;
    }
    if (offset !== stat.size) throw new Error("File changed while reading.");
    const result = bytes.subarray(0, offset);
    verify(result, revision);
    return result;
  } finally {
    closeSync(fd);
  }
}
function copyFile(file: FileRef): AttachmentInput {
  return { name: basename(file.path), mimeType: "application/octet-stream", data: fileBytes(file).toString("base64") };
}
function copyAttachment(store: Store, host: string, id: string): AttachmentInput {
  if (id.startsWith("file:")) {
    const file = parseEvidence(id);
    if (file.kind !== "file" || (file.host && file.host !== host) || file.suffix)
      throw new Error("Attach only a complete local file revision.");
    return copyFile(file);
  }
  const attachment = store.attachment(id);
  if (!attachment) throw new Error(`Unknown attachment: ${id}`);
  const { name, mimeType, bytes } = attachment;
  return { name, mimeType, data: bytes.toString("base64") };
}
function snapshots(store: Store, host: string, ids: string[]) {
  if (ids.length > MAX_ATTACHMENTS || new Set(ids).size !== ids.length)
    throw new Error("Use at most eight distinct attachments.");
  let size = 0;
  return ids.map((id) => {
    const copy = copyAttachment(store, host, id);
    size += decodeAttachment(copy).size;
    if (size > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error("Attachments exceed 20 MiB in total.");
    return copy;
  });
}

// Authorization is evaluated both when reserving a citation and when
// serving it. A record never authorizes a read of any refs nested inside it.
function reader(store: Store, self: Peer, scope: string, binding: string | null) {
  const peer = binding === null ? self : (JSON.parse(binding) as Peer);
  const owned = peer.owner === self.owner;
  function visible(id: string) {
    const agent = store.trajectoryById(id);
    return (
      agent && id !== "workspace" && !agent.retired_at && (owned || readable(store.network.access(scope, id, peer)))
    );
  }
  function entryAt(item: Extract<Evidence, { kind: "entry" }>) {
    const owner = store.entryOwner(`${item.agent}/${item.id}`);
    if (!owner || !visible(owner.id)) throw new Error(hidden);
    const entries = readTranscript(store, owner.id, scope, owned, owner.seq - 1, owner.seq + 1, peer);
    if (entries[0]?.entry.id !== item.id) throw new Error(hidden);
    return { owner, entries };
  }
  function recordAt(item: Exclude<Evidence, FileRef | { kind: "entry" }>) {
    if (item.kind === "task") {
      // Only immutable closure records, never the working task directory.
      if (!owned) throw new Error(hidden);
      const closure = store
        .taskCompletions(Number(item.id))
        .find((c) => item.revision === null || c.id === item.revision);
      if (!closure) throw new Error(hidden);
      return closure;
    }
    if (item.kind === "run") {
      const author = store.networkEvidence.runAuthor(item.id);
      if (!author || (!owned && !visible(author))) throw new Error(hidden);
      const run = store.runCompletions(author, 1, { runId: item.id })[0];
      if (!run) throw new Error(hidden);
      return run;
    }
    return observationAt(Number(item.id));
  }
  function observationAt(key: number) {
    const observation = store.observations(undefined, key)[0];
    if (!observation) throw new Error(hidden);
    if (owned) return observation;
    const { id, body, subject, refs, author_id, created_at } = observation;
    if (!author_id || !visible(author_id)) throw new Error(hidden);
    return { id, body, subject, refs, author_id, created_at };
  }
  return { owned, visible, entryAt, recordAt };
}

type Outbound = RemoteSend & { id: string; binding: string; scope: string };
function qualify(store: Store, self: Peer, input: Outbound, written: string) {
  if (/^https?:\/\/\S+$/i.test(written)) return written;
  const item = parseEvidence(written);
  // Forwarding a reference never delegates access to the original source.
  if (item.host && item.host !== self.id) {
    if (item.kind === "task" && !item.revision) throw new Error("Forward an exact task completion.");
    return item.ref;
  }
  const access = reader(store, self, input.scope, input.binding);
  if (item.kind === "entry") {
    const { owner } = access.entryAt(item);
    return `entry:${self.id}/${owner.id}/${item.id}${item.suffix}`;
  }
  if (!input.actor || !access.visible(input.actor.id)) throw new Error(hidden);
  const ref = pin(item, self.id, access);
  store.networkEvidence.cite(input.id, ref);
  return ref;
}
function pin(item: Exclude<Evidence, { kind: "entry" }>, host: string, access: ReturnType<typeof reader>) {
  if (item.kind === "file") {
    fileBytes(item);
    return `file:${host}${item.path}@${item.revision}${item.suffix}`;
  }
  const record = access.recordAt(item);
  return `${item.kind}:${host}/${item.id}${item.kind === "task" ? `@${record.id}` : ""}${item.suffix}`;
}

// Called in the same transaction as the outbound reservation. Retransmission
// uses the queued bytes, not a second read of a mutable file.
export function prepareEvidence(store: Store, self: Peer, input: Outbound) {
  const refs = evidenceFields.refs.parse(input.refs);
  return {
    ...(refs?.length && { refs: refs.map((ref) => qualify(store, self, input, ref)) }),
    ...(input.attachments?.length && { attachments: snapshots(store, self.id, input.attachments) }),
  };
}

interface Delivery {
  target: string;
  wake: boolean;
  attachments?: AttachmentInput[] | undefined;
  refs?: string[] | undefined;
}
// Call only after replay and recipient checks, inside the receipt transaction.
// Re-key every copy locally. Incoming names, IDs and references never select a
// local file; evidence is inert until an authorized reader requests it.
export function recordNetworkMessage(store: Store, body: string, mail: Delivery) {
  const refs = mail.refs ?? [];
  const citations = refs.map((written) => {
    if (!/^https?:\/\/\S+$/i.test(written)) {
      const item = parseEvidence(written);
      if (!item.host || (item.kind === "task" && !item.revision)) throw new Error(hidden);
    }
    return { ...parseReference(written), agent: null };
  });
  const ids = mail.attachments?.map((item) => store.putAttachment(item).id);
  return store.acceptMessage(
    {
      send_id: null,
      sender_id: null,
      task_id: null,
      kind: "note",
      body,
      is_request: false,
      responder_id: null,
      answers: null,
      refs: refs.length ? JSON.stringify(refs) : null,
      attachments: ids?.length ? JSON.stringify(ids) : null,
    },
    [{ trajectory_id: mail.target, reason: "to", wake: mail.wake }],
    citations,
  );
}

export function serveEvidence(store: Store, self: Peer, scope: string, peer: string | null, ref: string) {
  const item = parseEvidence(ref);
  if (item.host !== self.id) throw new Error(hidden);
  const access = reader(store, self, scope, peer);
  if (item.kind === "entry") return access.entryAt(item).entries;
  // Files always require an exact peer grant over the network, even for
  // another host of the same owner. null denotes in-process reads only.
  if (peer !== null && (item.kind === "file" || !access.owned)) {
    const senders = store.networkEvidence.senders(scope, peer, item.ref);
    if (!senders.some(access.visible)) throw new Error(hidden);
  }
  if (item.kind === "file") return copyFile(item);
  return access.recordAt(item);
}

function recordResult(item: Exclude<Evidence, FileRef | { kind: "entry" }>, result: unknown) {
  const schema =
    item.kind === "task"
      ? z.looseObject({
          task: z.literal(Number(item.id)),
          id: item.revision ? z.literal(item.revision) : z.string().regex(/^[1-9]\d*$/),
        })
      : z.looseObject({ id: z.literal(item.kind === "run" ? item.id : Number(item.id)) });
  const record = schema.parse(result);
  const revision = item.kind === "task" ? `@${record.id}` : "";
  const ref = `${item.kind}:${item.host}/${item.id}${revision}${item.suffix}`;
  return { ref, record, text: JSON.stringify({ ref, record }) };
}

async function resolvedRef(
  store: Store,
  self: string,
  written: string,
  resolve: (peer: string, name: string) => Promise<string>,
) {
  const parsed = parseEvidence(written);
  if (parsed.kind === "entry") {
    const host = parsed.host || self;
    const agent =
      host === self ? store.entryOwner(`${parsed.agent}/${parsed.id}`)?.id : await resolve(host, parsed.agent);
    if (!agent) throw new Error(hidden);
    return parseEvidence(`entry:${host}/${agent}/${parsed.id}${parsed.suffix}`);
  }
  const prefix = parsed.kind === "file" ? self : `${self}/`;
  return parsed.host ? parsed : parseEvidence(parsed.ref.replace(":", `:${prefix}`));
}

export async function fetchEvidence(
  store: Store,
  self: string,
  written: string,
  resolve: (peer: string, name: string) => Promise<string>,
  request: (peer: string, body: z.infer<typeof evidenceQuery>) => Promise<unknown>,
  preview: (rows: unknown) => { text: string },
) {
  const item = await resolvedRef(store, self, written, resolve);
  const result = await request(item.host, { kind: "evidence", ref: item.ref });
  if (item.kind === "entry") {
    z.tuple([z.object({ entry: z.object({ id: z.literal(item.id) }) })]).parse(result);
    return { ref: item.ref, ...preview(result) };
  }
  if (item.kind !== "file") return recordResult(item, result);
  const copy = snapshot.parse(result);
  verify(decodeAttachment(copy).bytes, item.revision);
  const attachment = store.putAttachment(copy);
  const text = `Verified ${item.revision}. Retrieve ${attachment.size} bytes via GET $APPLE_PI_URL/api/attachments/${attachment.id} with Authorization: Bearer $APPLE_PI_TOKEN.`;
  return { ref: item.ref, attachment, text };
}
