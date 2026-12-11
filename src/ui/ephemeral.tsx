import { useContext, useEffect, useState } from "react";
import type { EphemeralBranch } from "../core/ephemeral.ts";
import { askEphemeral, cancelEphemeral, getEphemeral, type HostState } from "./api.ts";
import { Mark } from "./marks.tsx";
import { Workspace } from "./views/host.tsx";
import { Words } from "./words.tsx";
import "./ephemeral.css";

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function useBranch(id: number) {
  const [value, setValue] = useState<EphemeralBranch>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setError(undefined);
    const read = async () => {
      try {
        const next = await getEphemeral(id, abort.signal);
        if (abort.signal.aborted) return;
        setValue(next);
        if (next.status === "running") timer = setTimeout(() => void read(), 1000);
      } catch (error) {
        if (!abort.signal.aborted) setError(errorText(error));
      }
    };
    void read();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [id, retry]);
  return {
    branch: value?.id === id ? value : undefined,
    error,
    reload: () => setRetry((v) => v + 1),
  };
}

function BranchHeader({ branch, state }: { branch: EphemeralBranch; state?: HostState | undefined }) {
  const { open } = useContext(Workspace);
  return (
    <header className="ephemeral-answer-head">
      <Mark state={state} name={branch.sourceName} id={branch.sourceId} size="xs" />
      <strong>{branch.sourceName}</strong>
      <span className="ephemeral-tag">Ephemeral answer</span>
      <span className="fact-line">{branch.model}</span>
      {branch.entry && (
        <button className="link" onClick={() => open(`entry:${branch.sourceId}/${branch.entry}`)}>
          At entry #{branch.seq}
        </button>
      )}
      <span className="fact-line">{branch.status}</span>
    </header>
  );
}

function FollowUp({ branch }: { branch: EphemeralBranch }) {
  const { open } = useContext(Workspace);
  const [shown, setShown] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const ask = async () => {
    if (!question.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await askEphemeral({
        sourceId: branch.sourceId,
        ...(branch.entry ? { entry: branch.entry } : {}),
        question: [
          `Follow-up question: ${question.trim()}`,
          `Previous question (${branch.ref}):\n${branch.question.slice(0, 4000)}`,
          `Previous answer:\n${(branch.answer ?? "").slice(0, 8000)}`,
          "Earlier text may be excerpted; respond to the follow-up using the same source context.",
        ].join("\n\n"),
        refs: [...new Set([branch.ref, ...branch.refs.filter((ref) => !ref.startsWith("ephemeral:"))])].slice(0, 32),
      });
      setQuestion("");
      setShown(false);
      open(`ephemeral:${result.id}`);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  if (!shown)
    return (
      <button className="btn small" onClick={() => setShown(true)}>
        Follow up…
      </button>
    );
  return (
    <div className="ephemeral-followup">
      <label>
        Follow-up question
        <textarea
          rows={3}
          value={question}
          maxLength={4000}
          disabled={busy}
          onChange={(event) => setQuestion(event.target.value)}
        />
      </label>
      <p className="fact-line">
        Another ephemeral answer at the same cut, with the earlier question and answer as context.
      </p>
      <div className="ephemeral-actions">
        <button className="btn small primary" disabled={busy || !question.trim()} onClick={() => void ask()}>
          {busy ? "Asking…" : "Ask follow-up"}
        </button>
        <button className="btn small" disabled={busy} onClick={() => setShown(false)}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="view-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function AnswerActions({ branch }: { branch: EphemeralBranch }) {
  const { pick, draft } = useContext(Workspace);
  const prepare = () => {
    const answer = branch.answer ?? "";
    draft({
      task: null,
      path: branch.ref,
      revision: "",
      refs: branch.refs,
      text: `Ephemeral answer from ${branch.sourceName} (entry #${branch.seq}):\n\n${answer.slice(0, 12000)}${answer.length > 12000 ? "\n\n[Excerpt; full answer in attached reference.]" : ""}`,
    });
  };
  return (
    <>
      <div className="ephemeral-actions">
        <button className="btn small" onClick={() => pick(branch.ref)}>
          Attach answer
        </button>
        <button className="btn small primary" onClick={prepare}>
          Draft answer to agent
        </button>
      </div>
      {branch.entry && <FollowUp branch={branch} />}
    </>
  );
}

function Exploration({ branch }: { branch: EphemeralBranch }) {
  const calls = branch.toolCalls ?? [];
  if (!calls.length) return null;
  return (
    <details className="ephemeral-exploration">
      <summary>
        Exploration · {calls.length} {calls.length === 1 ? "tool call" : "tool calls"}
      </summary>
      <p className="fact-line">
        Tools read the current workspace, not a historical checkout. The branch is instructed not to make edits.
      </p>
      <ol>
        {calls.map((call) => (
          <li key={call.id}>
            <details>
              <summary>
                <strong>{call.name}</strong> · {call.status}
              </summary>
              <pre>{JSON.stringify(call.arguments, null, 2)}</pre>
              {call.result !== null && <pre>{call.result}</pre>}
              {call.truncated && <span className="fact-line">Output excerpted.</span>}
            </details>
          </li>
        ))}
      </ol>
    </details>
  );
}

function BranchBody({ branch, reload }: { branch: EphemeralBranch; reload: () => void }) {
  const [error, setError] = useState<string>();
  const [cancelling, setCancelling] = useState(false);
  const cancel = async () => {
    setCancelling(true);
    setError(undefined);
    try {
      await cancelEphemeral(branch.id);
      reload();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setCancelling(false);
    }
  };
  return (
    <>
      <details className="ephemeral-question">
        <summary>Question and evidence</summary>
        <pre>{branch.question}</pre>
        {branch.refs.length > 0 && <Words text={branch.refs.join("\n\n")} />}
      </details>
      {branch.status === "running" && (
        <div className="ephemeral-actions">
          <span role="status" className="fact-line">
            Exploring and preparing an answer…
          </span>
          <button className="btn small" disabled={cancelling} onClick={() => void cancel()}>
            Cancel question
          </button>
        </div>
      )}
      <Exploration branch={branch} />
      {branch.answer && <Words text={branch.answer} className="ephemeral-answer-words" />}
      {branch.status === "complete" && <AnswerActions branch={branch} />}
      {branch.error && (
        <p className="view-error" role="alert">
          {branch.error}
        </p>
      )}
      {error && (
        <p className="view-error" role="alert">
          {error}
        </p>
      )}
      <p className="fact-line">
        No agent was created or resumed. The answer is a separate thread from the original agent’s context. Exploration
        uses the live workspace; no edits were requested.
      </p>
    </>
  );
}

export function EphemeralResult({
  id,
  state,
  onClose,
}: {
  id: number;
  state?: HostState | undefined;
  onClose?: () => void;
}) {
  const { branch, error, reload } = useBranch(id);
  return (
    <section className="ephemeral-result" aria-label="Ephemeral answer">
      {onClose && (
        <button className="btn small ephemeral-close" aria-label="Close answer" onClick={onClose}>
          ×
        </button>
      )}
      {error && (
        <div className="ephemeral-actions">
          <p role="alert" className="view-error">
            {error}
          </p>
          <button className="btn small" onClick={reload}>
            Retry reading
          </button>
        </div>
      )}
      {!branch && !error && (
        <p role="status" className="fact-line">
          Reading answer…
        </p>
      )}
      {branch && (
        <>
          <BranchHeader branch={branch} state={state} />
          <BranchBody key={branch.id} branch={branch} reload={reload} />
        </>
      )}
    </section>
  );
}
