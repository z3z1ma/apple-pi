import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { validateElicitationAnswer, type Elicitation, type ElicitationSpec } from "../core/elicitation.ts";
import { decisionLocked, setDecisionWrite, useDecisionDraft, type DecisionDraft } from "./decision-drafts.ts";
import { contribute } from "./network-api.ts";
import { useSharedEvidence } from "./network-evidence.tsx";
import { Live } from "./facts.ts";

// Navigation and lost polls must not turn an unchanged retry into a second post.
const attempts = new WeakMap<DecisionDraft, string>();
type Target = {
  to: Parameters<typeof contribute>[0];
  scope: string;
  decision: number;
  spec: ElicitationSpec;
  revision: number;
  replyTo?: number;
  refresh?: () => void;
};

function content(draft: DecisionDraft) {
  const { suggestion, files } = draft;
  const answer = suggestion ? suggestion.answer : draft.answer;
  const body = suggestion ? suggestion.body : draft.rationale.trim();
  const selected = answer && Object.keys(answer).length > 0;
  return {
    body: body || (selected ? "I recommend these choices." : ""),
    ...(selected && { answer }),
    ...(files?.length && { attachments: files.map((file) => file.id) }),
    ...(suggestion && { consultation: suggestion.consultation }),
  };
}
function postLabel(draft: DecisionDraft, busy: boolean, reply: boolean) {
  if (busy) return "Posting…";
  if (attempts.has(draft)) return "Retry post";
  if (draft.suggestion) return "Post agent advice";
  if (reply) return "Post reply";
  return Object.keys(draft.answer).length ? "Post recommendation" : "Post perspective";
}
function receipt(draft: DecisionDraft, id: number) {
  const original = draft.suggestion?.original;
  const restored =
    !!original && !!(original.rationale || original.files?.length || Object.keys(original.answer).length);
  const message = original ? `Posted agent advice · #${id}.` : `Posted to this chat · #${id}`;
  return { message, restored };
}
export function useChatAdvice({ scope, to, decision, spec, revision, refresh, replyTo }: Target) {
  const { draft, write, update, clear, replace } = useDecisionDraft(scope);
  const [invalid, fail] = useState<{ draft: DecisionDraft; message: string }>();
  const busy = write?.phase === "sending";
  const evidence = useSharedEvidence({ files: draft.files ?? [], change: (files) => update({ files }), busy });
  const target = replyTo ?? draft.replyTo;
  const data = content(draft);
  const disabled = evidence.busy || !!write?.restored || !data.body;
  async function post() {
    if (disabled || decisionLocked(scope)) return;
    try {
      validateElicitationAnswer(spec, data.answer ?? {}, true);
    } catch (reason) {
      fail({ draft, message: String(reason) });
      return;
    }
    const key = attempts.get(draft) ?? crypto.randomUUID();
    attempts.set(draft, key);
    setDecisionWrite(scope, { phase: "sending", message: "Posting…" });
    try {
      const result = await contribute(to, {
        decision,
        revision,
        key,
        ...data,
        ...(target && { replyTo: target }),
      });
      clear(draft.suggestion?.original);
      setDecisionWrite(scope, { phase: "review", ...receipt(draft, result.id) });
    } catch {
      setDecisionWrite(scope, {
        phase: "review",
        message: "Post not confirmed. Retry unchanged to avoid a duplicate. Editing starts a new post.",
      });
    }
    refresh?.();
  }
  const error = invalid?.draft === draft ? invalid.message : undefined;
  return {
    draft,
    update,
    replace,
    busy,
    evidence,
    post,
    disabled,
    write,
    error,
    label: postLabel(draft, busy, !!target),
  };
}
type Advice = ReturnType<typeof useChatAdvice>;
export function ChatPost({ advice, tools, owner }: { advice: Advice; tools?: ReactNode; owner?: boolean }) {
  const { draft, evidence, busy, write, error, post, disabled, label } = advice;
  return (
    <>
      <div className="advice-tools">
        {evidence.tray}
        <div className="voice-tools">
          {evidence.tools}
          {tools}
        </div>
      </div>
      <div className="act">
        <span className="elicit-help">
          {owner ? "Visible to chat readers · not a decision" : "Shared with the owner and chat readers"}
        </span>
        <button
          className="btn primary send"
          type="button"
          disabled={disabled}
          onClick={(e) => {
            if (e.currentTarget.form?.reportValidity()) void post();
          }}
        >
          {label}
        </button>
      </div>
      {error && (
        <p role="alert" className="refused">
          {error}
        </p>
      )}
      {write && !busy && (
        <p role={attempts.has(draft) ? "alert" : "status"} className="elicit-help">
          {write.message}
          {write.restored && (
            <>
              {" "}
              Your previous draft is back.{" "}
              <button type="button" className="link" onClick={() => advice.replace(draft)}>
                Resume draft
              </button>
            </>
          )}
        </p>
      )}
    </>
  );
}
export function OwnerReply({
  record,
  id,
  replyTo,
  close,
}: {
  record: Elicitation;
  id: string;
  replyTo: number;
  close: () => void;
}) {
  const revision = record.revision ?? 1;
  const scope = JSON.stringify(["chat-reply", id, record.id, revision, replyTo]);
  const advice = useChatAdvice({
    scope,
    to: { peer: null, id },
    decision: record.id,
    spec: record.spec,
    revision,
    replyTo,
  });
  const live = useContext(Live);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => input.current?.focus(), []);
  return (
    <form
      className="voice-editor chat-advice"
      {...advice.evidence.events}
      aria-busy={advice.busy}
      onSubmit={(e) => e.preventDefault()}
    >
      <label>
        Chat reply to #{replyTo}
        <textarea
          ref={input}
          rows={3}
          maxLength={12000}
          disabled={advice.busy}
          value={advice.draft.rationale}
          onChange={(e) => advice.update({ rationale: e.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.stopPropagation();
            event.preventDefault();
            close();
          }}
        />
      </label>
      <ChatPost
        owner
        advice={{ ...advice, disabled: advice.disabled || !live }}
        tools={
          <button type="button" className="link" onClick={close}>
            Close editor
          </button>
        }
      />
    </form>
  );
}
