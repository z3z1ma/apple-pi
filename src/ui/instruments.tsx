import { Component, createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { defineRegistry, JSONUIProvider, Renderer, useBoundProp, type Components } from "@json-render/react";
import { catalog } from "../instruments/catalog.ts";
import { choiceOptions, validateInstrument } from "../instruments/validate.ts";
import * as api from "./api.ts";
import type { Instrument, Mentions, TaskFile, TaskInfo } from "./api.ts";
import "./instruments.css";

// Host-owned navigation and selection, available to every view.
export const Workspace = createContext<{ open: (ref: string) => void; pick: (ref: string) => void }>({ open() {}, pick() {} });
const TaskDir = createContext("");
// The option the human's latest recorded choice names on the shown revision, from host records only.
const Recorded = createContext<{ option: string; message: number } | null>(null);

const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);

// A task image, fetched with the human's token, as an object URL that lives as long as the component.
function TaskImage({ path, className }: { path: string; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = "";
    api.taskFileUrl(path).then((made) => setUrl((current = made)));
    return () => URL.revokeObjectURL(current);
  }, [path]);
  return url ? <img className={className} src={url} alt={path} /> : null;
}

// Prose with each exact reference shown as a chip that opens it.
export function Linked({ text }: { text: string }) {
  return <div className="prose">{text.split(/(\b(?:entry|file):[^\s)]+)/g).map((part, i) => (i % 2 ? <RefChip key={i} value={part} /> : part))}</div>;
}

// entry:<trajectory>/<id> and file:<path>@sha256:<hex>#<selection>, shortened for reading; the full reference is the title.
export function shortRef(value: string) {
  const file = /^file:(?:.*\/)?([^/@#]+)(?:@sha256:([0-9a-f]{8})[0-9a-f]*)?(#.*)?$/.exec(value);
  if (file) return `${file[1]}${file[2] ? `@${file[2]}` : ""}${file[3] ?? ""}`;
  const entry = /^entry:(.+)\/(.{8})/.exec(value);
  return entry ? `entry ${entry[1]}/${entry[2]}` : value;
}

export function RefChip({ value }: { value: string }) {
  const { open } = useContext(Workspace);
  return (
    <button className="ref" data-ref={value} title={value} onClick={() => open(value)}>
      {shortRef(value)}
    </button>
  );
}

// A long path keeps its distinguishing end visible and gives way in the middle. One click selects all of it to copy.
// The end is the last two names; a numeric id such as a task's stays with the name before it.
export function Path({ value }: { value: string }) {
  const names = value.split("/");
  let kept = 0;
  let at = names.length;
  while (at > 1 && kept < 2) if (!/^\d+$/.test(names[--at])) kept++;
  const cut = names.slice(0, at).join("/").length;
  return (
    <span className="path" title={value}>
      <span className="head">{value.slice(0, cut)}</span>
      <span className="tail">{value.slice(cut)}</span>
    </span>
  );
}

function Preview({ path }: { path: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!isImage(path)) api.taskFile(path).then((file) => setText(file.text));
  }, [path]);
  return isImage(path) ? <TaskImage className="preview" path={path} /> : <pre className="preview">{text}</pre>;
}

const components: Components<typeof catalog> = {
  Stack: ({ children }) => <div className="stack">{children}</div>,
  Columns: ({ props, children }) => (
    <section aria-label={props.title} className="columns">
      {props.title && <h3>{props.title}</h3>}
      <div className="columns-row">{children}</div>
    </section>
  ),
  Text: ({ props }) => <p>{props.text}</p>,
  Preview: ({ props }) => <Preview path={`${useContext(TaskDir)}/${props.path}`} />,
  Table: ({ props }) => (
    <div className="table-wrap"><table>
      <thead>
        <tr>{props.columns.map((c, i) => <th key={i}>{c}</th>)}</tr>
      </thead>
      <tbody>
        {props.rows.map((row, i) => (
          <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
        ))}
      </tbody>
    </table></div>
  ),
  // Only a host-recorded choice marks an option; a value the instrument presets or a click sets marks nothing.
  Choice: ({ props, bindings, emit }) => {
    const [, setSelected] = useBoundProp<string | null>(props.selected, bindings?.selected);
    const recorded = useContext(Recorded);
    return (
      <fieldset className="choice">
        <legend>{props.question}</legend>
        {props.options.map((o) => (
          <span key={o.id} className="option-wrap">
            <button className="option" onClick={() => (setSelected(o.id), emit("select"))}>
              {o.label}
            </button>
            {recorded?.option === o.id && (
              <span className="host-mark" title={`Host record: message ${recorded.message}`}>
                your recorded choice
              </span>
            )}
          </span>
        ))}
      </fieldset>
    );
  },
  TextInput: ({ props, bindings }) => {
    const [value, setValue] = useBoundProp<string>(props.value, bindings?.value);
    return (
      <label className="field">
        <span>{props.label}</span> <input value={value ?? ""} onChange={(e) => setValue(e.target.value)} />
      </label>
    );
  },
  Ref: ({ props }) => {
    const dir = useContext(TaskDir);
    const t = props.target;
    const ref = t.kind === "entry" ? `entry:${t.id}` : `file:${dir}/${t.path}${t.revision ? `@${t.revision}` : ""}`;
    return (
      <span className="ref-line">
        {props.label} <RefChip value={ref} />
      </span>
    );
  },
};

