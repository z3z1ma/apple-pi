import { useContext, useRef, useState } from "react";
import { directionSlug, parseDirectionRef } from "../core/direction-path.ts";
import type {
  DirectionBody,
  DirectionEdition,
  DirectionRead,
  DirectionPublish,
  DirectionReason,
} from "../core/tool-results.d.ts";
import { listDirections, publishDirection } from "./direction-api.ts";
import { personalKey, session } from "./identity.ts";
import { networkSplit, pane } from "./pane.ts";
import { Live } from "./time.tsx";
import "./direction-editor.css";

type Props = {
  initialKind?: Kind | undefined;
  reading?: DirectionRead | undefined;
  source?: { kind: "inquiry" | "proposal"; input: string; edition?: DirectionEdition } | undefined;
  onClose: () => void;
  onPublished: (ref: string) => void;
};
type Kind = DirectionBody["kind"];
const labels = { principle: "Principle", goal: "Goal", inquiry: "Research" };
const statements = {
  principle: ["Tradeoff", "When two good options conflict, what should we choose? What would that rule out?"],
  goal: ["Outcome", "What should get better for someone, independent of how we build it?"],
  inquiry: ["Claim to test", "What do you expect, and what would distinguish it from the alternative?"],
} as const;
const example = [["example", "Example to rule out", "Give a plausible proposal this principle would reject."]] as const;
const milestone = [
  ["milestone", "Milestone", "When will you check? Use “ongoing standard” for a standing goal."],
] as const;
const measures = [
  ["metric", "Measure", "What observable change would reflect this outcome?"],
  ["baseline", "Baseline", "Give a dated reading, or say “unknown” if not measured."],
  ["target", "Target", "What counts as success?"],
  ["method", "Method", "How could someone independently check?"],
  ["guardrail", "Guardrail", "What must not get worse, and what limit will you enforce?"],
] as const;
const investigation = [
  ["test", "Cheapest test", "What check could prove us wrong?"],
  ["threshold", "Decision threshold", "What result would rule out or reshape the proposal?"],
] as const;
const findings = [
  ["result", "Result", "What happened, and what remains uncertain?"],
  ["guardrailResult", "Guardrail result", "Did the check preserve the constraint?"],
  ["next", "Next step", "What would you do differently now?"],
] as const;
const goal = [...measures, ...milestone] as const;
const research = [...investigation, ...measures, ...findings] as const;
const extras = { principle: example, goal, inquiry: research };
type Detail = (typeof extras)[Kind][number];
function reason(r?: DirectionReason) {
  return { why: r?.why ?? "", revisit: r?.revisit ?? "", refs: r?.refs?.join("\n") ?? "" };
}
type Draft = Omit<DirectionBody, "reasons" | "priority" | "verdict"> & {
  priority: string;
  verdict: NonNullable<DirectionBody["verdict"]> | "";
  reasons: ReturnType<typeof reason>[];
  scope: string;
  slug?: string | undefined;
  change: string;
  ref?: string;
  source?: string | undefined;
  expected: number | null;
  base: string | null;
};

