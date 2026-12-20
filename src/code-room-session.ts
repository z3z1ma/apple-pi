import { createHash, randomUUID } from "node:crypto";
import { directoryIdentity } from "./base-directory.ts";
import { codebaseFile, saveCodebaseFile } from "./codebase-files.ts";
import type { RoomSync, RoomView } from "./core/code-room.ts";
import type { Peer } from "./core/network.ts";
import { codeLimit } from "./core/shared-edit.ts";
import { SharedEdit } from "./shared-edit.ts";
import { refuse } from "./server-http.ts";

export const samePeer = (a: Peer, b: Peer) =>
  a.id === b.id && a.owner === b.owner && a.user === b.user && a.host === b.host;
export type FilePin = { path: string; identity: string; revision: string; root: string };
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

// Only a local owner can introduce a disk path. RPCs select existing in-memory
// documents by exact key and cannot open files, update bases or save to disk.
export class CodeSession {
  readonly id = randomUUID();
  readonly host: Peer;
  readonly seed: FilePin;
  readonly stateDir: string;
  readonly invited = new Map<string, { peer: Peer; access: string; since: Map<string, number> }>();
  readonly documents = new Map<string, Document>();
  readonly members = new Map<string, Member>();
  touched = Date.now();
  constructor(host: Peer, seed: FilePin, stateDir: string) {
    this.host = host;
    this.seed = seed;
    this.stateDir = stateDir;
    this.add(seed);
  }
  entry() {
    return {
      host: this.host,
      id: this.id,
      title: this.seed.path,
      root: this.seed.root,
      invited: Array.from(this.invited.values(), (i) => i.peer),
    };
  }
  add({ path, root, identity, revision }: FilePin) {
    if (this.documents.size >= 16 || this.documents.has(path))
      return refuse(409, "Already shared or session full (16 files).");
    if (this.seed.root !== root || this.seed.identity !== identity || directoryIdentity(root) !== identity)
      return refuse(409, "Project directory changed.");
    const file = codebaseFile(root, this.stateDir, path);
    if (file.revision !== revision) return refuse(409, "File changed. Refresh it before sharing.");
    const endings = new Set(file.text.match(/\r\n|\r|\n/g));
    if (endings.size > 1) return refuse(409, "Convert mixed line endings before sharing.");
    const base = file.text.replace(/\r\n?/g, "\n");
    if (base.length > codeLimit) return refuse(413, "Shared files are limited to 128K UTF-16 units.");
    this.documents.set(path, {
      editor: new SharedEdit(base, codeLimit),
      revision,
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
  invite(peer: Peer, access: string) {
    // History may contain deleted source from before this invitation.
    const since = new Map(Array.from(this.documents, ([path, d]) => [path, d.editor.revision] as const));
    this.invited.set(peer.id, { peer, access, since });
  }
  revoke(peer: Peer) {
    const invitation = this.invited.get(peer.id);
    if (!invitation || !samePeer(invitation.peer, peer)) return;
    this.invited.delete(peer.id);
    for (const [key, m] of this.members) if (samePeer(m.from, peer)) this.remove(key);
    return invitation.access;
  }
  leave(from: Peer, tab: string) {
    this.remove(token(from, tab));
  }
  authorize(from: Peer, access?: string) {
    if (samePeer(from, this.host)) return;
    const grant = this.invited.get(from.id);
    if (!grant || grant.access !== access || !samePeer(from, grant.peer)) throw new Error("Session unavailable.");
    return grant;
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
      const editor = this.documents.get(path)!.editor;
      const cursor = editor.snapshot(editor.revision).selections[key];
      const line = cursor ? editor.text.slice(0, cursor.head).split("\n").length : 0;
      return { key, name, peer: from.id, agent, color, path, line, viewport };
    });
  }
  document(from: Peer, body: RoomSync) {
    const grant = this.authorize(from, body.access);
    const path = body.path ?? this.seed.path;
    if (body.update && body.update.revision < (grant?.since.get(path) ?? 0)) throw new Error("Invalid revision.");
    const editor = this.documents.get(path)?.editor;
    if (!editor) throw new Error("Unknown shared file.");
    checkAgent(body, editor);
    return { editor, path };
  }
  sync(from: Peer, body: RoomSync): RoomView {
    const { editor, path } = this.document(from, body);
    const now = Date.now();
    for (const [key, m] of this.members) if (m.expires <= now) this.remove(key);
    const member = this.join(from, body, path);
    if (body.update) editor.apply(member.key, body.update);
    if (member.path !== path) this.documents.get(member.path)?.editor.remove(member.key);
    member.path = path;
    member.viewport = body.viewport;
    member.expires = now + (body.agent ? 60000 : 20000);
    this.touched = now;
    return this.view(member.key, path, editor, body);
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
    return { key, members: this.roster(), files, path, draft };
  }
}

function checkAgent(body: RoomSync, editor: SharedEdit) {
  if (body.agent && body.update?.change && body.update.revision !== editor.revision) throw new Error("Draft changed.");
}
