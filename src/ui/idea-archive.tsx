import { useContext, useRef, useState } from "react";
import type { IdeaSummary } from "../core/ideas.ts";
import { moveIdea } from "./idea-api.ts";
import { Live } from "./time.tsx";

// Undo is another guarded move, not a reset to a snapshot: it cannot roll back
// an intervening revision, restore or archive by someone else.
export function useArchive(refresh: () => void) {
  const live = useContext(Live);
  const pending = useRef(false);
  const [message, set] = useState<{ text: string; undo?: IdeaSummary; busy?: boolean }>();
  async function move(paper: IdeaSummary) {
    if (!live || pending.current) return;
    pending.current = true;
    set({ text: paper.archived ? "Restoring…" : "Archiving…", busy: true });
    try {
      const { applied, archived, archiveRevision } = await moveIdea(paper);
      if (!applied) set({ text: "Not moved. The paper changed. Review it before trying again." });
      else
        set({
          text: `${archived ? "Archived" : "Restored"} “${paper.title}”`,
          undo: { ...paper, archived, archiveRevision },
        });
    } catch {
      set({ text: "Move not confirmed. Check the library before trying again." });
    } finally {
      pending.current = false;
      refresh();
    }
  }
  const clear = () => {
    if (!pending.current) set(undefined);
  };
  const notice = message && (
    <div className="idea-notice" role="status" data-moved={!!message.undo}>
      <span title={message.text}>{message.text}</span>
      {message.undo && (
        <button className="link" disabled={!live} onClick={() => void move(message.undo!)}>
          Undo
        </button>
      )}
      {!message.busy && (
        <button className="link" onClick={clear}>
          Dismiss
        </button>
      )}
    </div>
  );
  return { move, clear, notice, enabled: live && !message?.busy };
}
