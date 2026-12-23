import {
  Children,
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useBoundProp, useStateStore, useStateValue } from "@json-render/react";
import type { inputs as schemas } from "../../instruments/components/inputs.ts";
import type { Option } from "../../instruments/validate.ts";
import { Live } from "../facts.ts";
import { KEYS } from "../keys.tsx";
import { TreeList } from "../tree-list.tsx";
import { When } from "../time.tsx";
import { keyTitle } from "./common.tsx";
import { Preview } from "./evidence.tsx";
import { fileName } from "./file-facts.ts";
import { does, useView, useViewFile, within } from "./host.tsx";
import { useHeld } from "./layout.tsx";
import { DecisionKey, Loaded, type Recorded } from "./decision-context.ts";
import "./inputs.css";
import type { Renderers, ViewProps } from "./registry.tsx";

// The host's choice control: the question in large words, the note that goes with the choice, and a tile per option
// with its preview, if any, inside the preview's own agent-made boundary. Pressed only for the option the host
// recorded, whose seal sits on the control's edge.
function ChoiceTiles({
  question,
  options,
  dir,
  bound,
  note,
  recorded,
  finished,
  disabled,
  onChoose,
}: {
  question: string;
  options: (Option & { preview?: string | undefined })[];
  dir: string;
  revision: string;
  bound: boolean;
  note: { label: string; value: string; onChange: (value: string) => void } | null;
  recorded: Recorded | null;
  finished: boolean;
  disabled: boolean;
  onChoose: (option: string) => void;
}) {
  const chosen = options.some((o) => o.id === recorded?.option) ? recorded : null;
  const says = finished ? "Task closed" : bound ? null : "Not connected: records nothing";
  return (
    <div className={`decision-frame${chosen ? " chosen" : ""}${finished ? " finished" : ""}`}>
      <fieldset className="choice">
        <legend>{question}</legend>
        {note && !finished && (
          <label className="choice-note">
            <span className="label">{note.label}</span>
            <textarea rows={2} value={note.value} onChange={(e) => note.onChange(e.target.value)} />
          </label>
        )}
        <div className="tiles">
          {options.map((o) => (
            <div
              key={o.id}
              className="tile"
              data-state={chosen ? (o.id === chosen.option ? "chosen" : "quiet") : undefined}
            >
              {o.preview && (
                <div className="tile-preview">
                  <Preview key={o.preview} path={within(dir, o.preview)} />
                </div>
              )}
              <button
                type="button"
                className="tile-press"
                aria-pressed={o.id === chosen?.option}
                disabled={disabled || !bound || finished}
                onClick={() => onChoose(o.id)}
              >
                <span className="tile-label">{o.label}</span>
                <span className="tile-meta">
                  <span className="tile-id">{o.id}</span>
                  {o.id === chosen?.option && <span className="tile-do">recorded</span>}
                </span>
              </button>
            </div>
          ))}
        </div>
        {says && <p className="choose-says">{says}</p>}
      </fieldset>
      {chosen && (
        <p role="status" className="host-mark seal" title={chosen.title}>
          {chosen.seal}
        </p>
      )}
    </div>
  );
}

// What a Form gathers from each input below it: the input's lines in the message, what keeps it from passing, and
// the step it is on. changed tells the Form that a problem came or went.
type Field = { control: string; line: string; problem: string | null; step: number; ref: string | null };
const FormFields = createContext<{ fields: Map<string, Field>; attempted: boolean; changed: () => void } | null>(null);
const FormStep = createContext(0);

// One item of the message's list; a list or a text of several lines nests under its label.
const line = (label: string, value: string | string[] | null, ordered = false) => {
  if (value === null || value === "" || (Array.isArray(value) && !value.length)) return `- ${label}: none`;
  if (Array.isArray(value))
    return `- ${label}:\n${value.map((v, i) => `  ${ordered ? `${i + 1}.` : "-"} ${v}`).join("\n")}`;
  return value.includes("\n") ? `- ${label}:\n${value.replace(/^/gm, "  ")}` : `- ${label}: ${value}`;
};

