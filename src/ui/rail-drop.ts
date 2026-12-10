import type { DragEvent } from "react";
import { showRefusal } from "./api.ts";
import { writeTo } from "./composer.tsx";
import { addDraftFiles } from "./composer-attachments.tsx";

// A file drop opens an unsent draft. Text and internal reference drags retain their normal behavior.
export function agentFileDrop(name: string, live: boolean) {
  const files = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  return {
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!files(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = live ? "copy" : "none";
      if (live) event.currentTarget.dataset.fileDrop = "true";
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null))
        delete event.currentTarget.dataset.fileDrop;
    },
    onDrop(event: DragEvent<HTMLElement>) {
      delete event.currentTarget.dataset.fileDrop;
      if (!files(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!live || !event.dataTransfer.files.length) return;
      if (document.querySelector("form.composer[aria-busy]"))
        return showRefusal("Wait for the current message to finish sending.");
      writeTo(name);
      void addDraftFiles(`agent:${name}`, Array.from(event.dataTransfer.files));
    },
  };
}
