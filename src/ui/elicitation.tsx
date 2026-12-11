// The host owns the schema and final validation. Inputs hold typed values locally, never infer an answer from prose.
import { useContext, useRef, useState, type ReactNode } from "react";
import { validateElicitationAnswer } from "../core/elicitation.ts";
import type { Elicitation, ElicitationField } from "../core/elicitation.ts";
import { openNeeds } from "./attention.ts";
import { When } from "./shell.tsx";
import { operation, showRefusal } from "./api.ts";
import { Live } from "./facts.ts";
import { RefChip } from "./instruments.tsx";
import "./elicitation.css";

type Value = string | string[] | number | boolean;
type Answer = Record<string, Value>;
type FieldProps = { field: ElicitationField; value: Value | undefined; set: (value: Value | undefined) => void };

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

function Options({ field, value, set }: ChoiceControlProps) {
  const multi = field.kind === "multi_choice";
  const values = selectedValues(value);
  const fixed = new Set(field.options.map((option) => option.value));
  const custom = values.filter((v) => !fixed.has(v));
  const recommended = inlineRecommendation(field) ? selectedValues(field.recommended) : [];
  const [writing, setWriting] = useState(custom.join("\n"));
  const [other, setOther] = useState(custom.length > 0);
  const update = (selected: string[]) => set(multi ? [...new Set(selected)] : selected[0]);
  const changeCustom = (enabled: boolean, text: string) => {
    setOther(enabled);
    setWriting(text);
    update([...(multi ? values.filter((v) => fixed.has(v)) : []), ...(enabled ? customValues(text, multi) : [])]);
  };
  return (
    <div className="elicit-options">
      {field.options.map((option, index) => (
        <label key={option.value} className="elicit-option">
          <input
            type={multi ? "checkbox" : "radio"}
            name={`field-${field.id}`}
            value={option.value}
            checked={values.includes(option.value) && (multi || !other)}
            required={!multi && !other && field.required !== false && index === 0}
            onChange={(event) => {
              if (!multi) setOther(false);
              update(
                multi
                  ? event.target.checked
                    ? [...values, option.value]
                    : values.filter((v) => v !== option.value)
                  : [option.value],
              );
            }}
          />
          <OptionText {...option} recommended={recommended.includes(option.value)} />
        </label>
      ))}
      {field.allowCustom && (
        <CustomOption field={field} multi={multi} other={other} writing={writing} change={changeCustom} />
      )}
      {field.required === false && (value !== undefined || other) && (
        <button
          type="button"
          className="link"
          onClick={() => {
            setOther(false);
            set(undefined);
          }}
        >
          Clear selection
        </button>
      )}
    </div>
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
      <p className="elicit-help">Order from most to least preferred.</p>
      <ol className="elicit-ranking">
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
        field.required === false && (
          <button type="button" className="link" onClick={() => set(undefined)}>
            Clear ranking
          </button>
        )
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
    <div className="elicit-boolean">
      {[true, false].map((v) => (
        <label key={String(v)} className="elicit-option">
          <input
            type="radio"
            name={`field-${field.id}`}
            checked={value === v}
            required={field.required !== false && v}
            onChange={() => set(v)}
          />
          <OptionText label={v ? "Yes" : "No"} recommended={field.recommended === v} />
        </label>
      ))}
      {field.required === false && value !== undefined && (
        <button type="button" className="link" onClick={() => set(undefined)}>
          Clear selection
        </button>
      )}
    </div>
  );
}

function Scalar({ field, value, set }: FieldProps) {
  const required = field.required !== false;
  switch (field.kind) {
    case "text":
      return (
        <textarea
          aria-label={field.label}
          required={required}
          rows={1}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => set(event.target.value || undefined)}
        />
      );
    case "number":
      return (
        <input
          type="number"
          step="any"
          aria-label={field.label}
          required={required}
          value={typeof value === "number" ? value : ""}
          onChange={(event) =>
            set(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)
          }
        />
      );
    case "boolean":
      return <BooleanOptions field={field} value={value} set={set} />;
    default:
      return null;
  }
}

export function displayElicitationValue(field: ElicitationField, value: Value) {
  const label = (v: string) =>
    "options" in field ? (field.options.find((option) => option.value === v)?.label ?? v) : v;
  if (Array.isArray(value))
    return value.length ? value.map(label).join(field.kind === "ranked_choice" ? " → " : ", ") : "None";
  return typeof value === "string" ? label(value) : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
}

function ChoiceLimits({ field }: { field: Extract<ElicitationField, { kind: "multi_choice" }> }) {
  const min = field.min ?? (field.required === false ? 0 : 1);
  const max = field.max ?? (field.allowCustom ? 100 : field.options.length);
  return (
    <p className="elicit-help">
      Choose {min === max ? min : `${min}–${max}`} {max === 1 ? "option" : "options"}.
    </p>
  );
}

function Field(props: FieldProps) {
  const { field } = props;
  return (
    <fieldset className="elicit-field">
      <legend>
        {field.label} {field.required === false && <small>optional</small>}
      </legend>
      {field.description && <p className="elicit-help">{field.description}</p>}
      {field.kind === "multi_choice" && <ChoiceLimits field={field} />}
      <Scalar {...props} />
      {(field.kind === "choice" || field.kind === "multi_choice") && <Options {...props} field={field} />}
      <Ranking {...props} />
      {field.recommended !== undefined && !inlineRecommendation(field) && (
        <p className="elicit-help">Recommended: {displayElicitationValue(field, field.recommended)}</p>
      )}
    </fieldset>
  );
}

