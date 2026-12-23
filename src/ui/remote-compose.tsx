import { messageEnterHint, tapToSend } from "./mobile-writing.ts";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { NetworkDecision } from "../core/network.ts";
import { personalKey } from "./identity.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { send, type Destination } from "./network-api.ts";
import { prepareAdvance } from "./network-keys.ts";
import { pane } from "./pane.ts";
import { useDecisions } from "./remote-transcript.ts";

const limit = 16384;
type Draft = { message: string; key: string; attempted?: boolean };
const drafts = new Map<string, Draft | undefined>();
function load(scope: string): Draft | undefined {
  if (drafts.has(scope)) return drafts.get(scope);
  try {
    const draft = JSON.parse(sessionStorage.getItem(scope) ?? "null");
    if (typeof draft?.message === "string" && typeof draft.key === "string" && /^\S{1,128}$/.test(draft.key))
      return draft;
  } catch {
    return undefined;
  }
  return;
}
function save(scope: string, draft?: Draft) {
  try {
    if (draft) sessionStorage.setItem(scope, JSON.stringify(draft));
    else sessionStorage.removeItem(scope);
    drafts.delete(scope);
  } catch {
    drafts.set(scope, draft);
  }
}

// Keep a pending send attached to its destination, even across a trip away and
// back, without keeping an open thread or a receipt after navigation.
const sending = new Map<string, Promise<string>>();
async function deliver(scope: string, to: Destination, draft: Draft) {
  save(scope, { ...draft, attempted: true });
  try {
    const receipt = await send(to, draft.message, draft.key);
    if (load(scope)?.key === draft.key) save(scope);
    return receipt.status === "accepted" ? "Message accepted." : receipt.text;
  } finally {
    sending.delete(scope);
  }
}

// A retry of the same draft after a lost response or reload carries the same key.
function useDraft(scope: string, to: Destination, refresh: () => void) {
  const [draft, setDraft] = useState(() => load(scope));
  const [request, pending] = useState(() => sending.get(scope));
  const [failure, setFailure] = useState("");
  const [receipt, setReceipt] = useState("");
  const message = draft?.message ?? "";
  const disabled =
    !!request ||
    !message.trim() ||
    message.length > limit ||
    /^Regarding (elicitation|consultation) #\d+:\s*$/.test(message);
  const follow = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (!request) return;
    let active = true;
    async function complete(result: Promise<string>) {
      try {
        const accepted = await result;
        if (!active) return;
        setDraft(load(scope));
        setReceipt(accepted);
        follow.current?.();
      } catch (reason) {
        if (active) setFailure(String(reason));
      } finally {
        if (active) {
          pending(undefined);
          refresh();
        }
      }
    }
    void complete(request);
    return () => {
      active = false;
    };
  }, [request, scope, refresh]);
  function edit(value: string) {
    const next = value ? { message: value, key: crypto.randomUUID() } : undefined;
    setDraft(next);
    save(scope, next);
    setReceipt("");
    setFailure("");
  }
  function submit(advance: boolean) {
    if (disabled || !draft || sending.has(scope)) return;
    follow.current = advance ? prepareAdvance() : undefined;
    const result = deliver(scope, to, draft);
    sending.set(scope, result);
    pending(result);
    setFailure("");
  }
  const uncertain = !request && (failure || (draft?.attempted && "Delivery was not confirmed."));
  return { message, sending: !!request, uncertain, receipt, disabled, edit, submit };
}

