import { go, paths } from "./route.ts";
import { Mark } from "./marks.tsx";
import type { HostState } from "./api.ts";
import type { ReplyDraft } from "./notification-reply.tsx";

// Opening the result, not the agent's chat, keeps the reference and any
// uncertain delivery ID. A delayed response must not steal focus back.
export function resumeReply(run: number) {
  go(`${paths.catchUp}?result=${run}`);
  const selector = `.catch-up > .catch-dock[data-run="${run}"] .catch-reply textarea`;
  const controller = new AbortController();
  const watch = new MutationObserver(focus);
  const timer = setTimeout(cancel, 6000);
  function cancel() {
    controller.abort();
    watch.disconnect();
    clearTimeout(timer);
  }
  function focus() {
    const input = document.querySelector<HTMLTextAreaElement>(selector);
    if (!input || input.closest("[inert]")) return;
    cancel();
    if (document.querySelector(".main > form.composer:not([hidden]):not([data-spawn])"))
      dispatchEvent(new Event("toggle-draft"));
    input.focus();
  }
  for (const type of ["pointerdown", "keydown", "focusin", "paneactivate", "route", "popstate", "pagehide"])
    window.addEventListener(type, cancel, { capture: true, signal: controller.signal });
  watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ["inert"] });
  focus();
}

export type DraftPreview = { text: string; reply?: ReplyDraft };
export function DraftDetail({
  state,
  label,
  mark,
  draft,
}: {
  state: HostState | undefined;
  label: string;
  mark: string | undefined;
  draft: DraftPreview;
}) {
  const { reply, text } = draft;
  return (
    <aside className="switch-preview match-preview" aria-label="Draft preview">
      <header>
        {mark && <Mark state={state} name={mark} size="sm" />}
        <strong title={label}>{label}</strong>
      </header>
      <small>{reply ? `Reply to run #${reply.run} · This session` : "Draft · This tab"}</small>
      {reply?.retry && <div className="switch-blocker">Delivery unconfirmed. Resume to review before retrying.</div>}
      {reply && !mark && <div className="switch-blocker">Recipient unavailable. Open the reply to copy your text.</div>}
      <div className="match-excerpt">{text.length > 2400 ? text.slice(0, 2400) + "…" : text}</div>
    </aside>
  );
}
