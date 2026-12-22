import { AgentPicker } from "./agent-picker.tsx";
import { personalKey } from "./identity.ts";
import { useContext, useEffect, useState } from "react";
import type {
  WorkspaceAttribution as Attribution,
  AttributionCandidate as Candidate,
} from "../core/workspace-attribution.ts";
import { changeSourceLabel, type WorkspacePatch } from "../core/workspace-changes.ts";
import { workspaceAttribution, type HostState } from "./api.ts";
import { useViewRoot } from "./view-root.ts";
import { ForkSharing } from "./network-sharing.tsx";
import { startSideThread } from "./side-thread.ts";
import { SideRecord } from "./side-record.tsx";
import { openSide } from "./route.ts";
import { Workspace } from "./views/host.tsx";
import type { AuthorLineSelection } from "./views/review-diff.tsx";
import "./git-author.css";

type SideThread = { id: string; name: string };
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

const patchRef = (patch: WorkspacePatch) => `file:${patch.path}@${patch.revision}`;
const targetLabel = (selection?: AuthorLineSelection) =>
  selection
    ? `${selection.side} ${selection.from === selection.to ? `line ${selection.from}` : `lines ${selection.from}–${selection.to}`}`
    : "file patch";

function useAttribution(patch: WorkspacePatch, selection?: AuthorLineSelection) {
  const root = useViewRoot();
  const [reading, setReading] = useState<{ value: Attribution } | { error: string }>();
  useEffect(() => {
    const abort = new AbortController();
    void workspaceAttribution(root, patch.revision, selection, abort.signal)
      .then((attribution) => {
        if (abort.signal.aborted) return;
        if (
          attribution.revision !== patch.revision ||
          attribution.file !== patch.file ||
          attribution.source !== patch.source
        ) {
          setReading({ error: "The evidence refers to a different patch." });
          return;
        }
        setReading({ value: attribution });
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setReading({ error: errorText(error) });
      });
    return () => abort.abort();
  }, [root, patch.revision, selection]);
  return reading;
}

function boundedExcerpt(text: string, size: number) {
  return text.length <= size
    ? text
    : `${text.slice(0, size)}\n[Excerpt ends here; review the full attached patch reference.]`;
}

function authorQuestion(patch: WorkspacePatch, question: string, selection?: AuthorLineSelection) {
  const excerpt = selection ? selection.quote.join("\n") : patch.text;
  return [
    `Question from the human: ${question.trim()}`,
    `You are being asked as a possible contributor, not as a verified author. Explain what you know from your own context and the captured evidence. Be explicit if you cannot establish authorship or recall why these changes were made. Explore and validate as needed, but make no edits and do not contact the original agent.`,
    `Git file: ${patch.file}\nComparison: ${changeSourceLabel[patch.source]}\nScope: ${targetLabel(selection)}\nCaptured evidence: ${selection?.ref ?? patchRef(patch)}`,
    `Captured ${selection ? "lines" : "patch"}:\n${boundedExcerpt(excerpt, 12000)}`,
  ].join("\n\n");
}

