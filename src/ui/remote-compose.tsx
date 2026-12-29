import type { Attachment } from "../core/attachments.ts";
import { AskAgents, type AgentDraft } from "./ask-agents.tsx";
import { useSharedEvidence } from "./network-evidence.tsx";
import { remoteMessageLimit as limit, useRemoteDraftHandoff } from "./remote-draft-handoff.ts";
import { messageEnterHint, tapToSend } from "./mobile-writing.ts";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { personalKey } from "./identity.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { send, type Destination } from "./network-api.ts";
import { prepareAdvance } from "./network-keys.ts";
import { pane } from "./pane.ts";

type Draft = {
  message: string;
  key: string;
  attempted?: boolean;
  files?: Attachment[] | undefined;
  // Presence marks a separate advice draft even after edits remove attribution.
  // Never merge its attachments with the private request's originals.
  original?: Draft | null | undefined;
  agent?: { advisor: string; consultation: string } | undefined;
};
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

function fileCaption(count: number) {
  return `Shared ${count} ${count === 1 ? "file" : "files"}.`;
}

// Keep a pending send attached to its destination, even across a trip away and
// back, without keeping an open thread or a receipt after navigation.
const sending = new Map<string, Promise<string>>();
async function deliver(scope: string, to: Destination, draft: Draft) {
  save(scope, { ...draft, attempted: true });
  try {
    const files = draft.files ?? [];
    const count = files.length;
    const message = draft.message.trim() ? draft.message : fileCaption(count);
    const receipt = await send(to, message, draft.key, {
      ...(count && { attachments: files.map((file) => file.id) }),
      ...(draft.agent && { consultation: draft.agent.consultation }),
    });
    if (load(scope)?.key === draft.key) save(scope, draft.original ?? undefined);
    return receipt.status === "accepted" ? "Message accepted." : receipt.text;
  } finally {
    sending.delete(scope);
  }
}

function deliveryStatus(request: unknown, failure: string, draft?: Draft) {
  return request ? "" : failure || (draft?.attempted ? "Delivery was not confirmed." : "");
}
function sendable(message: string, draft: Draft | undefined, busy: boolean) {
  if (busy) return false;
  if (!message.trim()) return !!draft?.files?.length && message.length <= limit;
  return message.length <= limit && !/^Regarding (elicitation|consultation) #\d+:\s*$/.test(message);
}

