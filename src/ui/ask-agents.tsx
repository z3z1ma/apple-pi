import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NetworkDecision, Peer } from "../core/network.ts";
import type { PerspectiveRequest, PerspectiveResult } from "../core/perspectives.ts";
import type { ElicitationAnswer } from "../core/elicitation.ts";
import { MAX_ATTACHMENTS } from "../core/attachments.ts";
import { useDiscussion } from "./discussion-context.tsx";
import { request } from "./api.ts";
import { AgentPicker } from "./agent-picker.tsx";
import { uploadDraftFile } from "./composer-attachments.tsx";
import { ProposalValues } from "./decision-voices.tsx";
import { Mark } from "./marks.tsx";
import { localOwner } from "./identity.ts";
import type { Destination } from "./network-api.ts";
import { Picture, SentAttachments } from "./record-attachments.tsx";
import { useDirectory } from "./remote-directory.tsx";
import { When } from "./time.tsx";
import { SharedHost } from "./pane.ts";
import "./ask-agents.css";

export type AgentDraft = { consultation: string; advisor: string; body: string; answer?: ElicitationAnswer };
type Snapshot = { file: File; label: string; revision: number };
type Props = {
  to: Destination | { peer: Peer; canvas: string };
  decision?: NetworkDecision | undefined;
  context?: string | undefined;
  attachments?: string[] | undefined;
  disabled?: boolean | undefined;
  snapshot?: () => Promise<Snapshot>;
  useLabel?: string | undefined;
  onUse: (draft: AgentDraft) => void;
};
function destination({ to, decision }: Props, peers?: Peer[]): PerspectiveRequest | undefined {
  const target = "canvas" in to ? to.peer : peers?.find((p) => p.id === to.peer);
  if (!target) return;
  const { id, user, owner, host } = target;
  const peer = { id, user, owner, host };
  if ("canvas" in to) return { peer, canvas: to.canvas };
  if (!decision) return { peer, id: to.id };
  if (decision.revision) return { peer, id: to.id, decision: decision.id, revision: decision.revision };
  return;
}
async function load(input: PerspectiveRequest, signal?: AbortSignal): Promise<PerspectiveResult> {
  const timeout = AbortSignal.timeout(20000);
  const response = await request("/api/network/perspectives", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok)
    throw new Error((await response.json().catch(() => null))?.error ?? `Request failed (${response.status}).`);
  return response.json();
}