// A labelled input: registered with its Form, its problem printed in place once the human left it or tried to submit.
function useField(
  label: string,
  value: string | string[] | null,
  problem: string | null,
  ordered = false,
  ref: string | null = null,
) {
  const form = useContext(FormFields);
  const step = useContext(FormStep);
  const id = useId();
  const [left, setLeft] = useState(false);
  form?.fields.set(id, { control: `${id}-c`, line: line(label, value, ordered), problem, step, ref });
  useEffect(() => form?.changed(), [problem]);
  useEffect(() => () => void form?.fields.delete(id), [form?.fields, id]);
  const shown = left || form?.attempted ? problem : null;
  return {
    id,
    shown,
    leave: (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setLeft(true);
    },
    aria: { id: `${id}-c`, "aria-invalid": !!shown || undefined, "aria-describedby": shown ? `${id}-p` : undefined },
  };
}

type Registered = ReturnType<typeof useField>;

function Field({
  field,
  label,
  required,
  group,
  children,
}: {
  field: Registered;
  label: string;
  required?: boolean | undefined;
  group?: boolean;
  children: ReactNode;
}) {
  const head = (
    <>
      {label}
      {required && <span className="field-required">required</span>}
    </>
  );
  const foot = field.shown && (
    <div className="field-foot">
      <p className="field-problem" id={`${field.id}-p`}>
        {field.shown}
      </p>
    </div>
  );
  if (group)
    return (
      <fieldset
        className="view-field"
        data-field={field.id}
        data-invalid={!!field.shown || undefined}
        onBlur={field.leave}
        aria-describedby={field.shown ? `${field.id}-p` : undefined}
      >
        <legend className="field-label" id={`${field.id}-l`}>
          {head}
        </legend>
        {children}
        {foot}
      </fieldset>
    );
  return (
    <div className="view-field" data-field={field.id} data-invalid={!!field.shown || undefined} onBlur={field.leave}>
      <label className="field-label" htmlFor={`${field.id}-c`}>
        {head}
      </label>
      {children}
      {foot}
    </div>
  );
}

const missing = (required: boolean | undefined, empty: boolean) => (required && empty ? "Required." : null);

type InputProps<K extends keyof typeof schemas> = (typeof schemas)[K]["props"]["_zod"]["output"];
type TextProps = ViewProps<InputProps<"TextInput">>;

function TextField({ props, bindings }: TextProps) {
  const [value, setValue] = useHeld(props.value ?? "", bindings?.value);
  const text = value ?? "";
  const problem =
    missing(props.required, !text.trim()) ??
    (props.pattern && text && !new RegExp(`^(?:${props.pattern.regex})$`).test(text) ? props.pattern.message : null);
  const field = useField(props.label, text.trim() || null, problem);
  const control = {
    ...field.aria,
    value: text,
    placeholder: props.placeholder,
    "aria-required": props.required,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValue(e.target.value),
  };
  return (
    <Field field={field} label={props.label} required={props.required}>
      {props.multiline ? <textarea rows={4} {...control} /> : <input type="text" {...control} />}
    </Field>
  );
}

// Shared keyboard navigation for the single- and multi-select option lists.
function comboKey<T>(
  e: KeyboardEvent<HTMLInputElement>,
  open: boolean,
  active: number,
  matches: T[],
  show: () => void,
  setActive: (active: number) => void,
  pick: (option: T) => void,
) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    show();
    if (open) setActive((active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % Math.max(matches.length, 1));
    return true;
  }
  const match = matches[active];
  if (e.key === "Enter" && open) {
    // A search with no results must not accidentally submit the surrounding form.
    e.preventDefault();
    if (match) pick(match);
    return true;
  }
  return false;
}

type ComboOption = { id: string; label: string; detail?: string | null | undefined };

function comboAria(field: Registered, open: boolean, active: number, matches: ComboOption[]) {
  return {
    role: "combobox" as const,
    autoComplete: "off",
    ...field.aria,
    "aria-expanded": open,
    "aria-controls": open ? `${field.id}-list` : undefined,
    "aria-autocomplete": "list" as const,
    "aria-activedescendant": open && matches[active] ? `${field.id}-o${active}` : undefined,
  };
}

// Enter accepts the highlighted row. An exact label must beat an earlier substring match.
function matchingOptions(options: ComboOption[], text: string | null) {
  const query = text?.trim().toLowerCase();
  if (!query) return { matches: options, exact: undefined };
  const matches: ComboOption[] = [];
  let exact: ComboOption | undefined;
  for (const option of options) {
    const label = option.label.toLowerCase();
    if (!exact && label === query) exact = option;
    else if (label.includes(query)) matches.push(option);
  }
  if (exact) matches.unshift(exact);
  return { matches, exact };
}

