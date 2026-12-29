// One authenticated viewer per document. A split pane inherits the shell's
// viewer; a new launch link always starts a fresh document, including its drafts.
import type { BrowserSession } from "../browser-contract.ts";
import { networkPeer } from "./network-scope.ts";
import { pane } from "./pane.ts";

let viewer = pane?.viewer;
export const session = () => viewer;
export function bindViewer({ person, people, sessionId, cwd }: BrowserSession) {
  viewer = { person, people, sessionId, cwd };
}
// The workspace reading may include local changes. Even an owned peer has its own private reading.
export const localOwner = () => !networkPeer && session()?.person.role === "owner";
// Paired devices also see the solo identity. Android even uses a loopback
// relay. The initiating host enforces its own launch-session check.
export const ownerWindow = () =>
  session()?.person.role === "owner" &&
  location.protocol === "http:" &&
  location.hostname === "127.0.0.1" &&
  !("ApplePiMobile" in (window.top ?? window));
export const connectionOwner = () => (networkPeer ? ownerWindow() : localOwner());
export const forMe = (id: string | null | undefined) => !id || id === viewer?.person.id;
export const personAddress = (id: string) => `person:${id}`;
export const namedViewer = () => Boolean(viewer && viewer.person.id !== "solo");
// Keep existing solo preference/draft keys. The solo id is reserved.
export function personalKey(key: string, peer = networkPeer) {
  const local = namedViewer() ? `apple-pi-person:${encodeURIComponent(viewer!.person.id)}:${key}` : key;
  // Appearance belongs to the whole window, including embedded workspaces.
  return peer &&
    key !== "apple-pi-theme" &&
    key !== "apple-pi-palette" &&
    key !== "apple-pi-chat-background" &&
    key !== "apple-pi-frame-opacity" &&
    key !== "apple-pi-spell-language"
    ? `apple-pi-network:${encodeURIComponent(peer)}:${local}`
    : local;
}
export function recipientLabel(address: string) {
  if (address === "human") return "Anyone";
  if (!address.startsWith("person:")) return address;
  const person = viewer?.people.find((p) => personAddress(p.id) === address);
  return person ? `${person.name} (${address})` : address;
}
export function humanAuthor(record?: { person_id?: string | null; person_name?: string | null } | null) {
  if (!record?.person_id) return "human";
  const name = record.person_name ?? personAddress(record.person_id);
  return record.person_id === "solo" || !record.person_name ? name : `${name} (${personAddress(record.person_id)})`;
}

// Another person's message must not take over a reader's scroll position.
export function myMessage({ source, entry }: import("../browser-contract.ts").StoredEntry) {
  if (source !== "human") return false;
  const id =
    entry.type === "custom_message" ? (entry.details as { person_id?: string } | undefined)?.person_id : undefined;
  return id ? forMe(id) : !namedViewer();
}
