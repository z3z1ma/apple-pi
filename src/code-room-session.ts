import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import { directoryIdentity } from "./base-directory.ts";
import { codebaseFile, saveCodebaseFile } from "./codebase-files.ts";
import {
  roomChatCapacity,
  type FilePin,
  type RoomMessage,
  type RoomPost,
  roomPageSize,
  roomCapacity,
  type RoomSync,
  type RoomView,
} from "./core/code-room.ts";
import type { Peer } from "./core/network.ts";
import { codeLimit } from "./core/shared-edit.ts";
import { SharedEdit } from "./shared-edit.ts";
import { refuse } from "./server-http.ts";

export const samePeer = (a: Peer, b: Peer) =>
  a.id === b.id && a.owner === b.owner && a.user === b.user && a.host === b.host;
type Invitation = { peer: Peer; access: string; chatSince: number; since: Map<string, number> };
type Seed = { root: string; identity: string; path?: string; revision?: string };
type Document = { editor: SharedEdit; revision: string; base: string; ending: string };
type Member = {
  viewport?: RoomSync["viewport"];
  key: string;
  from: Peer;
  name: string;
  agent: boolean;
  path: string;
  color: string;
  expires: number;
};
const colors = ["#087fa5", "#bc5291", "#248555", "#b26510", "#8356d6", "#c74c4c", "#12877f", "#5476db"];
const token = (peer: Peer, tab: string) => `${peer.id}:${tab}`;