function ComboToggle({
  field,
  open,
  show,
  close,
}: {
  field: Registered;
  open: boolean;
  show: () => void;
  close: () => void;
}) {
  return (
    <button
      type="button"
      className="combo-toggle"
      tabIndex={-1}
      aria-label={open ? "Hide options" : "Show options"}
      aria-expanded={open}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        document.getElementById(field.aria.id)?.focus();
        if (open) close();
        else show();
      }}
    />
  );
}

function ComboList({
  field,
  label,
  matches,
  active,
  picked,
  multiple,
  onPick,
  onActive,
  empty = "No match",
}: {
  field: Registered;
  label: string;
  matches: ComboOption[];
  active: number;
  picked?: string | undefined;
  multiple?: boolean;
  onPick: (option: ComboOption) => void;
  onActive: (index: number) => void;
  empty?: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    // DOM focus stays on the input. Reveal the active descendant inside this list, not the surrounding chat.
    const box = list.current!;
    const row = box.children[active] as HTMLElement | undefined;
    if (!row) return;
    const bottom = row.offsetTop + row.offsetHeight;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  }, [active, matches.length]);
  // A short inline canvas clips an absolute menu. Give it just the missing space while the menu is open,
  // without moving sibling fields or letting authored content escape the chat boundary.
  useLayoutEffect(() => {
    const box = list.current!;
    const canvas = box.closest<HTMLElement>(".inline-view .canvas");
    if (!canvas) return;
    const reserve = () => {
      const bottom = box.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
      canvas.style.minHeight = `calc(${Math.ceil(bottom)}px + var(--s3))`;
    };
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(box);
    observer.observe(box.parentElement!);
    return () => {
      observer.disconnect();
      canvas.style.removeProperty("min-height");
    };
  }, []);
  return (
    <ul
      ref={list}
      className="combo-list"
      role="listbox"
      id={`${field.id}-list`}
      aria-label={label}
      aria-multiselectable={multiple}
    >
      {matches.map((o, i) => (
        <li
          key={o.id}
          id={`${field.id}-o${i}`}
          role="option"
          aria-selected={i === active}
          data-picked={o.id === picked || undefined}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(o)}
          onPointerMove={() => onActive(i)}
        >
          <span>{o.label}</span>
          {o.detail && <span className="detail">{o.detail}</span>}
        </li>
      ))}
      {!matches.length && <li className="combo-none">{empty}</li>}
    </ul>
  );
}

function Picker({
  label,
  options,
  value,
  placeholder,
  required,
  onPick,
}: {
  label: string;
  options: ComboOption[];
  value?: string | undefined;
  placeholder?: string | undefined;
  required?: boolean | undefined;
  onPick: (id: string | undefined) => void;
}) {
  const picked = options.find((o) => o.id === value);
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { matches, exact } = matchingOptions(options, text);
  const problem = text && !exact ? "Not an option." : missing(required, !(text === null ? picked : exact));
  const field = useField(label, picked?.label ?? null, problem);
  const pick = (o: { id: string } | undefined) => {
    onPick(o?.id);
    setText(null);
    setOpen(false);
  };
  // A cleared input is still an edit until blur: Escape can restore the original selection.
  const close = () => {
    if (text === "" || exact) pick(exact);
    else setOpen(false);
  };
  const show = () => {
    if (!open) {
      const index = matches.findIndex((o) => o.id === value);
      setActive(Math.max(0, index));
      setOpen(true);
    }
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (comboKey(e, open, active, matches, show, setActive, pick)) return;
    if (e.key === "Escape" && (open || text !== null)) {
      e.preventDefault();
      setOpen(false);
      setText(null);
    }
  };
  return (
    <Field field={field} label={label} required={required}>
      <div className="combo">
        <input
          type="text"
          {...comboAria(field, open, active, matches)}
          aria-required={required}
          value={text ?? picked?.label ?? ""}
          placeholder={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={show}
          onClick={show}
          onBlur={close}
          onKeyDown={keys}
        />
        <ComboToggle field={field} open={open} show={show} close={close} />
        {open && (
          <ComboList
            field={field}
            label={label}
            matches={matches}
            active={active}
            picked={value}
            onPick={pick}
            onActive={setActive}
          />
        )}
      </div>
    </Field>
  );
}

function RankList({ props, bindings }: ViewProps<{ label: string; items: string[] }>) {
  const [items, setItems] = useHeld(props.items, bindings?.items);
  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const field = useField(props.label, items, null, true);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    setItems(next);
  };
  const keys = (i: number) => (e: KeyboardEvent) => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.altKey) move(i, i + by);
    else (list.current!.children[i + by] as HTMLElement | undefined)?.focus();
  };
  return (
    <Field field={field} label={props.label} group>
      <ol className="rank-list" ref={list}>
        {items.map((item, i) => (
          <li
            key={item}
            id={i ? undefined : field.aria.id}
            tabIndex={0}
            draggable
            aria-label={`${item}, ${i + 1} of ${items.length}`}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            title={keyTitle(KEYS.view.rank)}
            data-dragged={dragged === i || undefined}
            data-over={over === i && dragged !== null && dragged !== i ? (dragged < i ? "after" : "before") : undefined}
            onKeyDown={keys(i)}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", item);
              setDragged(i);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(i);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged !== null) move(dragged, i);
            }}
            onDragEnd={() => {
              setDragged(null);
              setOver(null);
            }}
          >
            <span className="rank">{i + 1}</span>
            <span className="grip" aria-hidden="true" />
            <span className="rank-item">{item}</span>
            {items.length > 1 && (
              <span className="rank-actions">
                {[-1, 1].map((by) => (
                  <button
                    key={by}
                    type="button"
                    tabIndex={-1}
                    disabled={i + by < 0 || i + by >= items.length}
                    aria-label={`Move ${item} ${by < 0 ? "up" : "down"}`}
                    title={by < 0 ? "Move up (Alt+↑)" : "Move down (Alt+↓)"}
                    onClick={(e) => {
                      e.currentTarget.closest("li")?.focus({ preventScroll: true });
                      move(i, i + by);
                    }}
                  >
                    {by < 0 ? "↑" : "↓"}
                  </button>
                ))}
              </span>
            )}
          </li>
        ))}
      </ol>
    </Field>
  );
}

