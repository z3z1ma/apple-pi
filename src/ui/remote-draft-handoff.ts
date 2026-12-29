import { useLayoutEffect } from "react";
import type { NetworkDirectory } from "../core/network.ts";
import { showRefusal } from "./api.ts";
import { localOwner } from "./identity.ts";
import type { Destination } from "./network-api.ts";
import { pane } from "./pane.ts";
import { useDirectory } from "./remote-directory.tsx";
import { openSplit, paths } from "./route.ts";

export const remoteMessageLimit = 16384;

// A reviewed copy is for one visit to one writable collaborator chat. Keep
// it out of URLs, storage and event payloads until its composer accepts it.
type Shell = Window & { takeChatDraft?: (target: string | undefined) => string | undefined };
const shell = () => (pane ? window.parent : window) as Shell;
function selected(owner: Window, path: string) {
  return new URLSearchParams(owner.location.search).get("panel") === `route:${path}`;
}
export function chatTarget(directory: NetworkDirectory, to: Destination) {
  const peer = directory.peers.find((p) => p.id === to.peer);
  if (!directory.online || !peer?.online || peer.available === false || peer.owner === directory.self.owner) return;
  const agent = peer.agents.find((a) => a.id === to.id && a.visibility === "write");
  if (agent)
    return JSON.stringify([
      directory.self.id,
      directory.self.owner,
      peer.owner,
      peer.user,
      peer.host,
      peer.id,
      agent.id,
      agent.name,
    ]);
  return;
}

export function openRemoteDraft(directory: NetworkDirectory, to: Destination, message: string) {
  const target = chatTarget(directory, to);
  if (!target || !localOwner()) return showRefusal("Can’t verify write access. Choose the chat again.");
  const owner = shell();
  if (owner.takeChatDraft) return showRefusal("Wait for the previous chat draft to open.");
  const path = paths.remote(`${to.peer}/${to.id}`);
  openSplit(path);
  if (!selected(owner, path)) return showRefusal("Could not open the chat. Try again.");
  function clear() {
    owner.clearTimeout(timer);
    owner.removeEventListener("route", cancel);
    owner.removeEventListener("popstate", clear);
    owner.removeEventListener("pagehide", clear);
    delete owner.takeChatDraft;
  }
  function cancel() {
    if (!selected(owner, path)) clear();
  }
  const timer = owner.setTimeout(() => {
    clear();
    showRefusal("Could not prepare the chat draft. Check the connection and write access.");
  }, 15000);
  owner.takeChatDraft = (recipient) => {
    clear();
    if (recipient === target && selected(owner, path)) return message;
    showRefusal("Chat or sharing settings changed. Choose the chat again.");
    return;
  };
  owner.addEventListener("route", cancel);
  owner.addEventListener("popstate", clear);
  owner.addEventListener("pagehide", clear);
  owner.document.querySelector("#active-side-view > iframe.workspace-pane")?.dispatchEvent(new Event("chat-draft"));
}

export function useRemoteDraftHandoff(
  to: Destination,
  name: string,
  writable: boolean,
  empty: boolean,
  edit: (message: string) => void,
) {
  const { data, error } = useDirectory();
  useLayoutEffect(() => {
    const frame = window.frameElement;
    if (!pane || !localOwner() || !frame) return;
    const owner = shell();
    function receive() {
      const path = paths.remote(`${to.peer}/${to.id}`);
      if (!owner.takeChatDraft || pane?.path !== path || !selected(owner, path)) return;
      const target = writable && data && !error ? chatTarget(data, to) : undefined;
      const text = owner.takeChatDraft(target);
      if (!text) return;
      if (!empty) return showRefusal(`Your draft to ${name} was kept. Finish it before adding a new draft.`);
      edit(text);
    }
    frame.addEventListener("chat-draft", receive);
    receive();
    return () => frame.removeEventListener("chat-draft", receive);
  }, [data, error, to, name, writable, empty, edit]);
}