const { registry } = defineRegistry(catalog, { components, actions: {} as never });

class Contained extends Component<{ fallback: (error: Error) => ReactNode; children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children;
  }
}

function Fallback({ path, revision, text, errors }: { path: string; revision: string; text: string; errors: string[] }) {
  return (
    <section className="fallback" role="alert">
      <h3>This instrument cannot be shown. Nothing in it was rendered or run.</h3>
      <p className="fact-line">
        {path} @ {revision}
      </p>
      <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
      <p className="label">Its source, as written</p>
      <pre>{text}</pre>
    </section>
  );
}

const humanMessage = (m: Mentions["messages"][number]) => m.kind === "message" && m.author === null;

// The attributed facts that reference this instrument, per revision. Nothing is tallied or concluded.
function Decision({ path, revision, task, mentions }: { path: string; revision: string; task: TaskInfo; mentions: Mentions }) {
  const prefix = `file:${path}@`;
  const revisionIn = (text: string) => text.slice(text.indexOf(prefix) + prefix.length).match(/^[^\s#)]+/)?.[0] ?? "";
  const facts = [
    ...mentions.messages.map((m) => ({ id: `m${m.id}`, author: humanMessage(m) ? null : (m.author ?? "host"), revision: revisionIn(m.body), what: `message ${m.id}`, text: m.body, entry: null })),
    ...mentions.links.map((l) => ({
      id: `l${l.id}`,
      author: l.author,
      revision: revisionIn(l.from_ref.includes(prefix) ? l.from_ref : l.to_ref.includes(prefix) ? l.to_ref : (l.note ?? "")),
      what: `link ${l.id}`,
      text: `${l.from_ref} ${l.relation} ${l.to_ref}${l.note ? `\n${l.note}` : ""}`,
      entry: l.source_entry_id && `${l.author}/${l.source_entry_id}`,
    })),
  ];
  const peers = [...new Set([...task.participants.map((p) => p.name), ...facts.flatMap((f) => (f.author ? [f.author] : []))])];
  const revisions = [revision, ...new Set(facts.map((f) => f.revision).filter((r) => r !== revision))];
  return (
    <aside className="decision">
      <h2 className="label">Recorded</h2>
      <p className="note">Host records that cite this instrument, by revision. Nothing is tallied.</p>
      {revisions.map((rev) => {
        const here = facts.filter((f) => f.revision === rev);
        return (
          <div key={rev} className="revision" data-revision={rev}>
            <h3 title={rev}>{rev === revision ? `Current revision ${rev.slice(7, 19)}` : `Earlier revision ${rev.slice(7, 19)} (not the current content; nothing here applies to it)`}</h3>
            <p className="label">Human</p>
            {here.filter((f) => f.author === null).map((f) => <Fact key={f.id} {...f} />)}
            {!here.some((f) => f.author === null) && <p className="no-response">human: no choice recorded</p>}
            <p className="label">Peers</p>
            {peers.map((name) =>
              here.some((f) => f.author === name) ? (
                here.filter((f) => f.author === name).map((f) => <Fact key={f.id} {...f} />)
              ) : (
                <p key={name} className="no-response">
                  {name}: no response
                </p>
              ),
            )}
          </div>
        );
      })}
    </aside>
  );
}

function Fact({ author, what, text, entry }: { author: string | null; what: string; text: string; entry: string | null }) {
  return (
    <div className="fact" data-author={author ?? "human"}>
      <p className="meta">
        <b>{author ?? "human"}</b> · {what} {entry && <RefChip value={`entry:${entry}`} />}
      </p>
      <Linked text={text} />
    </div>
  );
}

export function InstrumentTabs({ list, current, onOpen }: { list: Instrument[]; current: string | null; onOpen: (path: string | null) => void }) {
  return (
    <div className="tabs instruments" role="tablist">
      <button className="btn" aria-current={!current} onClick={() => onOpen(null)}>Messages</button>
      {list.map((i) => (
        <button key={i.path} className="btn authored-tab" aria-current={i.path === current} onClick={() => onOpen(i.path)} title="Instrument written by an agent">
          {i.name}
        </button>
      ))}
    </div>
  );
}


// What the agent wrote: validated and rendered inside the error boundary, so no instrument can blank the page.
function Authored({ path, file, task, recorded }: { path: string; file: TaskFile; task: TaskInfo; recorded: { option: string; message: number } | null }) {
  const { pick } = useContext(Workspace);
  const result = useMemo(() => validateInstrument(file.text), [file.text]);
  if (!result.ok) return <Fallback path={path} revision={file.revision} text={file.text} errors={result.errors} />;
  const options = choiceOptions(result.spec);
  const handlers = {
    choose: async (params: Record<string, unknown>) => {
      const parsed = catalog.data.actions.choose.params.safeParse(params);
      if (parsed.success) await api.choose({ path, revision: file.revision, ...parsed.data });
    },
  };
  return (
    <>
      {options.length > 0 && (
        <p className="options">
          {options.map((o) => (
            <button key={o.id} className="btn small" title="Add this option to the message references" onClick={() => pick(`file:${path}@${file.revision}#option=${o.id}`)}>
              select option {o.id}
            </button>
          ))}
        </p>
      )}
      <div className="canvas">
        <TaskDir.Provider value={task.dir}>
          <Recorded.Provider value={recorded}>
            <JSONUIProvider registry={registry} initialState={result.spec.state} handlers={handlers}>
              <Renderer spec={result.spec} registry={registry} />
            </JSONUIProvider>
          </Recorded.Provider>
        </TaskDir.Provider>
      </div>
    </>
  );
}

// The file is read again only when the host lists a new revision; the records citing it, at every host change.
export function InstrumentView({ path, revision, task, version }: { path: string; revision: string; task: TaskInfo; version: unknown }) {
  const [file, setFile] = useState<TaskFile>();
  const [mentions, setMentions] = useState<Mentions>({ messages: [], links: [] });
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path, revision]);
  useEffect(() => {
    api.mentions(`file:${path}@`).then(setMentions);
  }, [path, version]);
  if (!file) return <div className="instrument empty">Loading…</div>;
  const choice = `file:${path}@${file.revision}#option=`;
  const latest = mentions.messages.filter((m) => humanMessage(m) && m.task_id === task.id && m.body.startsWith("Chose ") && m.body.includes(choice)).at(-1);
  const recorded = latest ? { option: latest.body.slice(latest.body.indexOf(choice) + choice.length).split(/\s/)[0], message: latest.id } : null;
  const fallback = (errors: string[]) => <Fallback path={path} revision={file.revision} text={file.text} errors={errors} />;
  return (
    <div className="instrument">
      <div className="authored">
        <p className="authored-head">
          <span>made by an agent</span>
          <span className="mono" title={file.revision}>
            {path.split("/").pop()} @ {file.revision.slice(7, 19)}
          </span>
        </p>
        {file.ok ? (
          <Contained key={file.revision} fallback={(error) => fallback([`render failed: ${error.message}`])}>
            <Authored path={path} file={file} task={task} recorded={recorded} />
          </Contained>
        ) : (
          fallback([file.text])
        )}
      </div>
      <Decision path={path} revision={file.revision} task={task} mentions={mentions} />
    </div>
  );
}

