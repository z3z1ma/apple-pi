import { Component, createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { defineRegistry, JSONUIProvider, Renderer, useBoundProp, type Components } from "@json-render/react";
import { catalog } from "../instruments/catalog.ts";
import { choiceOptions, validateInstrument, type Validated } from "../instruments/validate.ts";
import type { HostState } from "../host.ts";
import { post } from "./api.ts";

type TaskInfo = HostState["tasks"][number];

// Host-owned navigation and selection, available to every view.
export const Workspace = createContext<{ open: (ref: string) => void; pick: (ref: string) => void }>({ open() {}, pick() {} });
const TaskDir = createContext("");
// The option the human's latest recorded choice names on the shown revision, from host records only.
const Recorded = createContext<{ option: string; message: number } | null>(null);

const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);
const fileUrl = (path: string) => `/api/file?path=${encodeURIComponent(path)}`;


async function loadFile(path: string) {
  const response = await fetch(fileUrl(path));
  if (!response.ok) return { revision: "", text: `cannot load ${path}: ${(await response.json()).error}`, ok: false };
  return { revision: response.headers.get("x-revision")!, text: isImage(path) ? "" : await response.text(), ok: true };
}

// Prose with each exact reference shown as a chip that opens it.
export function Linked({ text }: { text: string }) {
  return <div className="prose">{text.split(/(\b(?:entry|file):[^\s)]+)/g).map((part, i) => (i % 2 ? <RefChip key={i} value={part} /> : part))}</div>;
}

