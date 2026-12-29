import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { z } from "zod";
import { suppliedPatch } from "../../apps/components/git-patch.ts";
import type { PatchSelection, TextAttachment } from "../../core/page-api.d.ts";
import type { PanelProps } from "./app-panel.tsx";
import AttachmentPanel, { textAttachment } from "./attachment-panel.tsx";
import { SuppliedPatch } from "./git-patch.tsx";
import "./git-panel.css";

// Only supplied data. The path-based GitPatch and local Git operations are
// deliberately not part of the request vocabulary of this dialog.
const patchRequest = suppliedPatch.extend({
  title: z.string().optional(),
  review: z.boolean().optional(),
  attachment: textAttachment.optional(),
});

function excerpt(header: TextAttachment, part: TextAttachment) {
  const prefix = header.name.slice(0, -4).slice(0, 50);
  const suffix = part.name.replace(/[^a-zA-Z0-9_.-]+/g, "-").slice(-64) || "patch";
  return { name: `${prefix}-${suffix}.txt`, text: `${header.text}\n\n${part.text}` };
}

export default function PatchPanel({ request, scope, close, stage }: PanelProps) {
  const [offer, setOffer] = useState<TextAttachment>();
  const [attached, setAttached] = useState(0);
  const [patch] = useState(() => patchRequest.safeParse(request).data);
  const header = patch?.attachment;
  const dialog = useRef<HTMLDialogElement>(null);
  const result = useRef<PatchSelection | undefined>(undefined);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLElement>(".rv-diff")?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  function select(range: PatchSelection) {
    if (!dialog.current?.open) return;
    result.current = range;
    dialog.current.close();
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="app-git-panel"
      data-patch=""
      aria-label="Supplied patch"
      onKeyDown={(event) => event.stopPropagation()}
      onClose={(event) => {
        if (event.target === event.currentTarget && !event.currentTarget.open) close(result.current);
      }}
    >
      <header>
        <strong>Supplied patch</strong>
        <span className="git-ellipsis" dir="auto" title={patch?.title}>
          {patch?.title}
        </span>
        {attached > 0 && <small role="status">{attached} attached</small>}
        <button className="btn small" type="button" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </header>
      {patch ? (
        <SuppliedPatch
          attach={stage && header ? (part) => setOffer(excerpt(header, part)) : undefined}
          props={patch}
          scope={scope}
          select={patch.review ? select : undefined}
        />
      ) : (
        <p role="alert">The app supplied an invalid patch.</p>
      )}
      {offer && (
        <AttachmentPanel
          request={offer}
          stage={stage}
          close={(added) => {
            if (added) setAttached((count) => count + 1);
            setOffer(undefined);
          }}
        />
      )}
    </dialog>,
    document.body,
  );
}