// A retry of the same draft after a lost response or reload carries the same key.
function useDraft(scope: string, to: Destination, refresh: () => void) {
  const [draft, setDraft] = useState(() => load(scope));
  const [request, pending] = useState(() => sending.get(scope));
  const [failure, setFailure] = useState("");
  const [receipt, setReceipt] = useState("");
  const message = draft?.message ?? "";
  const restored = !!(receipt && draft);
  const disabled = !sendable(message, draft, !!request || restored);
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
  function replace(value: string, files = draft?.files, agent?: Draft["agent"]) {
    const original = draft?.original;
    commit(
      value || files?.length || original !== undefined
        ? { message: value, key: crypto.randomUUID(), files, agent, original }
        : undefined,
    );
  }
  function commit(next?: Draft) {
    setDraft(next);
    save(scope, next);
    setReceipt("");
    setFailure("");
  }
  function submit(advance: boolean) {
    if (disabled || !draft || sending.has(scope)) return;
    follow.current = advance ? prepareAdvance() : undefined;
    const result = deliver(scope, to, draft);
    setDraft({ ...draft, attempted: true });
    sending.set(scope, result);
    pending(result);
    setFailure("");
  }
  const uncertain = deliveryStatus(request, failure, draft);
  function stageAdvice({ body, consultation, advisor }: AgentDraft) {
    if (draft?.original !== undefined) return;
    commit({ message: body, key: crypto.randomUUID(), agent: { consultation, advisor }, original: draft ?? null });
  }
  return {
    message,
    empty: !draft,
    sending: !!request,
    uncertain,
    receipt,
    disabled,
    restored,
    resume: () => setReceipt(""),
    edit: (value: string) => replace(value),
    files: draft?.files ?? [],
    agent: draft?.agent,
    original: draft?.original,
    restore: () => commit(draft?.original ?? undefined),
    stageAdvice,
    change: (files: Attachment[]) => replace(message, files, draft?.agent),
    submit,
  };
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

function AdviceStatus({ draft, busy }: { draft: ReturnType<typeof useDraft>; busy: boolean }) {
  if (draft.original === undefined) return null;
  return (
    <p>
      {draft.agent ? (
        <>
          With <bdi>{draft.agent.advisor}</bdi> · Edit to post in your own name.
        </>
      ) : (
        "Edited · Posting in your name."
      )}{" "}
      {draft.original && "Your draft and its files are set aside. "}
      <button className="link" type="button" disabled={busy} onClick={draft.restore}>
        {draft.original ? "Restore my draft" : "Discard advice"}
      </button>
    </p>
  );
}
function DraftStatus({ draft }: { draft: ReturnType<typeof useDraft> }) {
  return (
    <>
      {draft.uncertain && (
        <p role="alert">
          {draft.uncertain} Retry unchanged to reuse the same delivery ID. Any edit starts a new message.
        </p>
      )}
      {draft.receipt && (
        <p role="status">
          {draft.receipt}
          {draft.restored && (
            <>
              {" "}
              Your previous draft is back.{" "}
              <button type="button" className="link" onClick={draft.resume}>
                Resume draft
              </button>
            </>
          )}
        </p>
      )}
      {draft.message.length > limit && (
        <p role="alert">Shorten the message by {draft.message.length - limit} characters before sending.</p>
      )}
    </>
  );
}
type Props = {
  to: Destination;
  name: string;
  self: string;
  writable: boolean;
  contact?: boolean;
  refresh: () => void;
};
function useComposer({ to, name, self, writable, contact = false, refresh }: Props) {
  // A downgrade must neither publish the files in a chat draft nor strand the
  // sender without a way to write a message-only note.
  const target = JSON.stringify([self, to.peer, to.id, !!pane]);
  const scope = personalKey(`apple-pi:network:${contact ? "note:" : ""}${target}`);
  const draft = useDraft(scope, to, refresh);
  const evidence = useSharedEvidence({
    files: draft.files,
    change: draft.change,
    busy: draft.sending || contact || !writable,
  });
  const disabled = draft.disabled || (!contact && evidence.busy);
  useRemoteDraftHandoff(to, name, writable, draft.empty && !evidence.busy, draft.edit);
  return { draft, evidence, disabled };
}
export function RemoteCompose(props: Props) {
  const { name, to, writable, contact } = props;
  const input = useRef<HTMLTextAreaElement>(null);
  const { draft, evidence, disabled } = useComposer(props);
  if (!writable) return draft.empty ? null : <p role="status">Read only. Your draft is kept in this tab.</p>;
  return (
    <form
      {...(!contact && evidence.events)}
      className="composer"
      aria-label="Collaborator message"
      onSubmit={(event) => {
        event.preventDefault();
        input.current?.focus();
        if (!disabled) draft.submit(false);
      }}
    >
      <div className="to">
        <span className="label">To</span>
        <b title={`${to.peer}/${to.id}`}>{name}</b>
        <span className="remote-shared">Visible to the owner and chat readers</span>
      </div>
      <DraftStatus draft={draft} />
      <AdviceStatus draft={draft} busy={evidence.busy} />
      {!contact && evidence.tray}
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
          onKeyDown={(event) =>
            write(event, (advance) => {
              if (!disabled) draft.submit(advance);
            })
          }
        />
      </div>
      <div className="composer-toolbar">
        {!contact && (
          <>
            <div className="composer-tools">{evidence.tools}</div>
            <AskAgents
              to={to}
              context={draft.message}
              attachments={draft.files.map((file) => file.id)}
              disabled={evidence.busy || draft.original !== undefined}
              onUse={draft.stageAdvice}
            />
          </>
        )}
        <div className="composer-send-actions">
          <span className="remote-hint">
            <Kbd of={KEYS.composer.line} /> for a new line
          </span>
          <button className="btn primary send" disabled={disabled}>
            {draft.sending ? "Sending…" : draft.uncertain ? "Retry" : "Send"}
            {sendHint}
          </button>
        </div>
      </div>
    </form>
  );
}
