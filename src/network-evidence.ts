import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { z } from "zod";
import { decodeAttachment, type AttachmentInput } from "./attachments.ts";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_TOTAL_ATTACHMENT_BYTES } from "./core/attachments.ts";
import type { Peer } from "./core/network.ts";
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
  if (kind === "entry" && !revision) {
    const entry = /^(?:([\w-]{1,64})\/)?([^/\s]+)\/([^/\s]+)$/.exec(key);
    if (entry) return { kind, host: entry[1] ?? "", agent: entry[2]!, id: entry[3]!, suffix, ref } as const;
  }
  throw new Error("Use entry:[host/]agent/id or file:[host]/absolute/path@sha256:<hex>.");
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

function visible(store: Store, scope: string, owned: boolean, id: string) {
  const agent = store.trajectoryById(id);
  return agent && id !== "workspace" && !agent.retired_at && (owned || store.network.access(scope, id) !== "private");
}
function entryAt(store: Store, scope: string, owned: boolean, item: Extract<Evidence, { kind: "entry" }>) {
  const owner = store.entryOwner(`${item.agent}/${item.id}`);
  if (!owner || !visible(store, scope, owned, owner.id)) throw new Error(hidden);
  const entries = readTranscript(store, owner.id, scope, owned, owner.seq - 1, owner.seq + 1);
  if (entries[0]?.entry.id !== item.id) throw new Error(hidden);
  return { owner, entries };
}

type Outbound = RemoteSend & { id: string; binding: string; scope: string };
function qualify(store: Store, self: Peer, input: Outbound, written: string) {
  if (/^https?:\/\/\S+$/i.test(written)) return written;
  const item = parseEvidence(written);
  // Forwarding a reference never delegates access to the original source.
  if (item.host && item.host !== self.id) return item.ref;
  const owned = (JSON.parse(input.binding) as Peer).owner === self.owner;
  if (item.kind === "entry") {
    const { owner } = entryAt(store, input.scope, owned, item);
    return `entry:${self.id}/${owner.id}/${item.id}${item.suffix}`;
  }
  if (!input.actor || !visible(store, input.scope, owned, input.actor.id)) throw new Error(hidden);
  fileBytes(item);
  const ref = `file:${self.id}${item.path}@${item.revision}${item.suffix}`;
  store.networkEvidence.cite(input.id, ref);
  return ref;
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
    if (!/^https?:\/\/\S+$/i.test(written) && !parseEvidence(written).host) throw new Error(hidden);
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

export function serveEvidence(store: Store, self: Peer, scope: string, peer: string, ref: string) {
  const item = parseEvidence(ref);
  if (item.host !== self.id) throw new Error(hidden);
  const owned = self.owner === (JSON.parse(peer) as Peer).owner;
  if (item.kind === "entry") return entryAt(store, scope, owned, item).entries;
  const senders = store.networkEvidence.senders(scope, peer, item.ref);
  if (!senders.some((id) => visible(store, scope, owned, id))) throw new Error(hidden);
  return copyFile(item);
}

export async function fetchEvidence(
  store: Store,
  written: string,
  request: (peer: string, body: z.infer<typeof evidenceQuery>) => Promise<unknown>,
  preview: (rows: unknown) => { text: string },
) {
  const item = parseEvidence(written);
  if (!item.host) throw new Error("Use a host-qualified reference as delivered.");
  const result = await request(item.host, { kind: "evidence", ref: item.ref });
  if (item.kind === "entry") {
    z.tuple([z.object({ entry: z.object({ id: z.literal(item.id) }) })]).parse(result);
    return preview(result);
  }
  const copy = snapshot.parse(result);
  verify(decodeAttachment(copy).bytes, item.revision);
  const attachment = store.putAttachment(copy);
  const text = `Verified ${item.revision}. Retrieve ${attachment.size} bytes via GET $APPLE_PI_URL/api/attachments/${attachment.id} with Authorization: Bearer $APPLE_PI_TOKEN.`;
  return { attachment, text };
}
