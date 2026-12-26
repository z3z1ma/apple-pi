import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import type { CanvasRef } from "../core/canvas.ts";
import { AgentPicker } from "./agent-picker.tsx";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { prepareChatDraft, writeTo } from "./composer.tsx";
import { composerAnchor, releaseComposer } from "./composer-anchor.tsx";
import { uploadDraftFile } from "./composer-attachments.tsx";
import { Live } from "./facts.ts";
import { paneGeneration } from "./pane.ts";
import { go, paths } from "./route.ts";
import { useViewRoot } from "./view-root.ts";
import "./canvas-chat.css";

type Props = {
  reference: CanvasRef;
  title: string;
  png: Blob;
  state: HostState;
  close: () => void;
};

function caption({ id, revision, box, ids }: CanvasRef) {
  const path = paths.canvas(id, revision, box, ids);
  return `[Canvas ${ids?.length ? "selection" : "region"} · revision ${revision}](${path}) · JSON: \`apple-pi controls canvas\``;
}

function destinationError(live: boolean, picked: string, agent: TrajectoryInfo | undefined) {
  if (!live) return "Reconnect to attach.";
  if (picked && picked !== "new" && !agent) return "That agent is unavailable. Choose another chat.";
  return "";
}

export function CanvasChat({ reference, title, png, state, close }: Props) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  const live = useContext(Live);
  const root = useViewRoot();
  const [picked, pick] = useState(() => composerAnchor()?.id ?? "");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const agent = state.trajectories.find((t) => t.id === picked);
  const blocked = destinationError(live, picked, agent);
  const current = useRef(agent);
  useLayoutEffect(() => {
    current.current = agent;
  }, [agent]);
  const count = reference.ids?.length;
  useLayoutEffect(() => {
    const url = URL.createObjectURL(png);
    preview.current!.src = url;
    dialog.current!.showModal();
    return () => URL.revokeObjectURL(url);
  }, [png]);

  async function attach() {
    const generation = paneGeneration();
    setBusy(true);
    fail("");
    try {
      const draft = prepareChatDraft(agent, root);
      const file = new File([png], `canvas-v${reference.revision}.png`, { type: "image/png" });
      const attachment = await uploadDraftFile(file, draft.attached);
      if (!dialog.current?.open) return;
      if (generation !== paneGeneration()) throw new Error("The active pane changed. Try again.");
      if (agent && current.current?.name !== agent.name) throw new Error("The chat changed. Choose it again.");
      draft.append(attachment, caption(reference));
      dialog.current.close();
      if (agent) writeTo(agent.name);
      else {
        releaseComposer();
        go(`${paths.home}?compose=new`);
      }
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  function choose(id: string) {
    pick(id);
    fail("");
  }
  return (
    <dialog
      ref={dialog}
      className="canvas-chat"
      aria-labelledby={heading}
      onClose={close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="form">
        <h2 id={heading}>Attach to chat</h2>
        <figure>
          <img
            style={{ aspectRatio: `${reference.box.w} / ${reference.box.h}` }}
            ref={preview}
            alt="Canvas snapshot to attach"
          />
          <figcaption>
            <bdi title={title}>{title}</bdi>
            <span>
              {count ? `${count} selected` : "Region"} · v{reference.revision}
            </span>
          </figcaption>
        </figure>
        <AgentPicker
          state={state}
          roster
          selected={picked}
          label="Choose a chat"
          placeholder={picked === "new" ? "New agent" : "Choose a chat…"}
          onSelect={choose}
          onNew={() => choose("new")}
          disabled={busy}
        />
        <div className="canvas-chat-note">
          Adds the PNG and a link to this revision. You can edit the draft before sending.
        </div>
        {(blocked || error) && <div role="alert">{blocked || error}</div>}
        <div className="row">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={busy || !picked || !!blocked} onClick={attach}>
            {busy ? "Adding…" : "Add to draft"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
