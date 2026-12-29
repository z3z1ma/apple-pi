import { useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { z } from "zod";
import { AgentPickerResults } from "../agent-picker.tsx";
import { Live } from "../facts.ts";
import type { PanelProps } from "./app-panel.tsx";
import { Workspace } from "./host.tsx";
import "./agent-panel.css";

const agentRequest = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  selected: z.uuid().optional(),
});

export default function AgentPanel({ request, close }: PanelProps) {
  const [input] = useState(() => agentRequest.safeParse(request).data);
  const { state } = useContext(Workspace);
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector("input")?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="app-agent-picker"
      aria-label="Choose an agent"
      onKeyDown={(event) => event.stopPropagation()}
      onClose={({ currentTarget }) => {
        if (currentTarget.open) return;
        // Resolve against the current roster, never an app-supplied identity.
        const agent = state?.trajectories.find((a) => !a.sideThread && a.id === currentTarget.returnValue);
        close(live && agent ? { id: agent.id, name: agent.name } : undefined);
      }}
    >
      <header>
        <div>
          <h2>Choose an agent</h2>
          {input && <bdi>{input.label}</bdi>}
        </div>
        <button className="btn" type="button" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
      </header>
      {!input ? (
        <p role="alert">Invalid agent picker request.</p>
      ) : !live || !state ? (
        <p role="status">{live ? "Waiting for agents…" : "Host disconnected"}</p>
      ) : (
        <AgentPickerResults
          roster
          state={state}
          label={input.label}
          selected={input.selected ?? ""}
          onSelect={(id) => dialog.current?.close(id)}
        />
      )}
    </dialog>,
    document.body,
  );
}
