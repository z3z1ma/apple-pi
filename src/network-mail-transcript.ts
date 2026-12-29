import { audiences, effectiveRule } from "./network-access.ts";
import type { Attachment } from "./core/attachments.ts";
import type { Peer } from "./core/network.ts";
import type { DatabaseSync } from "node:sqlite";
import type { AssistantMessage, TextContent, ToolCall } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { StoredEntry } from "./browser-contract.ts";
import type { Store } from "./store.ts";

const pageBytes = 16 * 1024 * 1024;

const publicCandidate = `(role IN ('assistant','toolResult') OR (type = 'custom_message' AND source IN ('human','peer')))`;

// A shared viewport cannot reveal even the sequence of an inherited entry:
// two members of a fork may have different grants on its ancestors.
export function publicSequence(db: DatabaseSync) {
  const row = db.prepare(`SELECT entry FROM entries WHERE trajectory_id=? AND seq=? AND ${publicCandidate}`);
  return (id: string, seq: number) => {
    const value = row.get(id, seq);
    return !!value && !!publicEntry(JSON.parse(String(value.entry)));
  };
}

// Only publish activity a reader could see. Never use an inherited entry,
// hidden host event or reasoning-only turn as evidence about a shared agent.
export function publicActivity(db: DatabaseSync) {
  // Directory subscriptions can refresh several times per second. Entries are
  // append-only; keep just a committed cursor and the last public timestamp,
  // never a payload or a grant. The caller rechecks visibility on every read.
  const seen = new Map<string, { seq: number; at: string | undefined }>();
  const latest = db.prepare("SELECT max(seq) AS seq FROM entries WHERE trajectory_id=?");
  const recent = db.prepare(
    `SELECT entry FROM entries WHERE trajectory_id=? AND seq>? AND seq<=? AND ${publicCandidate} ORDER BY seq DESC`,
  );
  function scan(id: string, after: number, through: number, fallback: string | undefined) {
    for (const row of recent.iterate(id, after, through)) {
      const entry = publicEntry(JSON.parse(String(row.entry)));
      if (entry) return entry.timestamp;
    }
    return fallback;
  }
  return (id: string) => {
    const seq = latest.get(id)!.seq as number | null;
    if (seq === null) return;
    const prior = seen.get(id);
    if (prior?.seq === seq) return prior.at;
    const at = scan(id, prior?.seq ?? -1, seq, prior?.at);
    if (!db.isTransaction) {
      if (!prior && seen.size >= 8192) seen.delete(seen.keys().next().value!);
      seen.set(id, { seq, at });
    }
    return at;
  };
}

// A fork's lineage partitions the transcript into disjoint sequence ranges. Walk
// these in cursor order so SQLite never has to sort or buffer the entry blobs.
export function transcriptReader(db: DatabaseSync) {
  // Only a publication recorded with the message, in this installation,
  // authorizes a copy. Neither SDK details nor a guessed upload ID is a grant.
  const published = db.prepare(`SELECT p.advisor, a.id, a.name, a.mimeType, a.size
    FROM deliveries d JOIN network_chat_publications p ON p.message_id=d.message_id
    JOIN messages m ON m.id=d.message_id LEFT JOIN json_each(m.attachments) f
    LEFT JOIN attachments a ON a.id=f.value
    WHERE d.trajectory_id=? AND d.entry_id=? AND p.scope=? ORDER BY f.key`);
  function withCopies(entry: SessionEntry, agent: string, scope: string) {
    if (entry.type !== "custom_message") return entry;
    const rows = published.all(agent, entry.id, scope) as unknown as (Attachment & { advisor: string | null })[];
    if (!rows.length) return entry;
    const files = rows.flatMap(({ id, name, mimeType, size }) => (id ? [{ id, name, mimeType, size }] : []));
    const advisor = rows[0]!.advisor;
    return {
      ...entry,
      details: {
        ...(entry.details as object),
        ...(files.length && { sharedAttachments: files }),
        ...(advisor && { advisor }),
      },
    };
  }
  return function* (
    id: string,
    scope: string,
    owned: boolean,
    after?: number,
    before?: number,
    peer?: Peer,
  ): Generator<StoredEntry> {
    const direction = after === undefined ? "DESC" : "ASC";
    const ranges = db
      .prepare(`SELECT ancestor_id, coalesce(through_seq, ?5) AS last_seq FROM lineage
      JOIN trajectories t ON t.id=ancestor_id
      LEFT JOIN network_access a ON a.rowid=(${effectiveRule("ancestor_id")})
      WHERE trajectory_id = ?2 AND (?6 OR (a.visibility IN ('read','write') AND t.retired_at IS NULL))
      ORDER BY last_seq ${direction}`)
      .all(scope, id, ...audiences(peer), Number.MAX_SAFE_INTEGER, Number(owned));
    const rows = db.prepare(`SELECT seq, source, stack_version_id, entry FROM entries
      WHERE trajectory_id = ? AND seq > ? AND seq <= ?
      AND (? OR ${publicCandidate})
      ORDER BY seq ${direction}`);
    const end = before === undefined ? Number.MAX_SAFE_INTEGER : before - 1;
    for (const { ancestor_id, last_seq } of ranges) {
      for (const row of rows.iterate(ancestor_id!, after ?? -1, Math.min(end, Number(last_seq)), Number(owned))) {
        const raw: SessionEntry = JSON.parse(String(row.entry));
        const entry = owned ? raw : publicEntry(raw);
        if (!entry) continue;
        yield {
          seq: Number(row.seq),
          source: row.source as StoredEntry["source"],
          stack_version_id: owned ? Number(row.stack_version_id) : 0,
          entry: owned ? entry : withCopies(entry, String(ancestor_id), scope),
        };
      }
    }
  };
}

