import { useLayoutEffect, type RefObject } from "react";
import type { Anchor, Viewer } from "../core/presence.ts";
import { namedViewer, session } from "./identity.ts";
import { pane } from "./pane.ts";

// Only the primary, currently mounted editor. A split pane has its own document.
let pointer: Anchor = null;
let paint: ((others: Viewer[]) => void) | undefined;
export const codePointer = () => pointer;
export const showPointers = (others: Viewer[]) => paint?.(others);

function mark(root: ShadowRoot, content: string, others: Viewer[]) {
  const lines = new Map<number, string[]>();
  for (const { name, anchor } of others) {
    if (anchor?.kind !== "code" || anchor.content !== content) continue;
    lines.set(anchor.line, [...(lines.get(anchor.line) ?? []), name]);
  }
  for (const [line, people] of lines) {
    const row = root.querySelector<HTMLElement>(`[data-line="${line}"]`);
    if (row) row.dataset.peerCursor = people.join(", ");
  }
}

// The server already scopes the room to one host. Send neither a file path nor raw bytes.
export async function cursorContent(directoryIdentity: string, path: string, revision: string) {
  const input = new TextEncoder().encode(JSON.stringify([directoryIdentity, path, revision]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  return new Uint8Array(digest).toHex();
}

export function useSharedPointer(
  element: RefObject<HTMLElement | null>,
  identity: string | undefined,
  path: string,
  revision: string,
) {
  useLayoutEffect(() => {
    const editor = element.current;
    if (!editor || !identity || pane || !namedViewer() || session()?.person.role !== "owner" || !crypto.subtle) return;
    let content = "";
    void cursorContent(identity, path, revision).then((hash) => {
      content = hash;
    });
    function clear() {
      pointer = null;
    }
    function move(event: PointerEvent) {
      const row = event
        .composedPath()
        .find((node): node is HTMLElement => node instanceof HTMLElement && node.hasAttribute("data-line"));
      const line = Number(row?.dataset.line);
      pointer = content && Number.isSafeInteger(line) && line > 0 ? { kind: "code", content, line } : null;
    }
    paint = (others) => {
      const root = editor.querySelector("diffs-container")?.shadowRoot;
      if (!root) return;
      for (const node of root.querySelectorAll("[data-peer-cursor]")) node.removeAttribute("data-peer-cursor");
      if (content) mark(root, content, others);
    };
    editor.addEventListener("pointermove", move);
    editor.addEventListener("pointerleave", clear);
    editor.addEventListener("scroll", clear, true);
    return () => {
      editor.removeEventListener("pointermove", move);
      editor.removeEventListener("pointerleave", clear);
      editor.removeEventListener("scroll", clear, true);
      clear();
      paint?.([]);
      paint = undefined;
    };
  }, [element, identity, path, revision]);
}
