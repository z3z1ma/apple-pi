import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import type { AgentSelection, PatchSelection } from "../../core/page-api.d.ts";
import { pane } from "../pane.ts";
import { Contained } from "./host.tsx";
import type { PanelKind } from "./panel.ts";

type PanelResult = string | PatchSelection | AgentSelection | boolean;
export type PanelProps = {
  stage?: ((file: File) => Promise<void>) | undefined;
  request: unknown;
  scope?: string | undefined;
  close: (result?: PanelResult) => void;
};
type Panels = Partial<Record<PanelKind, ComponentType<PanelProps>>>;
let panels: Panels | undefined;
// Register only in the shell. Apps request a panel, never its authenticated connection.
export function providePanels(renderers: Panels) {
  panels = renderers;
}

export function AppPanel({ kind, ...props }: PanelProps & { kind: PanelKind }) {
  const Panel = panels?.[kind];
  const dismiss = (text: string) =>
    createPortal(
      <button type="button" className="btn app-panel-status" onClick={() => props.close()}>
        {text} · Dismiss
      </button>,
      document.body,
    );
  if (!Panel) return dismiss("Open in Apple Pi to interact");
  return (
    <Contained fallback={() => dismiss("Could not open panel")}>
      <Panel {...props} />
    </Contained>
  );
}

// Native close may restore only the workspace frame. Focus the app before
// replying so its trigger can regain focus even after user activation expires.
export function restoreAppFrame(frame: Element | null) {
  if (!(frame instanceof HTMLIFrameElement) || !frame.isConnected) return;
  frame.focus({ preventScroll: true });
  frame.contentWindow?.focus();
}

// While a native surface is up, keep the original request fixed. App messages
// can neither replace the selection nor close or submit the host's dialog.
export function useFramePanel(scope?: string, capture?: () => PanelProps["stage"]) {
  const current = useRef<PanelProps | null>(null);
  const [panel, setPanel] = useState<(PanelProps & { kind: PanelKind }) | null>(null);
  function show(using: boolean, kind: unknown, request: unknown, reply: PanelProps["close"]) {
    if (
      !using ||
      (kind !== "git" && kind !== "terminal" && kind !== "patch" && kind !== "attachment" && kind !== "agent") ||
      current.current ||
      !navigator.userActivation.isActive
    )
      return reply();
    const trigger = document.activeElement;
    function close(result?: PanelResult) {
      if (current.current?.close !== close) return;
      current.current = null;
      setPanel(null);
      if (kind === "patch" || kind === "attachment" || kind === "agent") restoreAppFrame(trigger);
      reply(result);
    }
    current.current = { request, close };
    setPanel({ kind, scope, request, close, stage: capture?.() });
  }
  const expanded = panel?.kind === "patch" ? pane : undefined;
  useLayoutEffect(() => {
    if (expanded && panel) return expanded.showPatch(panel);
    return undefined;
  }, [panel, expanded]);
  return { show, surface: panel && !expanded && <AppPanel {...panel} /> };
}