// entry:<uuid> and file:<path>@sha256:<hex>#<selection>, shortened for reading; the full reference is the title.
export function shortRef(value: string) {
  const file = /^file:(?:.*\/)?([^/@#]+)(?:@sha256:([0-9a-f]{8})[0-9a-f]*)?(#.*)?$/.exec(value);
  if (file) return `${file[1]}${file[2] ? `@${file[2]}` : ""}${file[3] ?? ""}`;
  const entry = /^entry:(.{8})/.exec(value);
  return entry ? `entry ${entry[1]}` : value;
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
    if (!isImage(path)) loadFile(path).then((file) => setText(file.text));
  }, [path]);
  return isImage(path) ? <img className="preview" src={fileUrl(path)} alt={path} /> : <pre className="preview">{text}</pre>;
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
  Choice: ({ props, bindings, emit }) => {
    const [selected, setSelected] = useBoundProp<string | null>(props.selected, bindings?.selected);
    const recorded = useContext(Recorded);
    return (
      <fieldset className="choice">
        <legend>{props.question}</legend>
        {props.options.map((o) => (
          <span key={o.id} className="option-wrap">
            <button className="option" aria-pressed={selected === o.id} onClick={() => (setSelected(o.id), emit("select"))}>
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
      <p className="faint mono">
        {path} @ {revision}
      </p>
      <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
      <p className="faint">Its source, as written:</p>
      <pre>{text}</pre>
    </section>
  );
}

type Mentions = {
  messages: { id: number; body: string; author: string | null; created_at: string }[];
  links: { id: number; from_ref: string; relation: string; to_ref: string; note: string | null; source_entry_id: string | null; author: string | null }[];
};

// The attributed facts that reference this instrument, per revision. Nothing is tallied or concluded.
function Decision({ path, revision, task, mentions }: { path: string; revision: string; task: TaskInfo; mentions: Mentions }) {
  const prefix = `file:${path}@`;
  const revisionIn = (text: string) => text.slice(text.indexOf(prefix) + prefix.length).match(/^[^\s#)]+/)?.[0] ?? "";
  const facts = [
    ...mentions.messages.map((m) => ({ id: `m${m.id}`, author: m.author, revision: revisionIn(m.body), what: `message ${m.id}`, text: m.body, entry: null })),
    ...mentions.links.map((l) => ({
      id: `l${l.id}`,
      author: l.author,
      revision: revisionIn(l.from_ref.includes(prefix) ? l.from_ref : l.to_ref.includes(prefix) ? l.to_ref : (l.note ?? "")),
      what: `link ${l.id}`,
      text: `${l.from_ref} ${l.relation} ${l.to_ref}${l.note ? `\n${l.note}` : ""}`,
      entry: l.source_entry_id,
    })),
  ];
  const peers = [...new Set([...task.participants.map((p) => p.name), ...facts.flatMap((f) => (f.author ? [f.author] : []))])];
  const revisions = [revision, ...new Set(facts.map((f) => f.revision).filter((r) => r !== revision))];
  return (
    <aside className="decision">
      <h2>Recorded</h2>
      <p className="faint">Host records that cite this instrument, by revision. Nothing is tallied.</p>
      {revisions.map((rev) => {
        const here = facts.filter((f) => f.revision === rev);
        return (
          <div key={rev} className="revision" data-revision={rev}>
            <h3 title={rev}>{rev === revision ? `Current revision ${rev.slice(7, 19)}` : `Earlier revision ${rev.slice(7, 19)} (not the current content; nothing here applies to it)`}</h3>
            <p className="kicker">Human</p>
            {here.filter((f) => f.author === null).map((f) => <Fact key={f.id} {...f} />)}
            {!here.some((f) => f.author === null) && <p className="no-response">human: no choice recorded</p>}
            <p className="kicker">Peers</p>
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

export function InstrumentTabs({ task, version, current, onOpen }: { task: TaskInfo; version: unknown; current: string | null; onOpen: (path: string | null) => void }) {
  const [list, setList] = useState<{ name: string; path: string }[]>([]);
  useEffect(() => {
    fetch(`/api/tasks/${task.id}/instruments`)
      .then((r) => r.json())
      .then(setList);
  }, [task.id, version]);
  return (
    <div className="tabs instruments" role="tablist">
      <button aria-current={!current} onClick={() => onOpen(null)}>Messages</button>
      {list.map((i) => (
        <button key={i.path} aria-current={i.path === current} onClick={() => onOpen(i.path)} title="Instrument written by an agent">
          {i.name}
        </button>
      ))}
    </div>
  );
}


// The file is read again whenever host state changes; only a new revision replaces the rendered view.
export function InstrumentView({ path, task, version }: { path: string; task: TaskInfo; version: unknown }) {
  const { pick } = useContext(Workspace);
  const [file, setFile] = useState<{ revision: string; text: string; ok: boolean }>();
  const [mentions, setMentions] = useState<Mentions>({ messages: [], links: [] });
  useEffect(() => {
    loadFile(path).then((loaded) => setFile((old) => (old?.revision === loaded.revision && old.text === loaded.text ? old : loaded)));
    fetch(`/api/mentions?text=${encodeURIComponent(`file:${path}@`)}`)
      .then((r) => r.json())
      .then(setMentions);
  }, [path, version]);
  if (!file) return <div className="instrument empty">Loading…</div>;
  const choice = `file:${path}@${file.revision}#option=`;
  const latest = mentions.messages.filter((m) => m.author === null && m.body.startsWith("Chose ") && m.body.includes(choice)).at(-1);
  const recorded = latest ? { option: latest.body.slice(latest.body.indexOf(choice) + choice.length).split(/\s/)[0], message: latest.id } : null;
  const result: Validated = file.ok ? validateInstrument(file.text) : { ok: false, errors: [file.text] };
  const options = result.ok ? choiceOptions(result.spec) : [];
  const handlers = {
    choose: async (params: Record<string, unknown>) => {
      const parsed = catalog.data.actions.choose.params.safeParse(params);
      if (parsed.success) await post("/api/choices", { path, revision: file.revision, ...parsed.data });
    },
  };
  const fallback = (errors: string[]) => <Fallback path={path} revision={file.revision} text={file.text} errors={errors} />;
  return (
    <div className="instrument">
      <div className="authored">
        <p className="authored-head">
          <span className="kicker">Written by an agent</span>
          <span className="mono" title={file.revision}>
            {path.split("/").pop()} @ {file.revision.slice(7, 19)}
          </span>
          {options.length > 0 && (
            <span className="options">
              {options.map((o) => (
                <button key={o.id} className="small" title="Add this option to the message references" onClick={() => pick(`file:${path}@${file.revision}#option=${o.id}`)}>
                  select option {o.id}
                </button>
              ))}
            </span>
          )}
        </p>
        <div className="canvas">
          <TaskDir.Provider value={task.dir}>
            <Recorded.Provider value={recorded}>
            {result.ok ? (
              <Contained key={file.revision} fallback={(error) => fallback([`render failed: ${error.message}`])}>
                <JSONUIProvider registry={registry} initialState={result.spec.state} handlers={handlers}>
                  <Renderer spec={result.spec} registry={registry} />
                </JSONUIProvider>
              </Contained>
            ) : (
              fallback(result.errors)
            )}
            </Recorded.Provider>
          </TaskDir.Provider>
        </div>
      </div>
      <Decision path={path} revision={file.revision} task={task} mentions={mentions} />
    </div>
  );
}

export function FileView({ value, onClose }: { value: string; onClose: () => void }) {
  const { pick } = useContext(Workspace);
  const [, path, pinned, selection] = /^file:([^@#]+)(?:@([^#]+))?(?:#(.*))?$/.exec(value) ?? [];
  const [file, setFile] = useState<{ revision: string; text: string; ok: boolean }>();
  const marked = /^L(\d+)-L(\d+)$/.exec(selection ?? "");
  const [range, setRange] = useState(marked ? { from: Number(marked[1]), to: Number(marked[2]) } : { from: 0, to: 0 });
  const shown = { from: range.from || 1, to: range.to || 1 };
  useEffect(() => {
    loadFile(path).then(setFile);
  }, [path]);
  const choose = (n: number, extend: boolean) => setRange(extend && range.from ? { from: Math.min(range.from, n), to: Math.max(range.to, n) } : { from: n, to: n });
  return (
    <section className="place file-place">
      <header className="place-head">
        <div className="title">
          <span className="kicker">File</span>
          <h1 className="mono">{path.split("/").pop()}</h1>
        </div>
        <p className="facts">
          <Path value={path} />
          <span className="mono" title={file?.revision}>
            revision {file?.revision.slice(7, 19)}
          </span>
          {pinned && file && pinned !== file.revision && <span className="error">The reference names revision {pinned.slice(7, 19)}; the file has changed since.</span>}
        </p>
        <div className="actions">
          <button onClick={onClose}>Close</button>
        </div>
      </header>
      <div className="file-view">
        {file && isImage(path) && <img src={fileUrl(path)} alt={path} />}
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
          <button>Add to references</button>
        </form>
      )}
    </section>
  );
}