// Pin both heads when starting a revision. A later refresh or draft restore must never advance either guard.
function guards({ edition: e, history }: DirectionRead) {
  const latest = (lane: string) =>
    [e, ...history]
      .filter((item) => parseDirectionRef(item.ref)?.lane === lane)
      .sort((a, b) => b.revision - a.revision)[0];
  const fromLive = parseDirectionRef(e.ref)?.lane === "live";
  return {
    expected: fromLive ? (latest("proposal")?.revision ?? null) : e.revision,
    base: fromLive ? e.ref : (latest("live")?.ref ?? null),
  };
}
function revision(reading: DirectionRead): Draft {
  const e = reading.edition;
  const { ref, kind, title, statement, scope, slug } = e;
  const draft: Draft = {
    ref,
    kind,
    title,
    statement,
    scope,
    slug,
    change: "",
    priority: String(e.priority ?? ""),
    verdict: e.verdict ?? "",
    ...(e.parent && { parent: e.parent }),
    reasons: e.reasons.map(reason),
    ...guards(reading),
  };
  for (const [key] of extras[kind]) if (e[key]) draft[key] = e[key];
  return draft;
}
function fresh({ source, initialKind = "principle" }: Props): Draft {
  return {
    kind: source?.kind === "inquiry" ? "inquiry" : initialKind,
    scope: source?.edition?.scope ?? session()!.cwd,
    source: source?.input,
    title: "",
    priority: "",
    verdict: "",
    statement: "",
    change: "",
    reasons: [{ ...reason(), refs: source ? source.input : "" }],
    expected: null,
    base: null,
  };
}
function begin(props: Props) {
  if (props.reading) return revision(props.reading);
  const draft = fresh(props);
  const origin = props.source?.edition;
  if (origin?.kind === "goal" && draft.kind === "inquiry") {
    for (const [key] of measures) if (origin[key]) draft[key] = origin[key];
  }
  return draft;
}
function slugOf(draft: Draft) {
  return (
    draft.slug ??
    draft.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 64)
      .replace(/^-|-$/g, "")
  );
}
function content(draft: Draft) {
  const { kind, title, statement } = draft;
  const reasons = draft.reasons.map(({ why, revisit, refs }) => ({
    why,
    revisit,
    refs: refs
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  }));
  const body: DirectionBody = { kind, title, statement, reasons };
  for (const [key] of extras[kind]) if (draft[key]) body[key] = draft[key];
  if (kind !== "inquiry") body.priority = Number(draft.priority);
  if (kind === "goal" && draft.parent?.trim()) body.parent = draft.parent.trim();
  if (kind === "inquiry" && draft.verdict) body.verdict = draft.verdict;
  return body;
}
function publication(draft: Draft): DirectionPublish {
  const { kind, scope, expected, base, change } = draft;
  return {
    slug: slugOf(draft),
    scope,
    expected,
    body: content(draft),
    ...(change && { change }),
    ...(kind === "inquiry" ? { action: "investigate" } : { action: "propose", base }),
  };
}

