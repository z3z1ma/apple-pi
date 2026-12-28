import { useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { Contained } from "./host.tsx";
import type { PanelKind } from "./panel.ts";

export type PanelProps = { request: unknown; close: (result?: string) => void };
type Panels = Record<PanelKind, ComponentType<PanelProps>>;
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

// While a native surface is up, keep the original request fixed. App messages
// can neither replace the selection nor close or submit the host's dialog.
export function useFramePanel() {
  const current = useRef<PanelProps | null>(null);
  const [panel, setPanel] = useState<(PanelProps & { kind: PanelKind }) | null>(null);
  function show(using: boolean, kind: unknown, request: unknown, reply: PanelProps["close"]) {
    if (!using || (kind !== "git" && kind !== "terminal") || current.current || !navigator.userActivation.isActive)
      return reply();
    function close(result?: string) {
      if (current.current?.close !== close) return;
      current.current = null;
      setPanel(null);
      reply(result);
    }
    current.current = { request, close };
    setPanel({ kind, request, close });
  }
  return { show, surface: panel && <AppPanel {...panel} /> };
}