function fileProblem(file: ReturnType<typeof useViewFile>) {
  if (!file) return "Waiting for the file revision.";
  return file.ok ? null : file.text;
}

// File fields carry the revision of the selected file, not its contents. The schema requires at least one file.
function useFileField(
  dir: string,
  label: string,
  files: string[],
  value: string | undefined,
  required: boolean | undefined,
) {
  const file = useViewFile(within(dir, value ?? files[0]!));
  const ref = value && file?.ok ? `file:${within(dir, value)}@${file.revision}` : null;
  return useField(
    label,
    value ? fileName(value) : null,
    value ? fileProblem(file) : missing(required, true),
    false,
    ref,
  );
}

function FilePick({ props, bindings }: ViewProps<InputProps<"FilePick">>) {
  const { dir } = useView();
  const [value, setValue] = useHeld(props.value, bindings?.value);
  const field = useFileField(dir, props.label, props.files, value, props.required);
  return (
    <Field field={field} label={props.label} required={props.required} group>
      <div className="file-pick">
        <div className="file-options">
          {props.files.map((path, i) => (
            <label key={path} className="file-option">
              <input
                type="radio"
                name={field.id}
                id={i ? undefined : field.aria.id}
                value={path}
                checked={value === path}
                onChange={() => setValue(path)}
              />
              <span className="file-name">{fileName(path)}</span>
              {path.includes("/") && <span className="detail">{path.slice(0, path.lastIndexOf("/") + 1)}</span>}
            </label>
          ))}
        </div>
        <div className="file-preview">{value && <Preview path={within(dir, value)} />}</div>
      </div>
    </Field>
  );
}

function FormFooter({
  step,
  steps,
  last,
  go,
  submit,
  refused,
}: {
  step: number;
  steps: string[];
  last: boolean;
  go: (to: number) => void;
  submit: string;
  refused: number;
}) {
  return (
    <div className="form-foot">
      {step > 0 && (
        <button type="button" className="btn" onClick={() => go(step - 1)}>
          Back
        </button>
      )}
      <button type="submit" className="btn primary">
        {last ? submit : `Next: ${steps[step + 1]}`}
      </button>
      {refused > 0 && (
        <span className="form-refused" role="status">
          {refused === 1 ? "1 field refused" : `${refused} fields refused`}
        </span>
      )}
    </div>
  );
}

function numberProblem(props: InputProps<"NumberInput">, value: number | null, unit: string) {
  if (value === null) return missing(props.required, true);
  if (props.min !== undefined && value < props.min) return `At least ${props.min}${unit}.`;
  if (props.max !== undefined && value > props.max) return `At most ${props.max}${unit}.`;
  return null;
}

