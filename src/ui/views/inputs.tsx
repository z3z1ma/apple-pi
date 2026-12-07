import { createContext, useContext, useState } from "react";
import { useBoundProp, useStateStore, useStateValue } from "@json-render/react";
import type { inputs as schemas } from "../../instruments/components/inputs.ts";
import type { Option } from "../../instruments/validate.ts";
import { Live } from "../facts.ts";
import { Preview, short } from "./evidence.tsx";
import { does, useView } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

type Note = { path: string; label: string };
// The revision the host loaded, the option the human last clicked in it, the note each choice's binding reads, the
// option the host recorded on this revision, and whether the task is finished.
export type Recorded = { option: string; seal: string; title: string };
export const Loaded = createContext<{ revision: string; clicked: { current: string | null }; notes: Record<string, Note>; recorded: Recorded | null; finished: boolean }>({
  revision: "",
  clicked: { current: null },
  notes: {},
  recorded: null,
  finished: false,
});
// The Choice element the host is drawing as its own decision; none while the agent's view is drawn.
export const DecisionKey = createContext<string | null>(null);

// The host's choice control: the question in large words, the note that goes with the choice, and a tile per option
// with its preview, if any, inside the preview's own agent-made boundary. Pressed only for the option the host
// recorded, whose seal sits on the control's edge.
export function ChoiceTiles({
  question,
  options,
  dir,
  revision,
  bound,
  note,
  recorded,
  finished,
  disabled,
  onChoose,
}: {
  question: string;
  options: (Option & { preview?: string })[];
  dir: string;
  revision: string;
  bound: boolean;
  note: { label: string; value: string; onChange: (value: string) => void } | null;
  recorded: Recorded | null;
  finished: boolean;
  disabled: boolean;
  onChoose: (option: string) => void;
}) {
  const [pointed, setPointed] = useState<string | null>(null);
  const chosen = options.some((o) => o.id === recorded?.option) ? recorded : null;
  const says = finished
    ? "This task is closed. The choice is shown as it stands and is not offered."
    : bound
      ? `Records your choice${pointed ? ` of ${pointed}` : ""} on revision ${short(revision)} as a task message. It starts nothing.`
      : "This choice is connected to nothing. Choosing here records nothing.";
  return (
    <div className={`decision-frame${chosen ? " chosen" : ""}${finished ? " finished" : ""}`}>
      <fieldset className="choice">
        <legend>{question}</legend>
        {note && !finished && (
          <label className="choice-note">
            <span className="label">{note.label}</span>
            <textarea rows={2} value={note.value} onChange={(e) => note.onChange(e.target.value)} placeholder="Goes with your choice, as the message's text" />
          </label>
        )}
        <div className="tiles">
          {options.map((o) => (
            <div key={o.id} className="tile" data-state={chosen ? (o.id === chosen.option ? "chosen" : "quiet") : undefined}>
              {o.preview && (
                <div className="tile-preview">
                  <Preview path={`${dir}/${o.preview}`} />
                </div>
              )}
              <button
                className="tile-press"
                aria-pressed={o.id === chosen?.option}
                disabled={disabled || !bound || finished}
                onPointerEnter={() => setPointed(o.id)}
                onPointerLeave={() => setPointed(null)}
                onFocus={() => setPointed(o.id)}
                onBlur={() => setPointed(null)}
                onClick={() => onChoose(o.id)}
              >
                <span className="tile-id">{o.id}</span>
                <span className="tile-label">{o.label}</span>
                <span className="tile-do">{o.id === chosen?.option ? "recorded" : "choose"}</span>
              </button>
            </div>
          ))}
        </div>
        <p className="choose-says">{says}</p>
      </fieldset>
      {chosen && (
        <p className="host-mark seal" title={chosen.title}>
          {chosen.seal}
        </p>
      )}
    </div>
  );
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
        note={note ? { label: note.label, value: typeof noteValue === "string" ? noteValue : "", onChange: (value) => store.set(note.path, value) } : null}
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
  TextInput: ({ props, bindings }) => {
    const [value, setValue] = useBoundProp<string>(props.value, bindings?.value);
    const { notes } = useContext(Loaded);
    if (Object.values(notes).some((note) => note.path === bindings?.value)) return null;
    return (
      <label className="field">
        <span>{props.label}</span> <input value={value ?? ""} onChange={(e) => setValue(e.target.value)} />
      </label>
    );
  },
  Button: ({ props, on, element }) => {
    const press = on("press");
    return (
      <span className="view-button">
        <button className="btn" disabled={!press.bound} onClick={press.emit}>
          {props.label}
        </button>
        <span className="does">{press.bound ? does(element, "press") : "connected to nothing"}</span>
      </span>
    );
  },
};