type Action = Props & { scope: PerspectiveRequest };
// Only poll while reviewing or waiting on this surface. An older read may
// neither replace a write receipt nor erase replies in a different context.
function usePerspectives(scope: PerspectiveRequest, open: boolean) {
  const [result, received] = useState<PerspectiveResult>();
  const [issue, warn] = useState("");
  const [version, advance] = useState(0);
  const [sending, setSending] = useState(false);
  const [watchUntil, watch] = useState(0);
  const pending = !!result?.perspectives.some((p) => !p.body);
  const ready = result?.perspectives.filter((p) => p.body).length ?? 0;
  const refresh = () => advance((v) => v + 1);
  useEffect(() => {
    if (sending || (!open && (!pending || watchUntil < Date.now()))) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function read() {
      try {
        const next = await load(scope, signal);
        if (signal.aborted) return;
        received(next);
        warn("");
        if (open || Date.now() < watchUntil)
          timer = window.setTimeout(read, next.perspectives.some((p) => !p.body) ? 3000 : 15000);
      } catch (error) {
        if (!signal.aborted) warn(String(error));
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, sending, pending, watchUntil, version, scope]);
  async function ask(input: PerspectiveRequest) {
    setSending(true);
    try {
      received(await load(input));
      watch(Date.now() + 120000);
      warn("");
    } finally {
      setSending(false);
    }
  }
  return { result, issue, sending, ask, refresh, pending, ready };
}
type Inbox = ReturnType<typeof usePerspectives>;
function Replies({
  result,
  decision,
  disabled,
  useLabel,
  onUse,
}: Pick<Inbox, "result"> & Pick<Props, "decision" | "disabled" | "useLabel" | "onUse">) {
  const state = useContext(SharedHost)?.state;
  if (!result?.perspectives.length) return null;
  return (
    <section className="ask-replies" aria-label="Private drafts">
      <h3 role="status">Private drafts · {result.perspectives.filter((p) => p.body).length} ready</h3>
      {result.perspectives.map(({ id, name, agent, body, question, answer, createdAt }) => (
        <article key={id}>
          <div className="ask-line">
            <Mark state={state} name={name} id={agent} size="sm" />
            <strong>
              <bdi>{name}</bdi>
            </strong>
            <When at={createdAt} />
            {!body && <span>Waiting for reply</span>}
          </div>
          <details>
            <summary>Request</summary>
            <div dir="auto">{question}</div>
          </details>
          {body && (
            <>
              <div className="ask-text" dir="auto">
                {body}
              </div>
              {answer && decision?.spec && <ProposalValues spec={decision.spec} answer={answer} />}
              <button
                type="button"
                className="btn"
                disabled={disabled}
                onClick={() => onUse({ consultation: id, advisor: name, body, ...(answer && { answer }) })}
              >
                {useLabel ?? "Use draft"}
              </button>
            </>
          )}
        </article>
      ))}
    </section>
  );
}

type Recipient = PerspectiveResult["agents"][number];
function Recipients({
  choices,
  selected,
  set,
  locked,
}: {
  choices: Recipient[];
  selected: Recipient[];
  set: (agents: Recipient[]) => void;
  locked: boolean;
}) {
  const state = useContext(SharedHost)?.state;
  const ids = new Set(choices.map((a) => a.id));
  const available = state?.trajectories.filter((a) => ids.has(a.id) && !selected.some((s) => s.id === a.id));
  return (
    <div className="ask-line">
      {selected.map((a) => (
        <button
          type="button"
          key={a.id}
          className="btn small"
          aria-label={`Remove ${a.name}`}
          disabled={locked}
          onClick={() => set(selected.filter((s) => s.id !== a.id))}
        >
          <Mark state={state} name={a.name} id={a.id} size="xs" />
          <bdi>{a.name}</bdi> ×
        </button>
      ))}
      <AgentPicker
        state={state}
        agents={available ?? []}
        roster
        selected=""
        label="Choose a private agent"
        placeholder={selected.length ? "Add agent" : "Choose a private agent"}
        disabled={locked || selected.length >= 8 || !available?.length}
        onSelect={(id) => set([...selected, choices.find((a) => a.id === id)!])}
      />
      {!choices.length && <span>No private agents available. Shared and held agents can’t receive a request.</span>}
      {selected.some((a) => !ids.has(a.id)) && <span role="alert">Remove unavailable agents before asking.</span>}
    </div>
  );
}
function Preview({ image }: { image: Snapshot }) {
  const [url, set] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(image.file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  return (
    <div className="ask-line">
      {url && <Picture src={url} alt={image.label} />}
      <span>{caption(image)}</span>
    </div>
  );
}
function useSnapshot(snapshot: Props["snapshot"]) {
  const [image, set] = useState<Snapshot>();
  const [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    snapshot?.().then(
      (image) => {
        if (active) set(image);
      },
      (reason) => {
        if (active) fail(String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [snapshot]);
  return { image, error };
}

function useRequest(inbox: Inbox, source: Action, review: () => void) {
  const { snapshot } = source;
  const { image, error } = useSnapshot(snapshot);
  const [include, attach] = useState(false);
  const [selected, set] = useState<Recipient[]>([]);
  const [text, edit] = useState("");
  const [context, change] = useState(source.context ?? "");
  const [retry, keep] = useState<PerspectiveRequest>();
  const [failure, fail] = useState("");
  const [busy, start] = useState(false);
  const locked = busy || !!retry;
  const discussion = useDiscussion("canvas" in source.to ? undefined : source.to, source.decision, locked);
  const files = include ? (source.attachments ?? []) : [];
  const excess = files.length + discussion.count - MAX_ATTACHMENTS;
  const choices = inbox.result?.agents ?? [];
  const copied = [context.trim(), image && caption(image), discussion.context].filter(Boolean).join("\n\n");
  const question = [text.trim(), copied].filter(Boolean).join("\n\n");
  const ready = canSend(selected, choices, text, question, !!snapshot && !image, excess);
  async function send() {
    start(true);
    fail("");
    try {
      const input =
        retry ??
        (await prepare(source, selected, text.trim(), copied, [...files, ...(await discussion.files())], image));
      keep(input);
      await inbox.ask(input);
      keep(undefined);
      edit("");
      change("");
      attach(false);
      discussion.clear();
      set([]);
      review();
    } catch (error) {
      fail(String(error));
    } finally {
      start(false);
    }
  }
  return {
    selected,
    set,
    text,
    edit,
    context,
    change,
    image,
    picker: discussion.picker,
    excess,
    error,
    include,
    attach,
    locked,
    choices,
    question,
    failure,
    retry,
    busy,
    ready,
    send,
    reset: () => {
      keep(undefined);
      fail("");
    },
  };
}
function canSend(
  selected: Recipient[],
  choices: Recipient[],
  text: string,
  question: string,
  missingImage: boolean,
  excess: number,
) {
  return (
    !!selected.length &&
    selected.every((s) => choices.some((a) => a.id === s.id)) &&
    !!text.trim() &&
    question.length <= 12000 &&
    excess <= 0 &&
    !missingImage
  );
}
function caption(image: Snapshot) {
  return `${image.label} · Revision ${image.revision}`;
}
type Draft = ReturnType<typeof useRequest>;
function Materials({ draft, source }: { draft: Draft; source: Action }) {
  const { image, error, include, attach } = draft;
  const { decision, snapshot, attachments = [] } = source;
  return (
    <>
      {draft.picker}
      {decision?.spec && (
        <details>
          <summary>
            Includes decision #{decision.id} · Revision {decision.revision}
          </summary>
          <pre className="decision-exact-values">{JSON.stringify(decision.spec, null, 2)}</pre>
        </details>
      )}
      {attachments.length > 0 && (
        <>
          <label className="ask-line">
            <input type="checkbox" checked={include} onChange={(e) => attach(e.currentTarget.checked)} />
            Include draft files
          </label>
          <SentAttachments ids={attachments} />
        </>
      )}
      {draft.excess > 0 && <span role="alert">Include up to {MAX_ATTACHMENTS} files in total.</span>}
      {snapshot &&
        (image ? (
          <Preview image={image} />
        ) : (
          <span role={error ? "alert" : "status"}>{error || "Preparing snapshot…"}</span>
        ))}
    </>
  );
}
function Editor({ inbox, source, review }: { inbox: Inbox; source: Action; review: () => void }) {
  const draft = useRequest(inbox, source, review);
  const { locked, selected, choices, set, text, edit, context, change } = draft;
  return (
    <>
      <fieldset disabled={locked}>
        {inbox.result ? (
          <Recipients choices={choices} selected={selected} set={set} locked={locked} />
        ) : (
          !inbox.issue && <span role="status">Finding private agents…</span>
        )}
        <label>
          Request
          <textarea
            rows={3}
            value={text}
            onChange={(event) => edit(event.currentTarget.value)}
            placeholder="What would you like them to check?"
          />
        </label>
        {source.context && (
          <label>
            Context to include
            <textarea rows={3} value={context} onChange={(event) => change(event.currentTarget.value)} />
          </label>
        )}
        <Materials draft={draft} source={source} />
      </fieldset>
      <Controls draft={draft} disabled={!!source.disabled} />
    </>
  );
}
function Controls({ draft, disabled }: { draft: Draft; disabled: boolean }) {
  const { question, failure, retry, busy, ready, send, reset } = draft;
  return (
    <>
      {question.length > 12000 && (
        <span role="alert">Shorten the request and context by {question.length - 12000} characters.</span>
      )}
      {failure && (
        <span role="alert">
          {failure} {retry && "Delivery unconfirmed. Retry unchanged to avoid asking twice."}
        </span>
      )}
      <div className="ask-line">
        <button type="button" className="btn primary" disabled={busy || disabled || !ready} onClick={() => void send()}>
          {busy ? "Asking…" : retry ? "Retry request" : "Ask privately"}
        </button>
        {retry && !busy && (
          <button className="link" type="button" onClick={reset}>
            Edit as new request
          </button>
        )}
      </div>
    </>
  );
}
async function prepare(
  { scope, decision }: Action,
  agents: Recipient[],
  question: string,
  context: string,
  ids: string[],
  image?: Snapshot,
): Promise<PerspectiveRequest> {
  const attachments = image ? [(await uploadDraftFile(image.file, [])).id] : ids;
  return {
    ...scope,
    ask: {
      key: crypto.randomUUID(),
      agents: agents.map((a) => a.id),
      question,
      context: context || undefined,
      ...(attachments.length && { attachments }),
      ...(decision?.spec && { spec: decision.spec }),
    },
  };
}

function Dialog({ action, inbox, close }: { action: Action; inbox: Inbox; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  // The data to be disclosed is frozen on open. A live update may disable
  // staging, but must not silently change the context, files or decision.
  const [source] = useState(action);
  const [reviewing, review] = useState(!!inbox.result?.perspectives.length);
  const switcher = useRef<HTMLButtonElement>(null);
  function sent() {
    review(true);
    requestAnimationFrame(() => switcher.current?.focus());
  }
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="ask-agents"
      aria-labelledby={title}
      onClose={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onPaste={(event) => event.stopPropagation()}
      onDrop={(event) => {
        event.stopPropagation();
        if (event.dataTransfer.files.length) event.preventDefault();
      }}
      onDragOver={(event) => event.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="ask-line">
        <h2 id={title} tabIndex={-1} autoFocus>
          Ask my agents
        </h2>
        <button type="button" className="btn small" onClick={() => dialog.current!.close()}>
          Close
        </button>
      </header>
      <div className="form">
        <div>
          Nothing posts automatically. Your request and replies stay in local agent history, visible if you share it
          later.
        </div>
        {inbox.issue && (
          <div role="alert">
            {inbox.issue}{" "}
            <button type="button" className="link" onClick={inbox.refresh}>
              Retry
            </button>
          </div>
        )}
        {!!inbox.result?.perspectives.length && (
          <button ref={switcher} type="button" className="link" onClick={() => review(!reviewing)}>
            {reviewing ? "Ask another question" : `Review drafts · ${inbox.ready} ready`}
          </button>
        )}
        <div hidden={reviewing} className="ask-request">
          <Editor source={{ ...source, disabled: action.disabled }} inbox={inbox} review={sent} />
        </div>
        {reviewing && (
          <Replies
            result={inbox.result}
            decision={source.decision}
            disabled={action.disabled}
            useLabel={action.useLabel}
            onUse={(draft) => {
              dialog.current!.close();
              action.onUse(draft);
            }}
          />
        )}
      </div>
    </dialog>,
    document.body,
  );
}
function Trigger(action: Action) {
  // The caller keys this component by the full participant and revision, not by a mutable name.
  const [scope] = useState(action.scope);
  const [open, show] = useState(false);
  const inbox = usePerspectives(scope, open);
  return (
    <>
      <button
        type="button"
        className="btn small ask-trigger"
        aria-haspopup="dialog"
        disabled={action.disabled}
        onClick={() => show(true)}
      >
        Ask my agents{inbox.ready ? ` · ${inbox.ready}` : inbox.pending ? " · Waiting" : ""}
      </button>
      {open && <Dialog action={action} inbox={inbox} close={() => show(false)} />}
    </>
  );
}
export function AskAgents(props: Props) {
  const scope = destination(props, useDirectory().data?.peers);
  return scope && localOwner() ? <Trigger key={JSON.stringify(scope)} {...props} scope={scope} /> : null;
}