function AttributionFacts({ attribution, selected }: { attribution: Attribution; selected?: Candidate | undefined }) {
  const { open } = useContext(Workspace);
  return (
    <details className="git-author-evidence">
      <summary>
        {attribution.candidates.length
          ? `${attribution.candidates.length} possible ${attribution.candidates.length === 1 ? "agent" : "agents"} · evidence and limitations`
          : "No agent authorship match · evidence and limitations"}
      </summary>
      {attribution.recommended && <p className="fact-line">{attribution.recommended.reason}</p>}
      {attribution.gitAuthors.length > 0 && (
        <div className="git-author-git-facts">
          <p className="fact-line">
            Git {attribution.scope === "lines" ? "line" : "file"} authors (commit metadata, not agent identity)
          </p>
          <ul>
            {attribution.gitAuthors.map((author, i) => (
              <li key={`${author.commit}-${i}`}>
                {author.name} · <code title={author.commit}>{author.commit.slice(0, 8)}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {selected && (
        <ul className="git-author-reasons">
          {selected.evidence.map((item, i) => (
            <li key={`${item.ref}-${i}`}>
              <b>
                {item.kind === "git-name"
                  ? "Name match"
                  : item.kind === "write-command"
                    ? "Possible edit"
                    : item.assertsAuthorship
                      ? "Authorship claim"
                      : "Related context"}
              </b>{" "}
              · <span>{item.reason}</span>
              {item.ref && (item.ref.startsWith("entry:") || item.ref.startsWith("file:")) ? (
                <button type="button" className="link" onClick={() => open(item.ref)}>
                  Evidence
                </button>
              ) : (
                <small>{item.ref}</small>
              )}
            </li>
          ))}
        </ul>
      )}
      {attribution.limitations.map((text, i) => (
        <p className="fact-line" key={i}>
          {text}
        </p>
      ))}
      {attribution.truncated && <p className="fact-line">Partial candidate list.</p>}
    </details>
  );
}

function AgentChoice({
  agentId,
  choose,
  state,
  busy,
}: {
  agentId: string;
  choose: (id: string) => void;
  state?: HostState | undefined;
  busy: boolean;
}) {
  const agents = (state?.trajectories ?? [])
    .filter((agent) => !agent.sideThread)
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="git-author-choice">
      Choose an agent
      <AgentPicker
        state={state}
        agents={agents}
        label="Choose an agent"
        clearLabel="Clear recipient"
        placeholder="Choose an agent…"
        selected={agentId}
        onSelect={choose}
        disabled={busy}
      />
    </div>
  );
}

function AttributionStatus({
  reading,
  agentId,
  choose,
  state,
  busy,
}: {
  reading: { value: Attribution } | { error: string } | undefined;
  agentId: string;
  choose: (id: string) => void;
  state?: HostState | undefined;
  busy: boolean;
}) {
  if (!reading)
    return (
      <p className="fact-line" role="status">
        Looking for related agent activity…
      </p>
    );
  const fallback = <AgentChoice agentId={agentId} choose={choose} state={state} busy={busy} />;
  if ("error" in reading)
    return (
      <>
        <p className="view-error" role="alert">
          Could not resolve a recipient: {reading.error}
        </p>
        {fallback}
      </>
    );
  const { recommended } = reading.value;
  const selected = reading.value.candidates.find((c) => c.agentId === recommended?.agentId);
  return (
    <>
      {recommended ? (
        <p className="fact-line git-author-route">
          <strong>Fork from {recommended.agentName}</strong> ·{" "}
          {recommended.kind === "fallback"
            ? "Related context only"
            : recommended.ambiguous
              ? "Several possible matches"
              : "Possible contributor"}
          {" · Not verified as author"}
        </p>
      ) : (
        fallback
      )}
      <AttributionFacts attribution={reading.value} selected={selected} />
    </>
  );
}

function AuthorTarget({ patch, selection }: { patch: WorkspacePatch; selection?: AuthorLineSelection | undefined }) {
  return (
    <>
      <p className="git-author-target">
        <strong>{patch.file}</strong> · {targetLabel(selection)} · {changeSourceLabel[patch.source]}
        {" · "}
        <code title={patch.revision}>{patch.revision.slice(7, 15)}</code>
      </p>
      {selection && (
        <details className="git-author-evidence">
          <summary>Selected code &amp; reference</summary>
          <code>{selection.ref}</code>
          <pre>{boundedExcerpt(selection.quote.join("\n"), 4000)}</pre>
        </details>
      )}
    </>
  );
}

function AuthorForm({
  patch,
  selection,
  onAnswered,
  state,
}: {
  patch: WorkspacePatch;
  selection?: AuthorLineSelection | undefined;
  onAnswered: (branch: SideThread) => void;
  state?: HostState | undefined;
}) {
  const reading = useAttribution(patch, selection);
  const [manual, setManual] = useState("");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const attribution = reading && "value" in reading ? reading.value : undefined;
  const recommended = attribution?.recommended;
  const from = recommended?.agentId ?? manual;
  const submit = async () => {
    if (!from || !question.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await startSideThread({
        from,
        ...(recommended?.entry ? { entry: recommended.entry } : {}),
        question: authorQuestion(patch, question, selection),
        refs: [...new Set([patchRef(patch), selection?.ref ?? patchRef(patch)])],
      });
      setQuestion("");
      onAnswered(result);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="git-author-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <AuthorTarget patch={patch} selection={selection} />
      <AttributionStatus reading={reading} agentId={manual} choose={setManual} state={state} busy={busy} />
      <label className="git-author-choice">
        Question
        <textarea
          rows={3}
          value={question}
          maxLength={4000}
          onChange={(event) => setQuestion(event.target.value)}
          disabled={busy}
          placeholder="Why did we make this change?"
        />
      </label>
      <ForkSharing id={from} />
      <div className="git-author-actions">
        <button className="btn small primary" disabled={!question.trim() || !from || busy}>
          {busy ? "Starting…" : "Ask"}
        </button>
        <span className="fact-line">Starts a side thread with this patch. Requests no edits; not enforced.</span>
      </div>
      {error && (
        <p className="view-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function usePatchQuestions(ref: string) {
  const key = `git-ask:${ref}`;
  const [branches, setBranches] = useState<SideThread[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(personalKey(key)) ?? "[]");
      if (!Array.isArray(saved)) return [];
      return saved.filter(
        (item): item is SideThread => item && typeof item.id === "string" && typeof item.name === "string",
      );
    } catch {
      return [];
    }
  });
  return {
    branches,
    add: (branch: SideThread) => {
      const next = [branch, ...branches.filter((item) => item.id !== branch.id)];
      setBranches(next);
      try {
        localStorage.setItem(personalKey(key), JSON.stringify(next));
      } catch {
        // Keep the active question visible even if browser storage is unavailable.
      }
    },
  };
}

/** Kept with the captured patch; closing or navigating does not cancel retained questions. */
export function GitAuthorPanel({
  patch,
  target,
  onClose,
  onAsk,
  onNew,
}: {
  patch: WorkspacePatch;
  target: AuthorLineSelection | "history" | null | undefined;
  onClose: () => void;
  onAsk: () => void;
  onNew: () => void;
}) {
  const { state } = useContext(Workspace);
  const { branches, add } = usePatchQuestions(patchRef(patch));
  const [answer, setAnswer] = useState<string>();
  const [askedTarget, setAskedTarget] = useState<AuthorLineSelection | null | undefined>();
  const activeAnswer = answer ?? branches[0]?.id;
  if (target === undefined) return <QuestionHistoryLink count={branches.length} onAsk={onAsk} />;
  const showingForm = target !== "history" && (target !== askedTarget || activeAnswer === undefined);
  return (
    <section className="git-author-panel" aria-label="Ask">
      <header className="git-author-header">
        <strong className="label">Ask</strong>
        <span className="fact-line">Side-Thread fork</span>
        <button type="button" className="btn small" onClick={onClose} aria-label="Close Ask panel">
          ×
        </button>
      </header>
      {showingForm ? (
        <AuthorForm
          key={target ? `${target.side}:${target.from}:${target.to}` : "file"}
          patch={patch}
          selection={target ?? undefined}
          state={state}
          onAnswered={(branch) => {
            add(branch);
            setAnswer(branch.id);
            setAskedTarget(target);
          }}
        />
      ) : (
        <button
          type="button"
          className="btn small git-author-another"
          onClick={() => {
            setAskedTarget(undefined);
            if (target === "history") onNew();
          }}
        >
          Ask another question…
        </button>
      )}
      <PatchAnswers branches={branches} activeAnswer={activeAnswer} setAnswer={setAnswer} />
    </section>
  );
}

function QuestionHistoryLink({ count, onAsk }: { count: number; onAsk: () => void }) {
  return count ? (
    <button type="button" className="git-author-history link" onClick={onAsk}>
      Questions on this patch · {count}
    </button>
  ) : null;
}

function PatchAnswers({
  branches,
  activeAnswer,
  setAnswer,
}: {
  branches: SideThread[];
  activeAnswer: string | undefined;
  setAnswer: (id: string) => void;
}) {
  const { state } = useContext(Workspace);
  const active = branches.find((branch) => branch.id === activeAnswer);
  return (
    <>
      {branches.length > 0 && (
        <div className="git-author-results">
          {branches.length > 1 && (
            <label className="git-author-choice">
              Answer
              <select value={activeAnswer} onChange={(event) => setAnswer(event.target.value)}>
                {branches.map((branch, i) => (
                  <option key={branch.id} value={branch.id}>
                    Answer {branches.length - i}
                  </option>
                ))}
              </select>
            </label>
          )}
          {active && (
            <>
              <button type="button" className="link git-author-open" onClick={() => openSide(`agent:${active.id}`)}>
                Open answer beside
              </button>
              <SideRecord key={active.id} name={active.id} state={state} />
            </>
          )}
        </div>
      )}
    </>
  );
}