function publicAssistant(message: AssistantMessage): AssistantMessage | undefined {
  const content: (TextContent | ToolCall)[] = [];
  for (const block of message.content) {
    if (block.type === "text") content.push({ type: "text", text: block.text });
    if (block.type === "toolCall")
      content.push({ type: "toolCall", id: block.id, name: block.name, arguments: block.arguments });
  }
  if (!content.length) return;
  // Keep the SDK shape without disclosing provider identity, usage, diagnostics
  // or signatures (including signatures carried by otherwise public blocks).
  return {
    role: "assistant",
    content,
    timestamp: message.timestamp,
    api: "",
    provider: "",
    model: "",
    stopReason: content.some((b) => b.type === "toolCall") ? "toolUse" : "stop",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

function publicDelivery(entry: Extract<SessionEntry, { type: "custom_message" }>): SessionEntry | undefined {
  const { customType, content } = entry;
  if (customType !== "human" && customType !== "peer") return;
  // attachmentDeliveryContent puts the message first. Subsequent blocks
  // include even non-image attachments' local paths and retrieval metadata.
  const first = typeof content === "string" ? content : content[0]?.type === "text" ? content[0].text : undefined;
  if (!first) return;
  const { sender, networkOwner } = (entry.details as { sender?: unknown; networkOwner?: unknown } | undefined) ?? {};
  return {
    id: entry.id,
    timestamp: entry.timestamp,
    parentId: null,
    type: "custom_message",
    customType,
    content: first,
    display: true,
    ...(typeof sender === "string"
      ? { details: { sender, ...(typeof networkOwner === "string" && { networkOwner }) } }
      : {}),
  };
}

function publicEntry(entry: SessionEntry): SessionEntry | undefined {
  const base = { id: entry.id, timestamp: entry.timestamp, parentId: null };
  if (entry.type === "custom_message") return publicDelivery(entry);
  if (entry.type !== "message") return;
  if (entry.message.role === "assistant") {
    const message = publicAssistant(entry.message);
    if (message) return { ...base, type: "message", message };
  }
  if (entry.message.role === "toolResult") {
    const { toolCallId, toolName, isError, timestamp } = entry.message;
    const content = entry.message.content
      .filter((b) => b.type === "text")
      .map(({ text }): TextContent => ({ type: "text", text }));
    if (content.length)
      return {
        ...base,
        type: "message",
        message: { role: "toolResult", toolCallId, toolName, isError, timestamp, content },
      };
  }
  return undefined;
}

function oversized({ seq, entry }: StoredEntry): StoredEntry {
  return {
    seq,
    source: "note",
    stack_version_id: 0,
    entry: {
      type: "custom_message",
      id: entry.id,
      timestamp: entry.timestamp,
      parentId: null,
      customType: "note",
      display: true,
      content: "Entry exceeds the network transcript size limit. Open it on the original host.",
    },
  };
}

export function readTranscript(
  store: Store,
  id: string,
  scope: string,
  owned: boolean,
  after?: number,
  before?: number,
  peer?: Peer,
): StoredEntry[] {
  const page: StoredEntry[] = [];
  let bytes = 2;
  for (const item of store.networkTranscript(id, scope, owned, after, before, peer)) {
    bytes += Buffer.byteLength(JSON.stringify(item)) + Number(page.length > 0);
    if (bytes > pageBytes) {
      // Preserve a cursor even for an individual entry larger than one page.
      if (!page.length) page.push(oversized(item));
      break;
    }
    page.push(item);
    if (page.length === 50) break;
  }
  return after === undefined ? page.reverse() : page;
}
