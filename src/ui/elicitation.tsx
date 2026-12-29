import { messageEnterHint, tapToSend } from "./mobile-writing.ts";
// The host owns the schema and final validation. Inputs hold typed values locally, never infer an answer from prose.
import { viewBlocks } from "../apps/validate.ts";
import { DecisionStudio } from "./decision-studio.tsx";
import { DecisionVoices } from "./decision-voices.tsx";
import { DecisionReview, type Review } from "./decision-review.tsx";
import { forMe } from "./identity.ts";
import { DecisionVisual } from "./decision-visual.tsx";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { validateDecisionFeedback, validateElicitationAnswer } from "../core/elicitation.ts";
import type { Elicitation, ElicitationAnswer, ElicitationField } from "../core/elicitation.ts";
import type { Consultation } from "../core/consultation.ts";
import type { HostState } from "./api.ts";
import { DecisionField, DecisionOption, DecisionOptions } from "./decision-fields.tsx";
import { useDecisionDraft, decisionFeedback, type DecisionDraft } from "./decision-drafts.ts";
import { displayElicitationValue } from "./elicitation-value.ts";
import { DecisionNotice, useDecisionWrite } from "./decision-write.tsx";
import { Live } from "./facts.ts";
import { ReplyDraft } from "./views/decision-context.ts";
import { RefChip, Linked } from "./apps.tsx";
import { focusQuestion } from "./decision-outline.tsx";
import "./elicitation.css";

type Value = string | string[] | number | boolean;
type FieldProps = {
  suggestion?: boolean | undefined;
  field: ElicitationField;
  value: Value | undefined;
  set: (value: Value | undefined) => void;
};

type ChoiceField = Extract<ElicitationField, { kind: "choice" | "multi_choice" }>;
type ChoiceControlProps = Omit<FieldProps, "field"> & { field: ChoiceField };
function selectedValues(value: Value | undefined) {
  return Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
}
function OptionText({
  label,
  description,
  recommended,
}: {
  label: string;
  description?: string;
  recommended?: boolean;
}) {
  return (
    <span className="elicit-option-text">
      <span className="elicit-option-label">
        {label}
        {recommended && <small>Recommended</small>}
      </span>
      {description && <small>{description}</small>}
    </span>
  );
}

// A recommendation is advice, not a default. Mark it on the offered choices when all of it fits there.
function inlineRecommendation(field: ElicitationField) {
  if (field.kind === "boolean") return true;
  if (field.kind !== "choice" && field.kind !== "multi_choice") return false;
  const recommended = selectedValues(field.recommended);
  return recommended.length > 0 && recommended.every((v) => field.options.some((o) => o.value === v));
}

// Local editor errors (e.g. an empty Other or an unfinished exponent) can
// exist without a typed value. Keep them out of the shared answer payload.
function useEditorIssues() {
  return useState(() => new Map<string, string>());
}
const EditorIssues = createContext<ReturnType<typeof useEditorIssues> | null>(null);