function initialValue(field: ElicitationField): [string, Value][] {
  if (field.default !== undefined) return [[field.id, field.default]];
  if (field.kind === "multi_choice" && field.required !== false && field.min === 0) return [[field.id, []]];
  return [];
}

export function ElicitationForm({
  elicitation,
  onDone,
  evidence,
}: {
  elicitation: Elicitation;
  onDone: (receipt: string) => void;
  evidence?: ReactNode;
}) {
  const live = useContext(Live);
  const { spec } = elicitation;
  const [answer, setAnswer] = useState<Answer>(() => Object.fromEntries(spec.fields.flatMap(initialValue)));
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const locked = useRef(false);
  function set(field: string, value: Value | undefined) {
    setAnswer((current) => {
      const next = { ...current };
      if (value === undefined) delete next[field];
      else next[field] = value;
      return next;
    });
    setError("");
  }
  async function cancel() {
    if (!live || locked.current || !confirm(`Cancel elicitation ${elicitation.id} without answering?`)) return;
    locked.current = true;
    setSending(true);
    try {
      const result = await operation("elicitation_cancel", { id: elicitation.id });
      if (result) onDone(`elicitation ${elicitation.id} · cancelled`);
    } catch (error) {
      showRefusal(String(error));
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  async function submit() {
    if (!live || locked.current) return;
    try {
      validateElicitationAnswer(spec, answer);
    } catch (error) {
      return setError(error instanceof Error ? error.message : String(error));
    }
    locked.current = true;
    setSending(true);
    setError("");
    try {
      const result = await operation("elicitation_answer", { id: elicitation.id, answer });
      if (result) onDone(`elicitation ${elicitation.id} · answer recorded`);
      else setError("Answer not recorded. Review the refusal and try again.");
    } catch (error) {
      showRefusal(String(error));
      setError("Answer not recorded. Try again.");
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  return (
    <>
      <h2 className="question">{spec.title}</h2>
      {spec.description && <p className="elicit-description">{spec.description}</p>}
      {spec.refs?.length ? (
        <section className="evidence">
          <span className="label">Evidence</span>
          {spec.refs.map((ref) => (
            <RefChip key={ref} value={ref} />
          ))}
        </section>
      ) : null}
      {evidence}
      <form
        className="elicit-form"
        aria-busy={sending}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset className="elicit-fields" disabled={!live || sending}>
          {spec.fields.map((field) => (
            <Field
              key={field.id}
              field={field}
              value={Object.hasOwn(answer, field.id) ? answer[field.id] : undefined}
              set={(value) => set(field.id, value)}
            />
          ))}
        </fieldset>
        <div className="elicit-actions">
          {error && (
            <p className="refused" role="alert">
              {error}
            </p>
          )}
          <div className="act">
            <button type="button" className="link" disabled={!live || sending} onClick={() => void cancel()}>
              Cancel elicitation
            </button>
            <button className="btn primary send" type="submit" disabled={!live || sending}>
              {sending ? "Recording…" : "Submit answer"}
            </button>
          </div>
        </div>
      </form>
    </>
  );
}

export function ElicitationRecord({ elicitation }: { elicitation: Elicitation }) {
  const { spec } = elicitation;
  return (
    <details className="elicit-record">
      <summary>
        <b>{spec.title}</b>{" "}
        <span>
          {elicitation.status} · #{elicitation.id} · <When at={elicitation.resolvedAt ?? elicitation.createdAt} />
        </span>
      </summary>
      <ElicitationRecordBody elicitation={elicitation} />
    </details>
  );
}

export function ElicitationRecordBody({
  elicitation,
  onAnswer,
}: {
  elicitation: Elicitation;
  onAnswer?: (() => void) | undefined;
}) {
  const { spec } = elicitation;
  return (
    <>
      {spec.description && <p className="elicit-description">{spec.description}</p>}
      {spec.refs?.length ? (
        <div className="evidence">
          {spec.refs.map((ref) => (
            <RefChip key={ref} value={ref} />
          ))}
        </div>
      ) : null}
      {elicitation.status === "pending" ? (
        <button
          className="btn primary"
          onClick={() => {
            onAnswer?.();
            openNeeds(`elicitation:${elicitation.id}`);
          }}
        >
          Answer
        </button>
      ) : (
        <RecordedFields elicitation={elicitation} />
      )}
    </>
  );
}

function RecordedFields({ elicitation }: { elicitation: Elicitation }) {
  if (elicitation.status !== "answered" || !elicitation.answer)
    return <p className="elicit-help">No answer recorded.</p>;
  const answer = elicitation.answer;
  return (
    <dl className="elicit-recorded-fields">
      {elicitation.spec.fields.map((field) => (
        <div key={field.id}>
          <dt>{field.label}</dt>
          <dd>
            {Object.hasOwn(answer, field.id) ? displayElicitationValue(field, answer[field.id]!) : "Not answered"}
          </dd>
        </div>
      ))}
    </dl>
  );
}
