import type { Elicitation, ElicitationField } from "../core/elicitation.ts";
import { sameAnswer } from "./decision-field-model.ts";
import { useDecisionDraft } from "./decision-drafts.ts";
import { displayElicitationValue } from "./elicitation-value.ts";

// Focus the editor, not an option's advice or a note. Focus alone must never select an answer.
export function focusQuestion(root: Element, index: number) {
  const question = root.querySelectorAll<HTMLElement>(".elicit-fields > .decision-field")[index];
  if (!question) {
    root.querySelector<HTMLTextAreaElement>(".elicit-reply textarea")?.focus();
    return;
  }
  const field = question.querySelector(".elicit-field");
  const control =
    field?.querySelector<HTMLElement>("input:checked:enabled") ??
    field?.querySelector<HTMLElement>("textarea:enabled, input:enabled, button:enabled");
  question.tabIndex = -1;
  (control ?? question).focus({ preventScroll: true });
  question.scrollIntoView({ block: "start" });
  control?.scrollIntoView({ block: "nearest" });
}

function hint(field: ElicitationField) {
  if (field.required === false) return "Optional";
  switch (field.kind) {
    case "choice":
      return "Choose one";
    case "multi_choice":
      return "Select options";
    case "ranked_choice":
      return "Rank options";
    case "boolean":
      return "Yes / No";
    case "number":
      return "Number";
    case "text":
      return "Write a reply";
  }
}

function DraftStatus({
  started,
  rationale,
  progress,
}: {
  started: boolean;
  rationale: string;
  progress: string | undefined;
}) {
  if (progress) return <span>{progress}</span>;
  if (rationale.trim()) return <span>Draft with rationale · Not submitted</span>;
  return started ? <span>Draft · Not submitted</span> : null;
}

// Use only the live spec and the page-local draft. No history read, frame, or editor per row.
export function DecisionOutline({ record, edit }: { record: Elicitation; edit: (index: number) => void }) {
  const { spec, id, revision } = record;
  const { draft, initialAnswer, progress } = useDecisionDraft(`elicitation:${id}:${revision ?? 1}`, spec);
  const { answer, feedback, rationale } = draft;
  // Rich reply descriptions can contain embedded views. Never print their source in the index.
  const lead = spec.description?.split(/^\s*(?:`{3,}|~{3,})/m, 1)[0]?.trim();
  const atDefault = (field: ElicitationField) => sameAnswer(field, initialAnswer[field.id], answer[field.id]);
  const next = spec.fields.findIndex((field) => field.required !== false && !Object.hasOwn(answer, field.id));
  const started = spec.fields.some((field) => !atDefault(field)) || Object.values(feedback).some((text) => text.trim());
  return (
    <div className="decision-outline">
      {lead && <p className="elicit-description">{lead}</p>}
      <div className="outline-heading">
        {spec.fields.length === 1 ? "1 question" : `${spec.fields.length} questions`}
        <DraftStatus started={started} rationale={rationale} progress={progress} />
        {started && next >= 0 && spec.fields.length > 4 && (
          <button
            type="button"
            className="link"
            onClick={() => edit(next)}
            aria-label={`Next blank required question: ${spec.fields[next]!.label}`}
          >
            Next blank · {String(next + 1).padStart(2, "0")}
          </button>
        )}
      </div>
      <div className="outline-rows">
        {spec.fields.map((field, index) => {
          const filled = Object.hasOwn(answer, field.id);
          const note = Object.hasOwn(feedback, field.id) && feedback[field.id]?.trim();
          return (
            <button type="button" key={field.id} onClick={() => edit(index)}>
              <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
              <bdi>{field.label}</bdi>
              <span data-filled={filled || undefined}>
                {filled && atDefault(field) && <small>Default</small>}
                <bdi>{filled ? displayElicitationValue(field, answer[field.id]!) : hint(field)}</bdi>
                {note && <small>+ note</small>}
              </span>
              <span aria-hidden="true">→</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