function useEditorIssue(id: string, message: string) {
  const [, update] = useContext(EditorIssues)!;
  useLayoutEffect(() => {
    if (!message) return;
    update((prev) => new Map(prev).set(id, message));
    return () =>
      update((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
  }, [message, id, update]);
}

function ClearSelection({ clear, ranking }: { clear: () => void; ranking?: boolean }) {
  return (
    <button
      type="button"
      className="link"
      onClick={(event) => {
        const field = event.currentTarget.closest<HTMLFieldSetElement>(".elicit-field");
        const target = field?.querySelector<HTMLInputElement>("input:enabled") ?? field;
        target?.focus();
        clear();
      }}
    >
      {ranking ? "Clear ranking" : "Clear selection"}
    </button>
  );
}

// Keep locally typed whitespace while editing, but reflect an answer changed in a different decision surface.
function useCustomDraft(value: Value | undefined, custom: string[], set: FieldProps["set"]) {
  const signature = JSON.stringify(value);
  const last = useRef(signature);
  // A typed option key can check its matching row without turning it into an
  // independent selection. Keep the two sources separate while text changes.
  const fromText = useRef(new Set<string>());
  const [writing, setWriting] = useState(custom.join("\n"));
  const [other, setOther] = useState(custom.length > 0);
  useEffect(() => {
    if (last.current === signature) return;
    last.current = signature;
    fromText.current.clear();
    setWriting(custom.join("\n"));
    setOther(custom.length > 0);
  }, [signature]);
  const publish = (next: Value | undefined) => {
    last.current = JSON.stringify(next);
    set(next);
  };
  return { writing, setWriting, other, setOther, publish, fromText };
}

function Options({ field, value, set }: ChoiceControlProps) {
  const multi = field.kind === "multi_choice";
  const values = selectedValues(value);
  const fixed = new Set(field.options.map((option) => option.value));
  const custom = values.filter((v) => !fixed.has(v));
  const recommended = inlineRecommendation(field) ? selectedValues(field.recommended) : [];
  const { writing, setWriting, other, setOther, publish, fromText } = useCustomDraft(value, custom, set);
  const update = (selected: string[]) => publish(multi ? [...new Set(selected)] : selected[0]);
  const changeCustom = (enabled: boolean, text: string) => {
    setOther(enabled);
    setWriting(text);
    const checked = multi ? values.filter((v) => fixed.has(v) && !fromText.current.has(v)) : [];
    const typed = enabled ? customValues(text, multi) : [];
    fromText.current = new Set(typed.filter((v) => !checked.includes(v)));
    update([...checked, ...typed]);
  };
  function toggle(key: string, checked: boolean) {
    if (!multi) {
      setOther(false);
      update([key]);
      return;
    }
    if (!checked) {
      const next = writing
        .split("\n")
        .filter((line) => line.trim() !== key)
        .join("\n");
      setWriting(next);
      if (next !== writing && !next.trim()) setOther(false);
      fromText.current.delete(key);
    }
    update(checked ? [...values, key] : values.filter((v) => v !== key));
  }
  return (
    <DecisionOptions>
      {field.options.map((option, index) => (
        <DecisionOption key={option.value} value={option.value}>
          <label className="elicit-option">
            <input
              type={multi ? "checkbox" : "radio"}
              name={`field-${field.id}`}
              value={option.value}
              checked={values.includes(option.value) && (multi || !other)}
              required={!multi && !other && field.required !== false && index === 0}
              onChange={(event) => toggle(option.value, event.target.checked)}
            />
            <OptionText {...option} recommended={recommended.includes(option.value)} />
          </label>
        </DecisionOption>
      ))}
      {field.allowCustom && (
        <CustomOption field={field} multi={multi} other={other} writing={writing} change={changeCustom} />
      )}
      {field.required === false && (value !== undefined || other) && (
        <ClearSelection
          clear={() => {
            setOther(false);
            setWriting("");
            fromText.current.clear();
            publish(undefined);
          }}
        />
      )}
    </DecisionOptions>
  );
}

function CustomOption({
  field,
  multi,
  other,
  writing,
  change,
}: {
  field: ChoiceField;
  multi: boolean;
  other: boolean;
  writing: string;
  change: (enabled: boolean, text: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const message = other && !writing.trim() ? "Enter a value or choose another option." : "";
  useEditorIssue(field.id, message);
  useLayoutEffect(() => input.current?.setCustomValidity(message), [message]);
  return (
    <>
      <label className="elicit-option">
        <input
          type={multi ? "checkbox" : "radio"}
          name={`field-${field.id}`}
          checked={other}
          onChange={(event) => change(event.target.checked, writing)}
        />
        <span>Other {multi ? "values" : "value"}</span>
      </label>
      {other && (
        <textarea
          ref={input}
          aria-label={`Other ${field.label}`}
          rows={multi ? 3 : 1}
          required
          value={writing}
          placeholder={multi ? "One value per line" : "Your value"}
          onChange={(event) => change(true, event.target.value)}
        />
      )}
    </>
  );
}

function customValues(text: string, multi: boolean) {
  return [...new Set((multi ? text.split("\n") : [text]).map((v) => v.trim()).filter(Boolean))];
}

function Ranking({ field, value, set }: FieldProps) {
  if (field.kind !== "ranked_choice") return null;
  const order = Array.isArray(value) ? value : field.options.map((option) => option.value);
  const move = (index: number, delta: number) => {
    const next = [...order];
    [next[index], next[index + delta]] = [next[index + delta]!, next[index]!];
    set(next);
  };
  return (
    <>
      <ol className="elicit-ranking" aria-label="Preference order">
        {order.map((v, index) => {
          const option = field.options.find((o) => o.value === v);
          return (
            <li key={v}>
              <div className="elicit-rank-row">
                <span className="elicit-option-text">
                  {option?.label ?? v}
                  {option?.description && <small>{option.description}</small>}
                </span>
                <div className="elicit-rank-buttons">
                  <button
                    type="button"
                    className="btn small"
                    aria-label={`Move ${option?.label ?? v} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    aria-label={`Move ${option?.label ?? v} down`}
                    disabled={index === order.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {value === undefined ? (
        <button type="button" className="btn small" onClick={() => set(order)}>
          Use this order
        </button>
      ) : (
        field.required === false && <ClearSelection ranking clear={() => set(undefined)} />
      )}
    </>
  );
}

function BooleanOptions({
  field,
  value,
  set,
}: Omit<FieldProps, "field"> & { field: Extract<ElicitationField, { kind: "boolean" }> }) {
  return (
    <DecisionOptions boolean>
      {[true, false].map((v) => (
        <DecisionOption key={String(v)} value={v}>
          <label className="elicit-option">
            <input
              type="radio"
              name={`field-${field.id}`}
              checked={value === v}
              required={field.required !== false && v}
              onChange={() => set(v)}
            />
            <OptionText label={v ? "Yes" : "No"} recommended={field.recommended === v} />
          </label>
        </DecisionOption>
      ))}
      {field.required === false && value !== undefined && <ClearSelection clear={() => set(undefined)} />}
    </DecisionOptions>
  );
}

function NumberEditor({
  field,
  value,
  set,
}: Omit<FieldProps, "field"> & { field: Extract<ElicitationField, { kind: "number" }> }) {
  const [incomplete, setIncomplete] = useState(false);
  useEditorIssue(field.id, incomplete && value === undefined ? "Finish entering the number." : "");
  return (
    <input
      type="number"
      onInput={(event) => setIncomplete(event.currentTarget.validity.badInput)}
      step="any"
      min={field.min}
      max={field.max}
      aria-label={field.label}
      required={field.required !== false}
      value={typeof value === "number" ? value : ""}
      onChange={(event) => set(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)}
    />
  );
}

function Scalar({ field, value, set, suggestion }: FieldProps) {
  const required = field.required !== false;
  switch (field.kind) {
    case "text":
      return (
        <textarea
          aria-label={field.label}
          required={required}
          maxLength={12000}
          rows={3}
          placeholder={suggestion ? "Suggest a value…" : "Write your answer…"}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => set(event.target.value || undefined)}
        />
      );
    case "number":
      return <NumberEditor field={field} value={value} set={set} />;
    case "boolean":
      return <BooleanOptions field={field} value={value} set={set} />;
    default:
      return null;
  }
}

function choiceLimits(field: Extract<ElicitationField, { kind: "multi_choice" }>) {
  const min = field.min ?? (field.required === false ? 0 : 1);
  const max = field.max ?? (field.allowCustom ? 100 : field.options.length);
  return { min, max };
}

// Editing hints only. A missing optional value and an explicit empty selection
// are different answers. Final validation still runs on the complete draft.
function draftIssue(field: ElicitationField, value: Value | undefined, issues: Map<string, string>) {
  if (issues.has(field.id)) return issues.get(field.id);
  if (value === undefined) return;
  if (field.kind === "number" && typeof value === "number") return numberIssue(field, value);
  if (typeof value === "string" && !value.trim()) return "Enter an answer, not just spaces.";
  return choiceIssue(field, value);
}

function numberIssue(field: Extract<ElicitationField, { kind: "number" }>, value: number) {
  if (field.min !== undefined && value < field.min) return `Enter ${field.min} or more.`;
  if (field.max !== undefined && value > field.max) return `Enter ${field.max} or less.`;
  return undefined;
}

function choiceIssue(field: ElicitationField, value: Value) {
  if (field.kind !== "choice" && field.kind !== "multi_choice") return;
  const values = selectedValues(value);
  if (values.some((v) => v.length > 12000)) return "Keep each value to 12,000 characters or fewer.";
  if (field.kind === "choice") return;
  const { min, max } = choiceLimits(field);
  if (values.length < min) return `Select ${min - values.length} more.`;
  if (values.length > max) return `Remove ${values.length - max}.`;
  return undefined;
}

function draftHint(field: ElicitationField, value: Value | undefined) {
  if (field.kind === "multi_choice") {
    const { min, max } = choiceLimits(field);
    const count = selectedValues(value).length;
    const range = min === max ? min : `${min}–${max}`;
    return `Choose ${range} ${max === 1 ? "option" : "options"} · ${count} selected`;
  }
  if (field.kind === "ranked_choice") {
    return value === undefined ? "Order not yet in draft" : "Draft order · first choice at the top";
  }
  if (field.kind !== "number") return;
  const { min, max } = field;
  if (min === undefined) return max === undefined ? undefined : `At most ${max}`;
  return max === undefined ? `At least ${min}` : `From ${min} to ${max}`;
}

function FieldControls({ disabled, ...props }: FieldProps & { disabled: boolean }) {
  const { field, value } = props;
  const hintId = useId();
  const [issues] = useContext(EditorIssues)!;
  const issue = draftIssue(field, value, issues);
  const hint = draftHint(field, value);
  return (
    <fieldset
      className="elicit-field"
      tabIndex={-1}
      disabled={disabled}
      aria-describedby={hintId}
      aria-invalid={issue ? true : undefined}
    >
      <legend className="decision-sr-only">
        {field.label} {field.required === false && <small>optional</small>}
      </legend>
      <div className="df-draft-state" id={hintId} role="status">
        {hint && <span>{hint}</span>}
        {issue && <span className="df-failure">{issue}</span>}
      </div>
      <Scalar {...props} />
      {(field.kind === "choice" || field.kind === "multi_choice") && <Options {...props} field={field} />}
      <Ranking {...props} />
      {field.recommended !== undefined && !inlineRecommendation(field) && (
        <p className="elicit-help">Recommended: {displayElicitationValue(field, field.recommended)}</p>
      )}
    </fieldset>
  );
}

// The disclosure belongs to the writer. Deriving `open` from its text folds the
// editor (and loses focus) on deleting the last character.
function DraftDisclosure({
  className,
  value,
  title,
  children,
}: {
  className: string;
  value: string;
  title: React.ReactNode;
  children: React.ReactNode;
}) {
  const [initiallyOpen] = useState(() => Boolean(value.trim()));
  return (
    <details className={className} open={initiallyOpen}>
      <summary>
        {title}
        {value.trim() && <bdi className="folded-note">{value}</bdi>}
      </summary>
      {children}
    </details>
  );
}

function FieldFeedback({
  field,
  value,
  set,
}: {
  field: ElicitationField;
  value: string;
  set: (value: string) => void;
}) {
  return (
    <DraftDisclosure
      className="decision-field-feedback"
      value={value}
      title={value.trim() ? "Condition or note" : "Add a condition or note"}
    >
      <textarea
        aria-label={`Feedback on ${field.label}`}
        rows={2}
        maxLength={4000}
        value={value}
        onChange={(event) => set(event.target.value)}
        placeholder="Why, a constraint, or a note for the agents…"
      />
    </DraftDisclosure>
  );
}

type ElicitationFormProps = {
  elicitation: Elicitation;
  onDone: (receipt: string) => void;
  consultation?: Consultation | undefined;
  state?: HostState | undefined;
  compact?: boolean | undefined;
};
function useElicitationForm({ elicitation, consultation, onDone }: ElicitationFormProps) {
  const live = useContext(Live);
  const { spec } = elicitation;
  const revision = elicitation.revision ?? 1;
  const authority = forMe(elicitation.targetPerson?.id);
  const { draft, update } = useDecisionDraft(`elicitation:${elicitation.id}:${revision}`, spec);
  const [review, setReview] = useState<Review>();
  const draftHeading = useRef<HTMLElement>(null);
  const focusDraft = useRef(false);
  useLayoutEffect(() => {
    const heading = draftHeading.current;
    if (!focusDraft.current || !heading) return;
    focusDraft.current = false;
    const details = heading.closest("details");
    if (details) details.open = true;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start" });
  }, [draft]);
  const needsReview = !!(draft.imported || revision > 1 || spec.presentations?.length);
  const [error, setError] = useState("");
  const status = useDecisionWrite(elicitation, onDone);
  const unavailable = !live || status.locked;
  const disabled = unavailable || consultation?.phase === "followup";
  function set(field: string, value: Value | undefined) {
    const next = { ...draft.answer };
    if (value === undefined) delete next[field];
    else next[field] = value;
    update({ answer: next });
    setError("");
  }
  function cancel() {
    if (!authority || unavailable || !confirm("Cancel decision without answering?")) return;
    setError("");
    void status.commit("cancel");
  }
  function propose(patch: ElicitationAnswer, source = "Suggested configuration") {
    if (disabled || review || !Object.keys(patch).length) return;
    try {
      validateElicitationAnswer(spec, patch, true);
      setReview({ kind: "proposal", source, patch, draft });
    } catch (failure) {
      setError(String(failure));
    }
  }
  function submit() {
    if (!authority || disabled || review) return;
    try {
      validateElicitationAnswer(spec, draft.answer);
      const feedback = decisionFeedback(draft);
      if (feedback) validateDecisionFeedback(spec, feedback);
    } catch (error) {
      return setError(error instanceof Error ? error.message : String(error));
    }
    if (needsReview) setReview({ kind: "answer", draft });
    else void record(draft);
  }
  function accept() {
    if (disabled || !review) return;
    setReview(undefined);
    if (review.kind === "answer") void record(review.draft);
    else {
      focusDraft.current = true;
      update({ answer: { ...review.draft.answer, ...review.patch }, imported: true });
      setError("");
    }
  }
  function record(snapshot: DecisionDraft) {
    if (!authority || disabled) return;
    setError("");
    void status.commit("answer", { answer: snapshot.answer, feedback: decisionFeedback(snapshot) });
  }
  return {
    authority,
    draftHeading,
    needsReview,
    review,
    propose,
    accept,
    setReview,
    draft,
    update,
    error,
    sending: status.sending,
    status,
    unavailable,
    disabled,
    set,
    cancel,
    submit,
  };
}
type FormState = ReturnType<typeof useElicitationForm>;
function fieldNote(notes: Record<string, string>, id: string) {
  return Object.hasOwn(notes, id) ? notes[id]! : "";
}

// Advice may omit even required questions. Keep the actual constraints on supplied values.
function suggestionField(field: ElicitationField): ElicitationField {
  return { ...field, required: false, ...(field.kind === "multi_choice" && { min: choiceLimits(field).min }) };
}
type SuggestionForm = Pick<FormState, "draft" | "set" | "disabled"> & { authority: false };
export function SuggestionFields({ spec, form }: { spec: Elicitation["spec"]; form: SuggestionForm }) {
  const editors = useEditorIssues();
  return (
    <EditorIssues.Provider value={editors}>
      <ElicitationFields spec={spec} form={form} compact partial />
    </EditorIssues.Provider>
  );
}

function ElicitationFields({
  spec,
  form,
  consultation,
  state,
  compact,
  partial,
}: {
  spec: Elicitation["spec"];
  form: FormState | SuggestionForm;
  partial?: boolean;
  consultation?: Consultation | undefined;
  state?: HostState | undefined;
  compact?: boolean | undefined;
}) {
  const { draft, disabled, set } = form;
  return (
    <div className="elicit-fields">
      {spec.fields.map((field, index) => (
        <DecisionField
          key={field.id}
          position={spec.fields.length > 1 ? index + 1 : undefined}
          note={
            form.authority &&
            spec.fields.length > 1 && (
              <fieldset disabled={disabled} className="decision-feedback-controls">
                <FieldFeedback
                  field={field}
                  value={fieldNote(draft.feedback, field.id)}
                  set={(text) => form.update({ feedback: { ...draft.feedback, [field.id]: text } })}
                />
              </fieldset>
            )
          }
          draft={Object.hasOwn(draft.answer, field.id) ? draft.answer[field.id] : undefined}
          field={field}
          consultation={consultation}
          state={state}
          compact={compact}
        >
          <FieldControls
            suggestion={partial}
            field={partial ? suggestionField(field) : field}
            value={Object.hasOwn(draft.answer, field.id) ? draft.answer[field.id] : undefined}
            set={(value) => set(field.id, value)}
            disabled={disabled}
          />
        </DecisionField>
      ))}
    </div>
  );
}
function draftRow(field: ElicitationField, answer: ElicitationAnswer, issues: Map<string, string>) {
  const value = Object.hasOwn(answer, field.id) ? answer[field.id] : undefined;
  const issue = draftIssue(field, value, issues);
  const missing = !issue && value === undefined && field.required !== false;
  return { field, value, missing, issue };
}

function editFromPreview(button: HTMLButtonElement, index: number) {
  const details = button.closest<HTMLDetailsElement>(".elicit-preview");
  if (details) details.open = false;
  if (!button.form) return;
  const question = button.form.querySelectorAll(".elicit-fields > .decision-field")[index];
  const other = question?.querySelector<HTMLTextAreaElement>(".elicit-options textarea:invalid:enabled");
  if (other) other.focus();
  else focusQuestion(button.form, index);
}

function DraftReceipt({ form, spec }: { form: FormState; spec: Elicitation["spec"] }) {
  const { answer, feedback, rationale } = form.draft;
  const [issues] = useContext(EditorIssues)!;
  const rows = spec.fields.map((field) => draftRow(field, answer, issues));
  const first = rows.findIndex((row) => row.issue || row.missing);
  const remaining = rows.filter((row) => row.missing).length;
  const invalid = rows.filter((row) => row.issue).length;
  const status = invalid
    ? `${invalid + remaining} to check`
    : remaining
      ? `${remaining} required left`
      : "Not submitted";
  return (
    <div className="elicit-progress">
      <details className="elicit-preview">
        <summary>
          Draft summary <span className="count">{status}</span>
        </summary>
        <dl>
          {rows.map(({ field, value, issue, missing }, index) => (
            <div key={field.id}>
              <dt>
                <button type="button" className="link" onClick={(event) => editFromPreview(event.currentTarget, index)}>
                  <span className="df-position" aria-hidden="true">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <bdi>{field.label}</bdi>
                </button>
              </dt>
              <dd>
                {value === undefined ? (missing ? "Required" : "Not answered") : displayElicitationValue(field, value)}
                {issue && <span className="df-failure">{issue}</span>}
              </dd>
              {fieldNote(feedback, field.id).trim() && <dd className="elicit-help">{feedback[field.id]}</dd>}
            </div>
          ))}
          {rationale.trim() && (
            <div>
              <dt>Rationale</dt>
              <dd>{rationale}</dd>
            </div>
          )}
        </dl>
      </details>
      {first >= 0 && rows.length > 1 && (
        <button
          type="button"
          className="link elicit-resume"
          aria-label={`Go to ${String(first + 1).padStart(2, "0")}: ${rows[first]!.field.label}`}
          onClick={(event) => editFromPreview(event.currentTarget, first)}
        >
          Go to {String(first + 1).padStart(2, "0")}
        </button>
      )}
    </div>
  );
}

function FormActions({
  form,
  consultation,
  spec,
}: {
  form: FormState;
  consultation?: Consultation | undefined;
  spec: Elicitation["spec"];
}) {
  const { error, sending, status, unavailable, disabled, cancel } = form;
  const submitLabel = form.needsReview ? "Review answer" : "Submit answer";
  return (
    <div className="elicit-actions">
      {error && (
        <p className="refused" role="alert">
          {error}
        </p>
      )}
      <DecisionNotice status={status} />
      {(spec.fields.length > 1 || consultation || spec.visual) && !status.locked && (
        <DraftReceipt form={form} spec={spec} />
      )}
      {(!status.locked || sending) && (
        <div className="act">
          <button type="button" className="link" disabled={unavailable} onClick={() => void cancel()}>
            Cancel decision
          </button>
          <button className="btn primary send" type="submit" disabled={disabled}>
            {sending ? "Recording…" : submitLabel}
          </button>
        </div>
      )}
    </div>
  );
}
export function ElicitationForm(props: ElicitationFormProps) {
  const { id, revision } = props.elicitation;
  // Reset custom editors, frames and open confirmation dialogs together on revision.
  return <RevisionForm key={`${id}:${revision ?? 1}`} {...props} />;
}

function RevisionForm(props: ElicitationFormProps) {
  const { elicitation, consultation, state } = props;
  const { spec } = elicitation;
  const form = useElicitationForm(props);
  return (
    <>
      <DecisionVisual visual={spec.visual} />
      {!!spec.refs?.length && (
        <section className="refs">
          <span className="label">Evidence</span>
          {spec.refs.map((ref) => (
            <RefChip key={ref} value={ref} />
          ))}
        </section>
      )}
      {!consultation && (
        <>
          <DecisionStudio record={elicitation} draft={form.draft.answer} onPropose={form.propose} />
          <DecisionVoices record={elicitation} state={state} draft={form.draft.answer} onPropose={form.propose} />
        </>
      )}
      {form.review && (
        <DecisionReview
          record={elicitation}
          review={form.review}
          disabled={form.disabled}
          close={() => {
            form.setReview(undefined);
            if (document.activeElement === document.body) form.draftHeading.current?.focus();
          }}
          accept={form.accept}
        />
      )}
      {!consultation && form.authority && !form.needsReview && freeform(elicitation) ? (
        <ReplyEditor form={form} elicitation={elicitation} />
      ) : (
        <NativeEditor form={form} {...props} />
      )}
    </>
  );
}

// The title shorthand has one unadorned, required text field. Explicit custom
// fields and proposals keep the full editor, including its review safeguards.
export function freeform(record: Elicitation) {
  const { fields, visual, presentations } = record.spec;
  const field = fields[0];
  return (
    !record.consultationId &&
    !visual &&
    !presentations?.length &&
    fields.length === 1 &&
    field?.id === "answer" &&
    field.kind === "text" &&
    field.label === "Your answer" &&
    Object.keys(field).length === 3
  );
}

export function ReplyDescription({ record }: { record: Elicitation }) {
  const { draft, update } = useDecisionDraft(`elicitation:${record.id}:${record.revision ?? 1}`, record.spec);
  const description = useRef<HTMLDivElement>(null);
  const enabled = record.status === "pending" && forMe(record.targetPerson?.id);
  const ref = `decision:${record.id}@${record.revision ?? 1}`;
  return (
    <div ref={description} key={ref} className="reply-description">
      {enabled && viewBlocks(record.spec.description!).length > 0 && (
        <small className="elicit-help">Forms and choices here only draft your answer.</small>
      )}
      <ReplyDraft.Provider
        value={(text) => {
          if (!enabled || !text.trim()) return;
          const existing = draft.answer.answer;
          update({ answer: { answer: existing ? `${existing}\n${text}` : text } });
          description.current?.parentElement
            ?.querySelector<HTMLTextAreaElement>(".elicit-form textarea[aria-label='Your answer']")
            ?.focus();
        }}
      >
        <Linked
          text={record.spec.description!}
          said={enabled && record.requester ? { ref, agent: record.requester } : null}
        />
      </ReplyDraft.Provider>
    </div>
  );
}

function ReplyEditor({ form, elicitation }: { form: FormState; elicitation: Elicitation }) {
  const value = form.draft.answer.answer;
  return (
    <form
      className="elicit-form elicit-reply"
      aria-busy={form.sending}
      onSubmit={(event) => {
        event.preventDefault();
        form.submit();
      }}
    >
      <div className="elicit-field">
        <textarea
          aria-label="Your answer"
          enterKeyHint={messageEnterHint}
          rows={3}
          required
          maxLength={12000}
          placeholder="Your answer…"
          disabled={form.disabled}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => form.set("answer", event.target.value || undefined)}
          onKeyDown={(event) => {
            if (tapToSend || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey)
              event.currentTarget.form?.requestSubmit();
          }}
        />
        {!tapToSend && <small>Enter to submit · Shift+Enter for a new line</small>}
      </div>
      <FormActions form={form} spec={elicitation.spec} />
    </form>
  );
}

type EditorProps = ElicitationFormProps & { form: FormState };
function NativeEditor(props: EditorProps) {
  const editors = useEditorIssues();
  return (
    <EditorIssues.Provider value={editors}>
      <EditorBody {...props} />
    </EditorIssues.Provider>
  );
}

function EditorBody({ form, elicitation, consultation, state, compact }: EditorProps) {
  const { spec } = elicitation;
  const inputs = (
    <ElicitationFields spec={spec} form={form} consultation={consultation} state={state} compact={compact} />
  );
  if (!form.authority)
    return (
      <details open className="elicit-suggestion">
        <summary ref={form.draftHeading}>Draft a suggestion</summary>
        <p className="elicit-help">
          Only <bdi>{elicitation.targetPerson?.name}</bdi> (person:{elicitation.targetPerson?.id}) can decide. You can
          attach these values to a contribution.
        </p>
        <form onSubmit={(event) => event.preventDefault()}>
          <div className="elicit-form">{inputs}</div>
        </form>
      </details>
    );
  return (
    <form
      className="elicit-form"
      data-simple={(!consultation && spec.fields.length === 1) || undefined}
      onKeyDown={(event) => {
        // A keyboard choice or number edit is not confirmation.
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}
      aria-busy={form.sending}
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit();
      }}
    >
      {form.needsReview && (
        <header className="elicit-draft-heading" ref={form.draftHeading} tabIndex={-1}>
          <h3>Your draft</h3>
          <span className="count" role="status">
            Revision {elicitation.revision ?? 1} · {form.draft.imported ? "Proposal applied · " : ""}
            {form.status.draftLabel}
          </span>
        </header>
      )}
      {inputs}
      <DraftDisclosure
        className="elicit-rationale"
        value={form.draft.rationale}
        title={
          <>
            Why this decision?{" "}
            {!form.draft.rationale.trim() && <span className="count">optional · shared with the agents</span>}
          </>
        }
      >
        <label className="decision-rationale">
          <span className="decision-sr-only">Why this decision?</span>
          <textarea
            rows={2}
            maxLength={12000}
            value={form.draft.rationale}
            disabled={form.disabled}
            onChange={(event) => form.update({ rationale: event.target.value })}
            placeholder="What should the agents understand about your choice?"
          />
        </label>
      </DraftDisclosure>
      <FormActions form={form} consultation={consultation} spec={spec} />
    </form>
  );
}