// Each window keeps its own unfinished work, including drafts whose starting edition is no longer current.
function storageKey() {
  return personalKey(`direction-drafts:${networkSplit ? "network-split" : pane ? "split" : "main"}:${session()?.cwd}`);
}
function load(): Draft[] {
  try {
    const records: unknown = JSON.parse(sessionStorage.getItem(storageKey()) ?? "[]");
    return Array.isArray(records)
      ? records.filter((d) => Object.hasOwn(labels, d?.kind) && Array.isArray(d.reasons))
      : [];
  } catch {
    return [];
  }
}
function useDrafts(props: Props) {
  const [others, setOthers] = useState(load);
  const [draft, setDraft] = useState(() => begin(props));
  const [dirty, setDirty] = useState(false);
  const [failed, setFailed] = useState(false);
  function save(entries: Draft[]) {
    try {
      if (entries.length) sessionStorage.setItem(storageKey(), JSON.stringify(entries));
      else sessionStorage.removeItem(storageKey());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  function update(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    setDirty(true);
    save([next, ...others]);
  }
  function resume(index: number) {
    const current = others[index]!;
    const rest = others.filter((_, i) => index !== i);
    if (dirty) rest.unshift(draft);
    setOthers(rest);
    setDraft(current);
    setDirty(true);
    save([current, ...rest]);
  }
  return { others, draft, failed, dirty, update, resume, forget: () => save(others) };
}
type Update = (patch: Partial<Draft>) => void;
function Reasons({ draft, update }: { draft: Draft; update: Update }) {
  const { reasons } = draft;
  const section = useRef<HTMLElement>(null);
  function append() {
    update({ reasons: [...reasons, reason()] });
    requestAnimationFrame(() =>
      section.current?.querySelector<HTMLTextAreaElement>(`[name="why-${reasons.length}"]`)?.focus(),
    );
  }
  return (
    <section ref={section} className="form">
      {reasons.map((r, i) => {
        function revise(key: keyof typeof r, value: string) {
          update({ reasons: reasons.map((item, n) => (i === n ? { ...item, [key]: value } : item)) });
        }
        const field = (key: keyof typeof r) => ({
          value: r[key],
          name: `${key}-${i}`,
          onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => revise(key, e.target.value),
        });
        function remove() {
          if (Object.values(r).some(Boolean) && !confirm(`Remove reason ${i + 1} and its evidence?`)) return;
          update({ reasons: reasons.filter((_, n) => n !== i) });
        }
        return (
          <div className="form direction-reason" key={i}>
            <div className="direction-edit-line">
              <h2>{reasons.length > 1 ? `Reason ${i + 1}` : "Reason"}</h2>
              {reasons.length > 1 && (
                <button type="button" className="link" onClick={remove}>
                  Remove
                </button>
              )}
            </div>
            <div className="direction-pair">
              <label>
                Why this matters
                <textarea
                  {...field("why")}
                  required
                  maxLength={1000}
                  rows={2}
                  placeholder="What experience or assumption led here?"
                />
              </label>
              <label>
                When to reconsider
                <textarea
                  {...field("revisit")}
                  required
                  maxLength={1000}
                  rows={2}
                  placeholder="What would change your mind?"
                />
              </label>
            </div>
            <label>
              Evidence · up to 8 references, one per line
              {draft.kind !== "inquiry" || !draft.verdict ? " · optional" : ""}
              <textarea
                {...field("refs")}
                rows={1}
                spellCheck={false}
                autoCapitalize="none"
                placeholder="task:42 or an exact revision like decision:7@1"
              />
            </label>
            {draft.kind === "inquiry" && (
              <Pick
                key={draft.scope}
                draft={draft}
                choose={(ref) =>
                  revise("refs", [...new Set([...r.refs.trim().split("\n"), ref])].filter(Boolean).join("\n"))
                }
              />
            )}
          </div>
        );
      })}
      {reasons.length < 12 && (
        <button type="button" className="link" onClick={append}>
          Add reason
        </button>
      )}
    </section>
  );
}
function Address({ draft, update }: { draft: Draft; update: Update }) {
  if (draft.ref)
    return (
      <div className="direction-edit-origin">
        Revising <code>{draft.ref}</code> · {draft.scope}
        {draft.base && draft.base !== draft.ref && (
          <div>
            Based on <code>{draft.base}</code>
          </div>
        )}
      </div>
    );
  return (
    <div className="direction-pair">
      <label>
        Scope
        <input
          name="scope"
          value={draft.scope}
          placeholder="workspace or /absolute/directory"
          spellCheck={false}
          autoCapitalize="none"
          required
          onChange={(e) => update({ scope: e.target.value })}
        />
        <small>Use workspace or an absolute directory path.</small>
      </label>
      <label>
        Permanent slug
        <input
          name="slug"
          value={slugOf(draft)}
          required
          spellCheck={false}
          autoCapitalize="none"
          maxLength={64}
          placeholder="From title"
          pattern={directionSlug.source.replace("9-]", "9\\-]")}
          title="Start with a lowercase letter or digit. Use lowercase letters, digits and hyphens."
          onChange={(e) => update({ slug: e.target.value })}
        />
      </label>
    </div>
  );
}
type Editing = { draft: Draft; update: Update };
function Pick({ draft, choose }: { draft: Draft; choose: (ref: string) => void }) {
  const [entries, set] = useState<DirectionEdition[]>();
  const [pending, wait] = useState(false);
  const [error, show] = useState("");
  const parent = draft.kind === "goal";
  const select = useRef<HTMLSelectElement>(null);
  const label = parent ? "Choose a parent goal" : "Cite a principle or goal";
  async function suggest() {
    wait(true);
    show("");
    try {
      const result = await listDirections({
        status: "active",
        scope: draft.scope,
        ...(parent && { kind: "goal" }),
        limit: 100,
      });
      set(result.entries);
      requestAnimationFrame(() => select.current?.focus());
    } catch {
      show("Could not load suggestions. Check the scope or paste an exact reference.");
    } finally {
      wait(false);
    }
  }
  if (!entries)
    return (
      <div className="direction-edit-line">
        <button type="button" className="link" disabled={pending} onClick={suggest}>
          {pending ? "Loading…" : label}
        </button>
        {error && <small>{error}</small>}
      </div>
    );
  const choices = entries.filter((e) => e.slug !== draft.slug);
  if (!choices.length)
    return <small>No applicable {parent ? "parent goals" : "principles or goals"} in this scope.</small>;
  return (
    <select
      className="direction-pick"
      ref={select}
      aria-label={label}
      value=""
      onChange={(e) => choose(e.target.value)}
    >
      <option value="" disabled>
        {label}
      </option>
      {choices.map((e) => (
        <option key={e.ref} value={e.ref}>
          {labels[e.kind]} · {e.title} · {e.slug}@{e.revision}
        </option>
      ))}
    </select>
  );
}
function Parent({ draft, update }: Editing) {
  return (
    <div className="form direction-parent">
      <label>
        Parent goal · optional
        <input
          name="parent"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Exact live goal reference"
          value={draft.parent ?? ""}
          onChange={(e) => update({ parent: e.target.value })}
        />
      </label>
      <Pick key={draft.scope} draft={draft} choose={(parent) => update({ parent })} />
    </div>
  );
}
function detail([key, name, hint]: Detail, { draft, update }: Editing, required = true) {
  return (
    <label key={key}>
      {name}
      {!required ? " · optional" : ""}
      <textarea
        name={key}
        value={draft[key] ?? ""}
        onChange={(e) => update({ [key]: e.target.value })}
        placeholder={hint}
        required={required}
        rows={2}
        maxLength={["test", "result", "next"].includes(key) ? 2000 : 1000}
      />
    </label>
  );
}
function Proposal(props: Editing) {
  const { draft, update } = props;
  return (
    <>
      {draft.kind === "principle" ? (
        detail(example[0], props)
      ) : (
        <div className="direction-pair">{goal.map((item) => detail(item, props))}</div>
      )}
      <div className="direction-pair">
        <label>
          Priority
          <input
            type="number"
            min={1}
            max={999}
            required
            name="priority"
            placeholder="1–999"
            value={draft.priority}
            onChange={(e) => update({ priority: e.target.value })}
          />
          <small>Lower numbers come first. Ties are equal.</small>
        </label>
        {draft.kind === "goal" && <Parent {...props} />}
      </div>
    </>
  );
}
function hasResult(draft: Draft) {
  return Boolean(draft.verdict || draft.result?.trim() || draft.guardrailResult?.trim());
}
function Research(props: Editing) {
  const { draft, update } = props;
  const reporting = hasResult(draft);
  const measured = Boolean(draft.guardrailResult || measures.some(([key]) => draft[key]));
  return (
    <>
      <div className="direction-pair">{investigation.map((item) => detail(item, props))}</div>
      <details open={measured || undefined}>
        <summary>Measures and guardrails{reporting && measured ? "" : " · optional"}</summary>
        <div className="direction-pair">
          {measures.map((item) => detail(item, props, reporting && measured && item[0] !== "target"))}
        </div>
      </details>
      <section className="form direction-findings">
        <h2>Findings</h2>
        <small>
          {draft.ref
            ? "To link results to a prior plan, keep its claim, test, threshold, measures and cited direction unchanged."
            : "Publish without results to record your plan first. Results included now are retrospective."}{" "}
          A verdict is a recommendation. To give one, cite a principle or goal under Evidence.
        </small>
        <div className="direction-pair">
          {detail(findings[0], props, reporting)}
          <label>
            Verdict · optional
            <select
              name="verdict"
              value={draft.verdict}
              onChange={(e) => update({ verdict: e.target.value as Draft["verdict"] })}
            >
              <option value="">No verdict yet</option>
              <option value="adopt">Adopt</option>
              <option value="adapt">Adapt</option>
              <option value="reject">Reject</option>
              <option value="ask">Ask</option>
            </select>
          </label>
          {detail(findings[2], props, Boolean(draft.verdict))}
          {measured && detail(findings[1], props, reporting)}
        </div>
      </section>
    </>
  );
}
function Page({ draft, update }: Editing) {
  const { kind } = draft;
  function field(key: "title" | "statement" | "change") {
    return {
      name: key,
      value: draft[key] ?? "",
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
        update({ [key]: key === "title" ? e.target.value.replace(/[\r\n]+/g, " ") : e.target.value }),
    };
  }
  return (
    <>
      {draft.ref ? (
        <Address draft={draft} update={update} />
      ) : (
        <div role="group" aria-label="Kind" className="direction-kinds">
          {(Object.keys(labels) as Kind[]).map((k) => (
            <button type="button" className="btn" key={k} aria-pressed={kind === k} onClick={() => update({ kind: k })}>
              {labels[k]}
            </button>
          ))}
        </div>
      )}
      {draft.source && (
        <small>
          Started from <code>{draft.source}</code>
        </small>
      )}
      <textarea
        {...field("title")}
        aria-label="Title"
        className="direction-edit-title"
        maxLength={120}
        required
        rows={1}
        placeholder="Title"
      />
      <label>
        {statements[kind][0]}
        <textarea {...field("statement")} rows={3} required maxLength={600} placeholder={statements[kind][1]} />
      </label>
      {kind === "inquiry" ? <Research draft={draft} update={update} /> : <Proposal draft={draft} update={update} />}
      <Reasons draft={draft} update={update} />
      {draft.ref ? (
        <label>
          What changed and why?
          <textarea {...field("change")} maxLength={1000} required rows={2} />
        </label>
      ) : (
        <Address draft={draft} update={update} />
      )}
    </>
  );
}
function headline(draft: Draft) {
  return draft.ref
    ? `Revise ${labels[draft.kind].toLowerCase()}`
    : draft.kind === "inquiry"
      ? "New research"
      : "New proposal";
}
function submitLabel(busy: boolean, draft: Draft) {
  return busy ? "Sending…" : draft.kind === "inquiry" ? "Publish" : "Propose";
}
function warningText(failed: boolean, live: boolean, error: string) {
  return [
    failed && "Draft could not be saved. Copy your work before leaving.",
    !live && "Disconnected. You can still write.",
    error,
  ]
    .filter(Boolean)
    .join("\n");
}
function valid(form: HTMLFormElement) {
  for (const field of form.querySelectorAll("textarea")) {
    const tooMany = field.name.startsWith("refs-") && field.value.split("\n").filter((line) => line.trim()).length > 8;
    field.setCustomValidity(
      tooMany
        ? "Use at most 8 references per reason."
        : field.value && !field.value.trim()
          ? "Enter more than spaces."
          : "",
    );
  }
  return form.reportValidity();
}
export function DirectionEditor(props: Props) {
  const { draft, dirty, others, update, resume, forget, failed } = useDrafts(props);
  const live = useContext(Live);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  function discard() {
    if (confirm("Discard this unpublished draft?")) {
      forget();
      props.onClose();
    }
  }
  async function publish() {
    if (!live || busy || !form.current || !valid(form.current)) return;
    setBusy(true);
    setError("");
    try {
      const result = await publishDirection(publication(draft));
      if (!form.current) return;
      if (result.applied && result.ref) {
        forget();
        props.onPublished(result.ref);
        return;
      }
      setError(
        `${result.text} Keep this draft and revise the latest edition${draft.ref ? "." : ", or choose another slug."}`,
      );
    } catch (err) {
      setError(`Publication not confirmed. ${String(err)}`);
    } finally {
      setBusy(false);
    }
  }
  function open(index: number) {
    resume(index);
    setError("");
    form.current!.scrollTop = 0;
  }
  const warning = warningText(failed, live, error);
  return (
    <div className="direction-editor">
      <div className="direction-edit-line">
        <strong>{headline(draft)}</strong>
        {others.length > 0 && (
          <select aria-label="Resume draft" value="" disabled={busy} onChange={(e) => open(Number(e.target.value))}>
            <option disabled value="">
              Resume draft ({others.length})
            </option>
            {others.map((d, i) => (
              <option key={i} value={i}>
                {labels[d.kind]} · {d.title || "Untitled"}
                {d.ref && ` · ${d.ref}`}
              </option>
            ))}
          </select>
        )}
      </div>
      <form ref={form} onSubmit={(e) => e.preventDefault()}>
        <fieldset className="form" disabled={busy}>
          <Page
            draft={draft}
            update={(patch) => {
              setError("");
              update(patch);
            }}
          />
        </fieldset>
      </form>
      {warning && <div role="alert">{warning}</div>}
      <div className="direction-edit-line">
        {dirty && (
          <button className="link" disabled={busy} onClick={discard}>
            Discard
          </button>
        )}
        {dirty && !failed && <small>Draft saved in this tab</small>}
        <button className="btn" disabled={busy} onClick={props.onClose}>
          {dirty && !failed ? "Keep draft" : "Close"}
        </button>
        <button className="btn primary" disabled={!live || busy} aria-busy={busy} onClick={publish}>
          {submitLabel(busy, draft)}
        </button>
      </div>
    </div>
  );
}