// Only the owner selects scope: explicit pins or an immutable set of Git names.
// Guests may open those names, but never update bases or save to disk.
export class CodeSession {
  readonly id = randomUUID();
  readonly host: Peer;
  readonly seed: Seed;
  readonly title: string;
  publicAccess = false;
  announced = new WeakSet<Peer>();
  readonly visitors = new Map<string, Invitation>();
  readonly stateDir: string;
  readonly invited = new Map<string, Invitation>();
  readonly documents = new Map<string, Document>();
  readonly members = new Map<string, Member>();
  readonly tracked: ReadonlySet<string> | undefined;
  private catalog?: { needle: string; matches: string[] };
  readonly nextRevision = new Map<string, number>();
  private readonly chat = new Map<string, RoomMessage>();
  private lastMessage = 0;
  touched = Date.now();
  constructor(host: Peer, seed: Seed, stateDir: string, tracked?: ReadonlySet<string>) {
    this.host = host;
    this.seed = seed;
    this.stateDir = stateDir;
    this.tracked = tracked;
    this.title = seed.path ?? (basename(seed.root) || "Repository");
    if (!seed.path && tracked) return;
    if (!seed.path) throw new Error("Choose a file to share.");
    if (tracked && !tracked.has(seed.path)) refuse(409, "Start repository sharing from a tracked, regular file.");
    this.open(seed.path, seed.revision);
  }
  entry() {
    return {
      host: this.host,
      id: this.id,
      title: this.title,
      ...(this.publicAccess && { open: true }),
      root: this.seed.root,
      ...(this.tracked && { repository: true }),
      invited: Array.from(this.invited.values(), (i) => i.peer),
    };
  }
  add({ path, root, identity, revision }: FilePin) {
    if (this.tracked) return refuse(409, "Repository scope is fixed at session start.");
    if (this.documents.size >= 16 || this.documents.has(path))
      return refuse(409, "Already shared or session full (16 files).");
    if (this.seed.root !== root || this.seed.identity !== identity) return refuse(409, "Project directory changed.");
    this.open(path, revision);
  }
  browse({ query, offset }: NonNullable<RoomSync["browse"]>) {
    if (!this.tracked) return refuse(409, "Only selected files are shared.");
    const needle = query.toLowerCase();
    // The tree loads successive 100-path pages. Reuse one ordered result
    // across pages; tracked scope is immutable for the session lifetime.
    if (this.catalog?.needle !== needle) {
      const matches: string[] = [];
      for (const path of this.tracked) if (!needle || path.toLowerCase().includes(needle)) matches.push(path);
      this.catalog = { needle, matches };
    }
    const { matches } = this.catalog;
    return { paths: matches.slice(offset, offset + roomPageSize), total: matches.length };
  }
  // Browsing shouldn't exhaust the room. Never evict a dirty or active draft,
  // and never reuse revision numbers: a sleeping client may retry an old edit.
  private makeSpace() {
    if (this.documents.size < roomCapacity) return;
    const keep = new Set(Array.from(this.members.values(), (m) => m.path));
    if (this.seed.path) keep.add(this.seed.path);
    for (const [path, doc] of this.documents) {
      if (keep.has(path) || doc.base !== doc.editor.text) continue;
      this.nextRevision.set(path, doc.editor.revision + 1);
      this.documents.delete(path);
      return;
    }
    return refuse(409, "Session full. Save a draft before opening another file.");
  }
  private open(path: string, revision?: string) {
    const { root, identity } = this.seed;
    if (directoryIdentity(root) !== identity) return refuse(409, "Project directory changed.");
    const file = codebaseFile(root, this.stateDir, path);
    if (revision !== undefined && file.revision !== revision)
      return refuse(409, "File changed. Refresh it before sharing.");
    const endings = new Set(file.text.match(/\r\n|\r|\n/g));
    if (endings.size > 1) return refuse(409, "Convert mixed line endings before sharing.");
    const base = file.text.replace(/\r\n?/g, "\n");
    if (base.length > codeLimit) return refuse(413, "Shared files are limited to 128K UTF-16 units.");
    this.makeSpace();
    this.documents.set(path, {
      editor: new SharedEdit(base, codeLimit, this.nextRevision.get(path)),
      revision: file.revision,
      base,
      ending: [...endings][0] ?? "\n",
    });
  }
  baseline(path: string) {
    return this.documents.get(path)?.base ?? refuse(404, "Unknown file.");
  }
  save(path: string, revision: number) {
    const doc = this.documents.get(path);
    if (!doc || doc.editor.revision !== revision) return refuse(409, "Shared draft changed. Review it before saving.");
    if (directoryIdentity(this.seed.root) !== this.seed.identity) return refuse(409, "Project directory changed.");
    const text = doc.editor.text.replaceAll("\n", doc.ending);
    const result = saveCodebaseFile(this.seed.root, this.stateDir, { path, text, revision: doc.revision });
    if (!result.ok) return refuse(409, "Disk changed. Draft kept here. Copy it and reconcile in Codebase.");
    doc.revision = result.revision;
    doc.base = doc.editor.text;
  }
  remove(key: string) {
    const m = this.members.get(key);
    if (!m) return;
    this.documents.get(m.path)?.editor.remove(m.key);
    this.members.delete(key);
  }
  // A retained explicit grant outlives public access. A network visitor gets
  // a separate ticket pinned to the identity on the authenticated channel.
  ticket(live: Peer) {
    const visitor = this.visitors.get(live.id);
    if (visitor && !samePeer(visitor.peer, live)) this.revoke(visitor.peer, this.visitors);
    const direct = this.invited.get(live.id);
    if (direct && samePeer(direct.peer, live)) return direct.access;
    if (!this.publicAccess) return;
    if (!this.visitors.has(live.id)) this.invite(live, randomUUID(), this.visitors);
    return this.visitors.get(live.id)!.access;
  }
  invite(peer: Peer, access: string, grants = this.invited) {
    // History may contain deleted source from before this invitation.
    const since = new Map(Array.from(this.documents, ([path, d]) => [path, d.editor.revision] as const));
    grants.set(peer.id, { peer, access, since, chatSince: this.lastMessage });
  }
  revoke(peer: Peer, grants = this.invited) {
    const invitation = grants.get(peer.id);
    if (!invitation || !samePeer(invitation.peer, peer)) return;
    grants.delete(peer.id);
    for (const [key, m] of this.members) if (samePeer(m.from, peer)) this.remove(key);
    return invitation.access;
  }
  leave(from: Peer, tab: string) {
    this.remove(token(from, tab));
  }
  authorize(from: Peer, access?: string) {
    if (samePeer(from, this.host)) return;
    const grant = this.visitors.get(from.id) ?? this.invited.get(from.id);
    if (!grant || grant.access !== access || !samePeer(from, grant.peer)) throw new Error("Session unavailable.");
    return grant;
  }
  private attachment(member: Member, { path, line }: RoomPost) {
    if (path === undefined && line === undefined) return {};
    if (!path || !line || path !== member.path) throw new Error("Select a line in the shared file.");
    const draft = this.documents.get(path);
    if (!draft || line > draft.editor.text.split("\n").length) throw new Error("Unknown line.");
    return { path, line };
  }
  post(from: Peer, body: RoomPost) {
    this.authorize(from, body.access);
    const member = this.members.get(token(from, body.tab));
    const time = Date.now();
    if (!member || member.agent || member.expires <= time) throw new Error("Join the session first.");
    // Retries are scoped to this tab and ticket, not the caller's nonce alone.
    const nonce = `${member.key}:${body.nonce}`;
    const previous = this.chat.get(nonce);
    if (previous) return previous;
    const attachment = this.attachment(member, body);
    const message = {
      id: ++this.lastMessage,
      time,
      key: member.key,
      name: from.owner,
      peer: from.id,
      color: member.color,
      text: body.text,
      ...attachment,
    };
    this.chat.set(nonce, message);
    if (this.chat.size > roomChatCapacity) this.chat.delete(this.chat.keys().next().value!);
    this.touched = time;
    return message;
  }
  private messages(body: RoomSync, grant?: Invitation) {
    if (body.agent || body.chatAfter === undefined) return {};
    const after = Math.max(body.chatAfter, grant?.chatSince ?? 0);
    if (after >= this.lastMessage) return {};
    return { chat: [...this.chat.values()].filter((m) => m.id > after) };
  }
  join(from: Peer, body: RoomSync, path: string): Member {
    const key = token(from, body.tab);
    const existing = this.members.get(key);
    if (existing) return existing;
    if (this.members.size >= 48) throw new Error("Session full.");
    const used = new Set(Array.from(this.members.values(), (m) => m.color));
    const member = {
      // Stable across presence expiry, so retries of acknowledged edits still deduplicate.
      key: createHash("sha256")
        .update(JSON.stringify([this.id, key, body.access]))
        .digest("hex"),
      from,
      name: body.agent ? `${body.agent} · ${from.owner}` : from.owner,
      agent: !!body.agent,
      path,
      color: colors.find((c) => !used.has(c)) ?? colors[this.members.size % colors.length]!,
      expires: 0,
    };
    this.members.set(key, member);
    return member;
  }
  roster() {
    return Array.from(this.members.values(), ({ key, name, color, path, agent, from, viewport }) => {
      const editor = this.documents.get(path)?.editor;
      const line = editor?.selectionLine(key) ?? 0;
      return { key, name, peer: from.id, agent, color, path, line, viewport };
    });
  }
  private editor(path: string) {
    if (!this.documents.has(path) && this.tracked?.has(path)) this.open(path);
    const editor = this.documents.get(path)?.editor;
    if (!editor) throw new Error("Unknown shared file.");
    return editor;
  }
  private location(from: Peer, body: RoomSync) {
    const current = body.browse ? this.members.get(token(from, body.tab))?.path : undefined;
    return body.path ?? current ?? this.seed.path ?? "";
  }
  document(from: Peer, body: RoomSync) {
    const grant = this.authorize(from, body.access);
    const path = this.location(from, body);
    if (!path) {
      if (body.update) throw new Error("Choose a shared file first.");
      return { editor: new SharedEdit(), path, grant };
    }
    if (body.update && body.update.revision < (grant?.since.get(path) ?? 0)) throw new Error("Invalid revision.");
    if (body.browse && !this.tracked) throw new Error("Only selected files are shared.");
    const editor = this.editor(path);
    checkAgent(body, editor);
    return { editor, path, grant };
  }
  sync(from: Peer, body: RoomSync): RoomView {
    const now = Date.now();
    for (const [key, m] of this.members) if (m.expires <= now) this.remove(key);
    const { editor, path, grant } = this.document(from, body);
    const member = this.join(from, body, path);
    if (body.update) editor.apply(member.key, body.update);
    if (member.path !== path) this.documents.get(member.path)?.editor.remove(member.key);
    member.path = path;
    member.viewport = body.viewport;
    member.expires = now + (body.agent ? 60000 : 20000);
    this.touched = now;
    return { ...this.view(member.key, path, editor, body), ...this.messages(body, grant) };
  }
  view(key: string, path: string, editor: SharedEdit, body: RoomSync) {
    const files = Array.from(this.documents, ([path, d]) => ({
      path,
      revision: d.editor.revision,
      saved: d.base === d.editor.text,
    }));
    const draft = editor.snapshot(body.update?.revision ?? editor.revision);
    // On an unchanged poll the browser already owns the base. No source bytes on idle ticks.
    if (body.update?.revision === editor.revision && !body.agent) draft.text = "";
    return {
      key,
      members: this.roster(),
      files,
      path,
      draft,
      ...(body.browse && { catalog: this.browse(body.browse) }),
    };
  }
}

function checkAgent(body: RoomSync, editor: SharedEdit) {
  if (body.agent && body.update?.change && body.update.revision !== editor.revision) throw new Error("Draft changed.");
}