function useDateRangeField(label: string, from: string, to: string, required: boolean | undefined) {
  const both = from && to;
  const problem =
    both && to < from ? "Ends before it starts." : (from || to) && !both ? "Give both days." : missing(required, !from);
  return useField(label, both ? `${from} to ${to}` : null, problem);
}

export const inputs: Renderers<typeof schemas> = {
  // The agent's view leaves its Choice to the host, which draws it as its own decision below the view.
  Choice: ({ props, bindings, emit, on }) => {
    const key = useContext(DecisionKey);
    const { dir } = useView();
    const { revision, clicked, notes, recorded, finished } = useContext(Loaded);
    const [, setSelected] = useBoundProp<string | null>(props.selected, bindings?.selected);
    const note = key ? notes[key] : undefined;
    const store = useStateStore();
    const noteValue = useStateValue<string>(note?.path ?? "/");
    const live = useContext(Live);
    if (!key) return null;
    return (
      <ChoiceTiles
        question={props.question}
        options={props.options}
        dir={dir}
        revision={revision}
        bound={on("select").bound}
        note={
          note
            ? {
                label: note.label,
                value: typeof noteValue === "string" ? noteValue : "",
                onChange: (value) => store.set(note.path, value),
              }
            : null
        }
        recorded={recorded}
        finished={finished}
        disabled={!live}
        onChoose={(option) => {
          clicked.current = option;
          setSelected(option);
          emit("select");
        }}
      />
    );
  },
  Form: ({ props, children, on, element }) => {
    const { draft, actsOf, emitting } = useView();
    const submitted = on("submit");
    const { sent } = useContext(Loaded);
    const [fields] = useState(() => new Map<string, Field>());
    const [attempted, setAttempted] = useState(false);
    const [step, setStep] = useState(0);
    const [, setChanges] = useState(0);
    const form = useRef<HTMLFormElement>(null);
    const moved = useRef(false);
    const steps = props.steps ?? [props.title];
    const last = step === steps.length - 1;
    const inOrder = () =>
      [...form.current!.querySelectorAll<HTMLElement>("[data-field]")].flatMap(
        (el) => fields.get(el.dataset.field!) ?? [],
      );
    const refused = attempted ? [...fields.values()].filter((f) => f.problem && f.step === step).length : 0;
    const go = (to: number, showProblems = false) => {
      moved.current = true;
      setAttempted(showProblems);
      setStep(to);
    };
    useEffect(() => {
      if (!moved.current) return;
      const current = inOrder().filter((f) => f.step === step);
      const target = attempted ? current.find((f) => f.problem) : current[0];
      document.getElementById(target?.control ?? "")?.focus();
    }, [step]);
    const submit = (e: FormEvent) => {
      e.preventDefault();
      setAttempted(true);
      // Bound values and file availability can change after the human leaves a step.
      const failing = inOrder().find((f) => f.problem && (last || f.step === step));
      if (failing && failing.step !== step) return go(failing.step, true);
      if (failing) return document.getElementById(failing.control)?.focus();
      if (!last) return go(step + 1);
      if (submitted.bound) return ((emitting.current = { element }), submitted.emit());
      draft(
        `${props.title}\n\n${inOrder()
          .map((f) => f.line)
          .join("\n")}`,
        inOrder().flatMap((f) => (f.ref ? [f.ref] : [])),
      );
    };
    const parts = props.steps ? Children.toArray(children) : [children];
    return (
      <FormFields.Provider value={{ fields, attempted, changed: () => setChanges((n) => n + 1) }}>
        <form
          className="view-form"
          ref={form}
          noValidate
          onSubmit={submit}
          aria-label={props.title}
          data-pending={actsOf(element).some((a) => a.status === "pending") || undefined}
        >
          <h3 className="form-title">{props.title}</h3>
          {props.steps && (
            <ol className="form-steps">
              {props.steps.map((label, i) => (
                <li key={i} aria-current={i === step ? "step" : undefined}>
                  <button type="button" disabled={i >= step} onClick={() => go(i)}>
                    <span className="step-n">{i + 1}</span> {label}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {parts.map((part, i) => (
            <FormStep.Provider key={i} value={i}>
              <div className="stack" hidden={i !== step}>
                {part}
              </div>
            </FormStep.Provider>
          ))}
          <FormFooter step={step} steps={steps} last={last} go={go} submit={props.submit} refused={refused} />
          {sent && (
            <p className="form-sent">
              <span className="rv-seal">sent · {sent.key}</span>
              <When at={sent.at} />
            </p>
          )}
        </form>
      </FormFields.Provider>
    );
  },
  TextInput: (view) => {
    const { notes } = useContext(Loaded);
    if (Object.values(notes).some((note) => note.path === view.bindings?.value)) return null;
    return <TextField {...view} />;
  },
  NumberInput: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value ?? null, bindings?.value);
    const unit = props.unit ? ` ${props.unit}` : "";
    const problem = numberProblem(props, value, unit);
    const field = useField(props.label, value === null ? null : `${value}${unit}`, problem);
    return (
      <Field field={field} label={props.label} required={props.required}>
        <span className="number-field">
          <input
            type="number"
            {...field.aria}
            aria-required={props.required}
            value={value ?? ""}
            min={props.min}
            max={props.max}
            step={props.step}
            onChange={(e) => setValue(Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)}
          />
          {props.unit && <span className="unit">{props.unit}</span>}
        </span>
      </Field>
    );
  },
  Select: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value, bindings?.value);
    const picked = props.options.find((o) => o.id === value);
    const field = useField(props.label, picked?.label ?? null, missing(props.required, !picked));
    return (
      <Field field={field} label={props.label} required={props.required}>
        <select
          {...field.aria}
          aria-required={props.required}
          value={picked ? value : ""}
          onChange={(e) => setValue(e.target.value)}
        >
          <option value="" disabled>
            —
          </option>
          {props.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
    );
  },
  Combobox: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value, bindings?.value);
    return (
      <Picker
        label={props.label}
        options={props.options}
        value={value}
        placeholder={props.placeholder}
        required={props.required}
        onPick={setValue}
      />
    );
  },
  SelectList: ({ props, bindings }) => {
    const [selected, select] = useHeld(props.selected, bindings?.selected);
    const picked = props.items.findIndex((item) => item.id === selected);
    const field = useField(props.label, props.items[picked]?.label ?? null, missing(props.required, picked < 0));
    const keys = (e: KeyboardEvent) => {
      const to = { ArrowDown: picked + 1, ArrowUp: picked - 1, Home: 0, End: props.items.length - 1 }[e.key];
      if (to === undefined || !props.items.length) return;
      e.preventDefault();
      const index = Math.min(Math.max(to, 0), props.items.length - 1);
      const item = props.items[index];
      if (!item) return;
      select(item.id);
      document.getElementById(`${field.id}-option-${index}`)?.scrollIntoView({ block: "nearest" });
    };
    return (
      <Field field={field} label={props.label} required={props.required} group>
        <ul
          className="select-list"
          role="listbox"
          tabIndex={0}
          {...field.aria}
          aria-labelledby={`${field.id}-l`}
          aria-required={props.required}
          aria-activedescendant={picked < 0 ? undefined : `${field.id}-option-${picked}`}
          onKeyDown={keys}
        >
          {props.items.map((item, i) => (
            <li
              key={item.id}
              id={`${field.id}-option-${i}`}
              role="option"
              aria-selected={item.id === selected}
              onClick={() => select(item.id)}
            >
              <span className="item-label">{item.label}</span>
              {item.detail && <span className="detail">{item.detail}</span>}
            </li>
          ))}
          {!props.items.length && <li className="combo-none">None</li>}
        </ul>
      </Field>
    );
  },
  TreeList: ({ props, bindings }) => {
    const [selected, select] = useHeld(props.selected, bindings?.selected);
    const [expanded, expand] = useHeld(props.expanded, bindings?.expanded);
    return <TreeList {...props} selected={selected} onSelect={select} expanded={expanded} onExpandedChange={expand} />;
  },
  Segmented: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value, bindings?.value);
    const at = props.options.findIndex((o) => o.id === value);
    const field = useField(props.label, props.options[at]?.label ?? null, null);
    const keys = (e: KeyboardEvent<HTMLDivElement>) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!by) return;
      e.preventDefault();
      const next = props.options[(Math.max(at, 0) + by + props.options.length) % props.options.length];
      if (!next) return;
      setValue(next.id);
      e.currentTarget.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.id)}"]`)?.focus();
    };
    return (
      <div className="segmented-field" data-field={field.id}>
        <span className="field-label" id={`${field.id}-l`}>
          {props.label}
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby={`${field.id}-l`} onKeyDown={keys}>
          {props.options.map((o, i) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              id={i === Math.max(at, 0) ? field.aria.id : undefined}
              data-id={o.id}
              aria-checked={o.id === value}
              title={o.detail ?? undefined}
              tabIndex={i === Math.max(at, 0) ? 0 : -1}
              onClick={() => setValue(o.id)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    );
  },
  MultiSelect: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value ?? [], bindings?.value);
    const picked = (value ?? []).flatMap((id) => props.options.filter((o) => o.id === id));
    const [text, setText] = useState("");
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const field = useField(
      props.label,
      picked.map((o) => o.label),
      missing(props.required, !picked.length),
    );
    const { matches } = matchingOptions(
      props.options.filter((o) => !value?.includes(o.id)),
      text,
    );
    const show = () => setOpen(true);
    const add = (option: ComboOption) => (setValue([...(value ?? []), option.id]), setText(""), setActive(0));
    const keys = (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing) return;
      if (comboKey(e, open, active, matches, show, setActive, add)) return;
      if (e.key === "Escape" && (open || text)) {
        e.preventDefault();
        setText("");
        setActive(0);
        setOpen(false);
      } else if (e.key === "Backspace" && !text && value?.length) setValue(value.slice(0, -1));
    };
    return (
      <Field field={field} label={props.label} required={props.required}>
        <div className="combo">
          <div
            className="tag-field"
            onClick={(e) => {
              if (e.target === e.currentTarget) document.getElementById(field.aria.id)?.focus();
            }}
          >
            {picked.map((o) => (
              <span key={o.id} className="tag-chip">
                {o.label}
                <button
                  type="button"
                  aria-label={`Remove ${o.label}`}
                  onClick={() => {
                    setValue((value ?? []).filter((id) => id !== o.id));
                    document.getElementById(field.aria.id)?.focus();
                  }}
                >
                  ×
                </button>
              </span>
            ))}
            <input
              type="text"
              {...comboAria(field, open, active, matches)}
              value={text}
              placeholder={picked.length ? undefined : props.placeholder}
              onChange={(e) => (setText(e.target.value), setOpen(true), setActive(0))}
              aria-required={props.required}
              onFocus={show}
              onClick={show}
              onBlur={() => setOpen(false)}
              onKeyDown={keys}
            />
          </div>
          <ComboToggle field={field} open={open} show={show} close={() => setOpen(false)} />
          {open && (
            <ComboList
              field={field}
              label={props.label}
              matches={matches}
              active={active}
              multiple
              onPick={add}
              onActive={setActive}
              empty={props.options.length === picked.length ? "All chosen" : "No match"}
            />
          )}
        </div>
      </Field>
    );
  },
  DateRange: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value ?? null, bindings?.value);
    const [from, to] = [value?.from ?? "", value?.to ?? ""];
    const field = useDateRangeField(props.label, from, to, props.required);
    const set = (next: { from: string; to: string }) => setValue(next.from || next.to ? next : null);
    return (
      <Field field={field} label={props.label} required={props.required} group>
        <span className="date-range">
          <label>
            From
            <input
              type="date"
              aria-required={props.required}
              className="date-field"
              {...field.aria}
              value={from}
              max={to || undefined}
              onChange={(e) => set({ from: e.target.value, to })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              aria-required={props.required}
              className="date-field"
              aria-describedby={field.aria["aria-describedby"]}
              aria-invalid={field.aria["aria-invalid"]}
              value={to}
              min={from || undefined}
              onChange={(e) => set({ from, to: e.target.value })}
            />
          </label>
        </span>
      </Field>
    );
  },
  Checkbox: ({ props, bindings }) => {
    const [checked, setChecked] = useHeld(props.checked ?? false, bindings?.checked);
    const field = useField(props.label, checked ? "yes" : "no", missing(props.required, !checked));
    return (
      <div className="view-field" data-field={field.id} data-invalid={!!field.shown || undefined} onBlur={field.leave}>
        <label className="check-row">
          <input
            type="checkbox"
            {...field.aria}
            aria-required={props.required}
            checked={!!checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <span>{props.label}</span>
          {props.required && <span className="field-required">required</span>}
        </label>
        {field.shown && (
          <p className="field-problem" id={`${field.id}-p`}>
            {field.shown}
          </p>
        )}
      </div>
    );
  },
  RadioGroup: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value, bindings?.value);
    const picked = props.options.find((o) => o.id === value);
    const field = useField(props.label, picked?.label ?? null, missing(props.required, !picked));
    return (
      <Field field={field} label={props.label} required={props.required} group>
        <div className="radio-list">
          {props.options.map((o, i) => (
            <label key={o.id} className="radio-row">
              <input
                type="radio"
                name={field.id}
                id={i ? undefined : field.aria.id}
                value={o.id}
                checked={o.id === value}
                onChange={() => setValue(o.id)}
              />
              <span>{o.label}</span>
              {o.detail && <span className="detail">{o.detail}</span>}
            </label>
          ))}
        </div>
      </Field>
    );
  },
  Scale: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value ?? null, bindings?.value);
    const point = value ? props.points[value - 1] : undefined;
    const said =
      point &&
      (point === String(value)
        ? `${value} of ${props.points.length}`
        : `${value} of ${props.points.length} (${point})`);
    const field = useField(props.label, said ?? null, missing(props.required, !point));
    return (
      <Field field={field} label={props.label} required={props.required} group>
        <div
          className="scale"
          data-wordy={props.points.some((p) => p.length > 5) || undefined}
          style={{ "--points": props.points.length } as CSSProperties}
        >
          {props.points.map((p, i) => (
            <label key={i} className="scale-point" data-selected={value === i + 1 || undefined}>
              <input
                type="radio"
                name={field.id}
                id={i ? undefined : field.aria.id}
                checked={value === i + 1}
                onChange={() => setValue(i + 1)}
              />
              <span>{p}</span>
            </label>
          ))}
        </div>
      </Field>
    );
  },
  Slider: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value ?? props.min, bindings?.value);
    const said = `${value}${props.unit ? ` ${props.unit}` : ""}`;
    const field = useField(props.label, said, null);
    return (
      <Field field={field} label={props.label}>
        <span className="slider">
          <input
            type="range"
            {...field.aria}
            min={props.min}
            max={props.max}
            step={props.step}
            value={value}
            style={{ "--fill": `${(100 * (value - props.min)) / (props.max - props.min)}%` } as CSSProperties}
            onChange={(e) => setValue(e.target.valueAsNumber)}
          />
          <output htmlFor={field.aria.id}>{said}</output>
        </span>
      </Field>
    );
  },
  DateTime: ({ props, bindings }) => {
    const [value, setValue] = useHeld(props.value ?? "", bindings?.value);
    const field = useField(props.label, value || null, missing(props.required, !value));
    return (
      <Field field={field} label={props.label} required={props.required}>
        <input
          type={props.kind === "datetime" ? "datetime-local" : props.kind}
          className="date-field"
          {...field.aria}
          aria-required={props.required}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
    );
  },
  TagInput: ({ props, bindings }) => {
    const [tags, setTags] = useHeld(props.value ?? [], bindings?.value);
    const [text, setText] = useState("");
    const field = useField(props.label, tags, missing(props.required, !tags.length));
    const add = () => {
      const tag = text.trim();
      if (tag && !tags.includes(tag)) setTags([...tags, tag]);
      setText("");
    };
    return (
      <Field field={field} label={props.label} required={props.required}>
        <div
          className="tag-field"
          onClick={(e) => {
            if (e.target === e.currentTarget) document.getElementById(field.aria.id)?.focus();
          }}
        >
          {tags.map((tag) => (
            <span key={tag} className="tag-chip">
              {tag}
              <button
                type="button"
                aria-label={`Remove ${tag}`}
                onClick={() => {
                  setTags(tags.filter((t) => t !== tag));
                  document.getElementById(field.aria.id)?.focus();
                }}
              >
                ×
              </button>
            </span>
          ))}
          <input
            type="text"
            {...field.aria}
            value={text}
            aria-required={props.required}
            placeholder={props.placeholder}
            onChange={(e) => setText(e.target.value)}
            onBlur={add}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                add();
              } else if (e.key === "Backspace" && !text && tags.length) setTags(tags.slice(0, -1));
            }}
          />
        </div>
      </Field>
    );
  },
  RankList,
  FilePick,
  Button: ({ props, on, element }) => {
    const press = on("press");
    return (
      <button
        type="button"
        className="btn view-button"
        disabled={!press.bound}
        title={does(element, "press")}
        onClick={press.emit}
      >
        {props.label}
      </button>
    );
  },
};