type Decisions = { to: Destination; revision: number; comment?: (item: NetworkDecision) => void; disabled?: boolean };
function Pending({ to, revision, comment, disabled }: Decisions) {
  const { pending, failed } = useDecisions(to, revision);
  if (failed) return <p role="status">Could not check pending decisions. Refresh to try again.</p>;
  if (!pending.length) return null;
  return (
    <details className="remote-decisions">
      <summary>
        Pending decisions · {pending.length} <span>{comment ? "Comment only" : "Read only"}</span>
      </summary>
      <p>Only the owner’s workspace can record a decision. A comment is a shared message, not an answer or approval.</p>
      {pending.map((item) => (
        <section key={`${item.type}/${item.id}`}>
          <b>{item.title}</b> · {item.type} #{item.id}
          {item.description && <p className="remote-text">{item.description}</p>}
          <ul>
            {item.questions.map((question, i) => (
              <li key={i}>{question}</li>
            ))}
          </ul>
          {comment && (
            <button type="button" disabled={disabled} className="btn small" onClick={() => comment(item)}>
              Comment in conversation
            </button>
          )}
        </section>
      ))}
    </details>
  );
}

function write(event: KeyboardEvent<HTMLTextAreaElement>, submit: (advance: boolean) => void) {
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.currentTarget.blur();
  }
  if (tapToSend || event.key !== "Enter" || event.shiftKey) return;
  event.preventDefault();
  if (!event.repeat) submit(event.ctrlKey || event.metaKey);
}

const sendHint = tapToSend ? null : <Kbd of={KEYS.composer.send} />;

export function RemoteCompose({
  to,
  name,
  self,
  writable,
  revision,
  refresh,
}: {
  to: Destination;
  name: string;
  self: string;
  writable: boolean;
  revision: number | null;
  refresh: () => void;
}) {
  const scope = personalKey(`apple-pi:network:${JSON.stringify([self, to.peer, to.id, !!pane])}`);
  const draft = useDraft(scope, to, refresh);
  const input = useRef<HTMLTextAreaElement>(null);
  if (!writable)
    return (
      <>
        {revision !== null && <Pending to={to} revision={revision} />}
        {draft.message && <p role="status">Read only. Your draft is kept in this tab.</p>}
      </>
    );
  function comment(item: NetworkDecision) {
    if (draft.sending) return;
    const prefix = `Regarding ${item.type} #${item.id}: `;
    if (!draft.message.startsWith(prefix)) {
      const rest = draft.message.replace(/^Regarding (elicitation|consultation) #\d+: /, "");
      draft.edit(prefix + rest);
    }
    input.current?.focus();
  }
  return (
    <>
      {revision !== null && <Pending to={to} revision={revision} comment={comment} disabled={draft.sending} />}
      <form
        className="composer"
        aria-label="Collaborator message"
        onSubmit={(event) => {
          event.preventDefault();
          input.current?.focus();
          draft.submit(false);
        }}
      >
        <div className="to">
          <span className="label">To</span>
          <b title={`${to.peer}/${to.id}`}>{name}</b>
          <span className="remote-shared">Collaborator message · Visible to the owner and transcript readers</span>
        </div>
        {draft.uncertain && (
          <p role="alert">
            {draft.uncertain} Retry unchanged to reuse the same delivery ID. Any edit starts a new message.
          </p>
        )}
        {draft.receipt && <p role="status">{draft.receipt}</p>}
        {draft.message.length > limit && (
          <p role="alert">Shorten the message by {draft.message.length - limit} characters before sending.</p>
        )}
        <div className="write">
          <textarea
            ref={input}
            value={draft.message}
            enterKeyHint={messageEnterHint}
            onChange={(event) => draft.edit(event.currentTarget.value)}
            readOnly={draft.sending}
            rows={2}
            aria-label={`Message ${name}`}
            placeholder={`Message ${name}…`}
            onKeyDown={(event) => write(event, draft.submit)}
          />
        </div>
        <div className="composer-toolbar">
          <div className="composer-send-actions">
            <span className="remote-hint">
              <Kbd of={KEYS.composer.line} /> for a new line
            </span>
            <button className="btn primary send" disabled={draft.disabled}>
              {draft.sending ? "Sending…" : draft.uncertain ? "Retry" : "Send"}
              {sendHint}
            </button>
          </div>
        </div>
      </form>
    </>
  );
}
