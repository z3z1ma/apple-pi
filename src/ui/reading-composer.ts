import { useEffectEvent, useLayoutEffect, useState } from "react";

const reveal = "reading-composer-reveal";

// Reveal synchronously, before focus() (including a tap that opens the mobile keyboard).
export function revealReadingComposer(field: HTMLTextAreaElement | null) {
  if (field?.form?.hidden) field.form.dispatchEvent(new Event(reveal));
}

export function focusDraft(field: HTMLTextAreaElement | null, options?: FocusOptions) {
  revealReadingComposer(field);
  field?.focus(options);
}

// The draft belongs to the surrounding workspace, not the reading. Leave it mounted
// and restore its ordinary behavior as soon as the reading ends.
export function useReadingComposer() {
  const [hidden, hide] = useState(true);
  useLayoutEffect(() => {
    if (!hidden) return;
    const form = document.querySelector<HTMLFormElement>('.main[data-place="nucleus"] > form.composer');
    if (!form) return;
    const show = () => {
      form.hidden = false;
      hide(false);
    };
    form.hidden = true;
    form.addEventListener(reveal, show);
    return () => {
      form.removeEventListener(reveal, show);
      form.hidden = false;
    };
  }, [hidden]);
  function toggleComposer() {
    if (hidden)
      focusDraft(document.querySelector<HTMLTextAreaElement>("form.composer textarea"), { preventScroll: true });
    else hide(true);
  }
  return { composerHidden: hidden, toggleComposer };
}

// Capture the pre-send reply: a fast answer can reach the roster before the
// send acknowledgement. Only follow while the same reading is still present.
export type SentTurn = { before: string | undefined };
let reader: { name: string; follow: (turn: SentTurn) => void } | undefined;
export function useFollowSend(name: string, selection: unknown, follow: (turn: SentTurn) => void) {
  const sent = useEffectEvent(follow);
  useLayoutEffect(() => {
    const current = { name, follow: (turn: SentTurn) => sent(turn) };
    reader = current;
    return () => {
      if (reader === current) reader = undefined;
    };
  }, [name, selection]);
}
export function followSend(target: { name: string; last_text_id?: string } | undefined) {
  const current = reader;
  if (!current || target?.name !== current.name) return;
  const before = target.last_text_id;
  return () => {
    if (reader === current) current.follow({ before });
  };
}