export function FileView({ value, onClose }: { value: string; onClose: () => void }) {
  const { pick } = useContext(Workspace);
  const [, path, pinned, selection] = /^file:([^@#]+)(?:@([^#]+))?(?:#(.*))?$/.exec(value) ?? [];
  const [file, setFile] = useState<TaskFile>();
  const marked = /^L(\d+)-L(\d+)$/.exec(selection ?? "");
  const [range, setRange] = useState(marked ? { from: Number(marked[1]), to: Number(marked[2]) } : { from: 0, to: 0 });
  const shown = { from: range.from || 1, to: range.to || 1 };
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path]);
  const choose = (n: number, extend: boolean) => setRange(extend && range.from ? { from: Math.min(range.from, n), to: Math.max(range.to, n) } : { from: n, to: n });
  return (
    <section className="file-place">
      <header className="panel-h">
        <span className="label">File</span>
        <button className="close" aria-label="Close the file" onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="file-head">
        <h2 className="panel-title">{path.split("/").pop()}</h2>
        <p className="fact-line">
          <Path value={path} />
          <span className="mono" title={file?.revision}>
            revision {file?.revision.slice(7, 19)}
          </span>
          {pinned && file && pinned !== file.revision && <span className="fail-fact">The reference names revision {pinned.slice(7, 19)}; the file has changed since.</span>}
        </p>
      </div>
      <div className="file-view">
        {file && isImage(path) && <TaskImage path={path} />}
        {file &&
          !isImage(path) &&
          file.text.split("\n").map((line, i) => (
            <div key={i} className={i + 1 >= range.from && i + 1 <= range.to ? "line marked" : "line"}>
              <button className="n" tabIndex={-1} title="Select this line; Shift-click extends" onClick={(event) => choose(i + 1, event.shiftKey)}>
                {i + 1}
              </button>
              <pre>{line}</pre>
            </div>
          ))}
      </div>
      {file?.ok && (
        <form
          className="lines"
          onSubmit={(event) => {
            event.preventDefault();
            pick(`file:${path}@${file.revision}${isImage(path) ? "" : `#L${shown.from}-L${shown.to}`}`);
          }}
        >
          {!isImage(path) && (
            <>
              Lines <input name="from" type="number" min={1} value={shown.from} onChange={(e) => setRange({ ...shown, from: Number(e.target.value) })} />
              to <input name="to" type="number" min={1} value={shown.to} onChange={(e) => setRange({ ...shown, to: Number(e.target.value) })} />
            </>
          )}
          <button className="btn">Add to references</button>
        </form>
      )}
    </section>
  );
}
