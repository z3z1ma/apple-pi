import { useLayoutEffect } from "react";
import type { DragEvent } from "react";
import { showRefusal, type TrajectoryInfo } from "./api.ts";
import { addDraftFiles } from "./composer-attachments.tsx";
import { networkPeer } from "./network-scope.ts";
import { networkFrame } from "./pane.ts";
import { go, paths, place } from "./route.ts";

// Files stay in memory in the owner tab until that exact peer and immutable
// trajectory have mounted. Never upload to the shell, a split or a new target.
type DropShell = Window & { takeAgentFiles?: (peer: string, id: string) => File[] | undefined };
function selected(address: string) {
  const here = place();
  return here.view === "network" && here.address === address;
}
function queue(peer: string, id: string, files: File[]) {
  const address = `${peer}/${id}`;
  const shell = window as DropShell;
  if (shell.takeAgentFiles) return showRefusal("Wait for the previous file drop to open.");
  function clear() {
    clearTimeout(timer);
    removeEventListener("route", cancel);
    removeEventListener("popstate", cancel);
    delete shell.takeAgentFiles;
  }
  function cancel() {
    if (!selected(address)) clear();
  }
  const timer = setTimeout(() => {
    clear();
    showRefusal(`Could not attach files on ${peer}. Check the connection and try again.`);
  }, 15000);
  shell.takeAgentFiles = (machine, agent) => {
    if (machine !== peer || agent !== id || !selected(address)) return;
    clear();
    return files;
  };
  addEventListener("route", cancel);
  addEventListener("popstate", cancel);
  go(paths.remote(address));
  document
    .querySelector<HTMLIFrameElement>("main.main .network-window:not([hidden]) iframe")
    ?.dispatchEvent(new Event("agent-files"));
}
export function useNetworkDrop(agent: TrajectoryInfo | undefined, connected: boolean) {
  useLayoutEffect(() => {
    const frame = window.frameElement;
    if (!agent || !networkFrame || !networkPeer || !connected || !frame || frame.hasAttribute("data-network-split"))
      return;
    const peer = networkPeer;
    function receive() {
      const files = (window.parent as DropShell).takeAgentFiles?.(peer, agent!.id);
      if (!files) return;
      const form = document.querySelector("form.composer");
      if (!form || form.matches("[aria-busy=true]"))
        return showRefusal("The composer is busy. Drop files again after sending.");
      form.querySelector("textarea")?.focus();
      void addDraftFiles(`agent:${agent!.name}`, files);
    }
    frame.addEventListener("agent-files", receive);
    receive();
    return () => frame.removeEventListener("agent-files", receive);
  }, [agent, connected]);
}
export function networkDrop(peer: string, id: string, enabled: boolean) {
  return {
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = enabled ? "copy" : "none";
      if (enabled) event.currentTarget.dataset.fileDrop = "true";
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null))
        delete event.currentTarget.dataset.fileDrop;
    },
    onDrop(event: DragEvent<HTMLElement>) {
      delete event.currentTarget.dataset.fileDrop;
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      if (enabled && event.dataTransfer.files.length) queue(peer, id, Array.from(event.dataTransfer.files));
    },
  };
}
