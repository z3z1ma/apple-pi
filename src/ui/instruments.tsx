import { Component, createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defineRegistry, JSONUIProvider, Renderer, useBoundProp, type Components } from "@json-render/react";
import { catalog } from "../instruments/catalog.ts";
import { choiceOptions, validateInstrument } from "../instruments/validate.ts";
import * as api from "./api.ts";
import { clock, type HostState, type Instrument, type Mentions, type TaskFile, type TaskInfo } from "./api.ts";
import { Live } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import "./instruments.css";

// Host-owned navigation and selection, available to every view.
export const Workspace = createContext<{ open: (ref: string) => void; pick: (ref: string) => void }>({ open() {}, pick() {} });
const TaskDir = createContext("");
// The revision the host loaded, and the option the human last clicked in it.
const Loaded = createContext<{ revision: string; clicked: { current: string | null } }>({ revision: "", clicked: { current: null } });

export const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);
const isHtml = (path: string) => /\.html$/i.test(path);
const short = (revision: string) => revision.slice(7, 15);
const fileName = (path: string) => path.split("/").pop()!;

// A task image, fetched with the human's token, as an object URL that lives as long as the component.
export function TaskImage({ path, className }: { path: string; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = "";
    api.taskFileUrl(path).then((made) => setUrl((current = made)));
    return () => URL.revokeObjectURL(current);
  }, [path]);
  return url ? <img className={className} src={url} alt={path} /> : null;
}

// A reference ends at whitespace, a closing parenthesis or punctuation that ends a sentence.
const refPattern = /(\b(?:entry|file):[^\s)]*[^\s).,;:!?]|\bmessage:\d+)/g;

// Prose with each exact reference shown as a chip that opens it.
export function Linked({ text }: { text: string }) {
  return <div className="prose">{text.split(refPattern).map((part, i) => (i % 2 ? <RefChip key={i} value={part} /> : part))}</div>;
}

// entry:<trajectory>/<id>, file:<path>@sha256:<hex>#<selection> and message:<id>, shortened for reading; the full reference is the title.
export function shortRef(value: string) {
  const file = /^file:(?:.*\/)?([^/@#]+)(?:@sha256:([0-9a-f]{8})[0-9a-f]*)?(#.*)?$/.exec(value);
  if (file) return `${file[1]}${file[2] ? `@${file[2]}` : ""}${file[3] ?? ""}`;
  const entry = /^entry:(.+)\/([^/#]{1,8})[^/#]*(#.*)?$/.exec(value);
  if (entry) return `entry ${entry[1]}/${entry[2]}${entry[3] ?? ""}`;
  return value.startsWith("message:") ? `m${value.slice(8)}` : value;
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

// Agent-made HTML runs in an opaque origin with no network: the frame cannot reach the page, its token or
// storage, the host, or any URL. The page's own policy forbids any frame navigating to a URL.
const framePolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'";

function HtmlFrame({ html, title }: { html: string; title: string }) {
  return <iframe className="html-frame" title={title} sandbox="allow-scripts" srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="${framePolicy}">${html}`} />;
}

function Preview({ path }: { path: string }) {
  const [file, setFile] = useState<TaskFile>();
  useEffect(() => {
    if (!isImage(path)) api.taskFile(path).then(setFile);
  }, [path]);
  if (isImage(path))
    return (
      <figure className="preview image-frame">
        <TaskImage path={path} />
      </figure>
    );
  if (!file) return null;
  if (!file.ok) return <p className="preview fail-fact">{file.text}</p>;
  return (
    <figure className="preview">
      {isHtml(path) ? (
        <div className="preview-frame">
          <HtmlFrame html={file.text} title={fileName(path)} />
        </div>
      ) : (
        <pre>{file.text}</pre>
      )}
      <figcaption title={file.revision}>
        {fileName(path)} @ {short(file.revision)}
      </figcaption>
    </figure>
  );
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
    <div className="table-wrap">
      <table>
        <thead>
          <tr>{props.columns.map((c, i) => <th key={i}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {props.rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  ),
  // The human's control: host-drawn, never pressed by the view. The host's mark for a recorded choice sits outside the frame.
  Choice: ({ props, bindings, emit, on }) => {
    const [, setSelected] = useBoundProp<string | null>(props.selected, bindings?.selected);
    const { revision, clicked } = useContext(Loaded);
    const live = useContext(Live);
    const [pointed, setPointed] = useState<string | null>(null);
    const bound = on("select").bound;
    return (
      <fieldset className="choice">
        <legend>{props.question}</legend>
        <div className="choose">
          {props.options.map((o) => (
            <button
              key={o.id}
              className="btn choose-option"
              disabled={!live || !bound}
              onPointerEnter={() => setPointed(o.id)}
              onPointerLeave={() => setPointed(null)}
              onFocus={() => setPointed(o.id)}
              onBlur={() => setPointed(null)}
              onClick={() => {
                clicked.current = o.id;
                setSelected(o.id);
                emit("select");
              }}
            >
              Choose {o.label}
            </button>
          ))}
        </div>
        <p className="choose-says">
          {bound ? `Records your choice${pointed ? ` of ${pointed}` : ""} on revision ${short(revision)} as a task message. It starts nothing.` : "This choice is connected to nothing. Choosing here records nothing."}
        </p>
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
      <h3>This view cannot be shown. Nothing in it was rendered or run.</h3>
      <p className="fact-line">
        {fileName(path)} @ {short(revision) || "not loaded"}
      </p>
      <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
      <p className="label">Its source, as written</p>
      <pre>{text}</pre>
    </section>
  );
}

type Position = {
  key: string;
  revision: string;
  option: string | null;
  // null: the human; "host" for a host fact.
  author: string | null;
  what: string;
  relation: string | null;
  at: string;
  text: string;
  evidence: string[];
  choice: boolean;
};
type Asked = { key: string; revision: string; responder: string; asker: string | null; request: number; answeredBy: number | null; at: string };

// Every message and link citing a revision of the file, sorted into attributed positions and the requests that asked someone.
function recordsOf(path: string, task: TaskInfo, mentions: Mentions) {
  const prefix = `file:${path}@`;
  const cite = (text: string) => {
    const at = text.indexOf(prefix);
    if (at < 0) return null;
    const ref = text.slice(at).match(refPattern)![0];
    const [revision, selection = ""] = ref.slice(prefix.length).split("#");
    return { ref, revision, option: /^option=(.+)$/.exec(selection)?.[1] ?? null };
  };
  const positions: Position[] = [];
  const asked: Asked[] = [];
  for (const m of mentions.messages) {
    const c = cite(m.body)!;
    if (m.responder) {
      asked.push({ key: `r${m.id}`, revision: c.revision, responder: m.responder, asker: m.author, request: m.id, answeredBy: m.answered_by, at: m.created_at });
      continue;
    }
    const human = m.kind === "message" && m.author === null;
    const choice = human && m.task_id === task.id && m.body.startsWith("Chose ") && c.option !== null;
    positions.push({
      key: `m${m.id}`,
      revision: c.revision,
      option: c.option,
      author: human ? null : (m.author ?? "host"),
      what: `${m.kind === "message" ? "message" : m.kind} m${m.id}`,
      relation: null,
      at: m.created_at,
      text: choice ? m.body.split("\n\n").slice(1).join("\n\n") : m.body,
      evidence: [],
      choice,
    });
  }
  for (const l of mentions.links) {
    const fromCites = l.from_ref.startsWith(prefix);
    const c = cite(fromCites ? l.from_ref : l.to_ref.startsWith(prefix) ? l.to_ref : (l.note ?? ""));
    if (!c) continue;
    positions.push({
      key: `l${l.id}`,
      revision: c.revision,
      option: c.option,
      author: l.author,
      what: `link ${l.id}`,
      relation: l.relation,
      at: l.created_at,
      text: l.note ?? "",
      evidence: [fromCites ? l.to_ref : l.from_ref, ...(l.source_entry_id && l.author ? [`entry:${l.author}/${l.source_entry_id}`] : [])],
      choice: false,
    });
  }
  return { positions, asked };
}

function PositionRow({ p, state }: { p: Position; state?: HostState }) {
  const id = state?.trajectories.find((t) => t.name === p.author)?.id ?? p.author ?? "";
  return (
    <div className="position" data-author={p.author ?? "human"} data-choice={p.choice || undefined}>
      <div className="who">
        {p.choice ? (
          <span className="seal">✓ You chose {p.option}</span>
        ) : (
          <span className="attribution" style={p.author && p.author !== "host" ? agentStyle(id) : undefined}>
            {p.author && p.author !== "host" && <Mark state={state} name={p.author} size="xs" />}
            <b>{p.author ?? "you"}</b>
            {(p.relation || p.option) && <span>{[p.relation, p.option && `on ${p.option}`].filter(Boolean).join(" ")}</span>}
          </span>
        )}
      </div>
      <div className="what">
        {p.text ? <Linked text={p.text} /> : p.choice && <p className="silence">No note.</p>}
        {p.evidence.length > 0 && (
          <p className="evidence-refs">
            {p.evidence.map((ref) => (
              <RefChip key={ref} value={ref} />
            ))}
          </p>
        )}
        <p className="meta">
          {p.what} · {clock(p.at)}
          {p.option && ` · option ${p.option}`} · revision {short(p.revision)}
        </p>
      </div>
    </div>
  );
}

function AskedRow({ a, state }: { a: Asked; state?: HostState }) {
  const id = state?.trajectories.find((t) => t.name === a.responder)?.id ?? a.responder;
  return (
    <div className="position was-asked" data-author={a.responder} data-answered={a.answeredBy !== null || undefined}>
      <div className="who">
        <span className={a.answeredBy === null ? "attribution silent" : "attribution"} style={a.responder !== "human" ? agentStyle(id) : undefined}>
          {a.responder !== "human" && <Mark state={state} name={a.responder} size="xs" />}
          <b>{a.responder === "human" ? "you" : a.responder}</b>
          <span>{a.answeredBy === null ? "no response" : `answered in m${a.answeredBy}`}</span>
        </span>
      </div>
      <div className="what">
        <p className="meta">
          asked by {a.asker ?? "you"} in request <RefChip value={`message:${a.request}`} /> · {clock(a.at)} · revision {short(a.revision)}
        </p>
      </div>
    </div>
  );
}

// The attributed records that cite this view, per revision. Nothing is tallied or concluded.
function Positions({ name, revision, positions, asked, state }: { name: string; revision: string; positions: Position[]; asked: Asked[]; state?: HostState }) {
  const revisions = [revision, ...new Set([...positions, ...asked].map((r) => r.revision).filter((r) => r !== revision))];
  return (
    <section className="positions" aria-label="Positions">
      <header className="positions-head">
        <span className="label">Positions</span>
        <p>Each message and link that cites {name}, with its author, as the host recorded it. Nothing is tallied.</p>
      </header>
      {revisions.map((rev) => {
        const here = positions.filter((p) => p.revision === rev).sort((a, b) => Number(b.choice) - Number(a.choice));
        const silent = asked.filter((a) => a.revision === rev);
        return (
          <div key={rev} className="revision" data-revision={rev}>
            <h3 title={rev}>{rev === revision ? `revision ${short(rev)}, the one shown` : `earlier revision ${short(rev)}: these records are about content no longer shown`}</h3>
            {here.map((p) => (
              <PositionRow key={p.key} p={p} state={state} />
            ))}
            {silent.map((a) => (
              <AskedRow key={a.key} a={a} state={state} />
            ))}
            {!here.length && !silent.length && <p className="silence">Nothing recorded on this revision.</p>}
          </div>
        );
      })}
    </section>
  );
}

export function InstrumentTabs({ list, current, messages, onOpen }: { list: Instrument[]; current: string | null; messages: number; onOpen: (path: string | null) => void }) {
  return (
    <div className="tabs instruments" role="tablist">
      <button className="btn" role="tab" aria-current={!current} onClick={() => onOpen(null)}>
        Messages <span className="count">{messages}</span>
      </button>
      {list.map((i) => (
        <button key={i.path} className="btn authored-tab" role="tab" aria-current={i.path === current} onClick={() => onOpen(i.path)} title={`View written by an agent: ${i.path}`}>
          {i.name}
        </button>
      ))}
    </div>
  );
}

// What the agent wrote: validated and rendered inside the error boundary, so no view can blank the page.
function Authored({ path, file, task, onRefused }: { path: string; file: TaskFile; task: TaskInfo; onRefused: (message: string) => void }) {
  const result = useMemo(() => validateInstrument(file.text), [file.text]);
  const clicked = useRef<string | null>(null);
  if (!result.ok) return <Fallback path={path} revision={file.revision} text={file.text} errors={result.errors} />;
  const handlers = {
    choose: async (params: Record<string, unknown>) => {
      const parsed = catalog.data.actions.choose.params.safeParse(params);
      if (!parsed.success) return onRefused("The view's choice binding did not name an option; nothing was recorded.");
      if (parsed.data.option !== clicked.current) return onRefused(`The view's binding names option ${parsed.data.option}, not the ${clicked.current} you clicked; nothing was recorded.`);
      onRefused("");
      await api.choose({ path, revision: file.revision, ...parsed.data });
    },
  };
  return (
    <div className="canvas">
      <TaskDir.Provider value={task.dir}>
        <Loaded.Provider value={{ revision: file.revision, clicked }}>
          <JSONUIProvider registry={registry} initialState={result.spec.state} handlers={handlers}>
            <Renderer spec={result.spec} registry={registry} />
          </JSONUIProvider>
        </Loaded.Provider>
      </TaskDir.Provider>
    </div>
  );
}

function Tab({ path, revision }: { path: string; revision: string }) {
  return (
    <p className="authored-head">
      <span>made by an agent</span>
      <span className="mono" title={`${path}\n${revision}`}>
        {fileName(path)} · revision {short(revision) || "not loaded"}
      </span>
    </p>
  );
}

// The file is read again only when the host lists a new revision; the records citing it, at every host change.
export function InstrumentView({ path, revision, task, state }: { path: string; revision: string; task: TaskInfo; state?: HostState }) {
  const { pick } = useContext(Workspace);
  const [file, setFile] = useState<TaskFile>();
  const [mentions, setMentions] = useState<Mentions>({ messages: [], links: [] });
  const [refused, setRefused] = useState("");
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path, revision]);
  useEffect(() => {
    if (!isHtml(path)) api.mentions(`file:${path}@`).then(setMentions);
  }, [path, state]);
  if (!file) return <div className="instrument empty">Loading…</div>;
  const fallback = (errors: string[]) => <Fallback path={path} revision={file.revision} text={file.text} errors={errors} />;

  if (isHtml(path))
    return (
      <div className="instrument whole">
        <div className="authored">
          <Tab path={path} revision={file.revision} />
          {file.ok ? <HtmlFrame key={file.revision} html={file.text} title={fileName(path)} /> : fallback([file.text])}
        </div>
      </div>
    );

  const { positions, asked } = recordsOf(path, task, mentions);
  const choices = positions.filter((p) => p.choice);
  const recorded = choices.filter((p) => p.revision === file.revision).at(-1);
  const earlier = !recorded ? choices.at(-1) : undefined;
  const validated = file.ok ? validateInstrument(file.text) : null;
  const options = validated?.ok ? choiceOptions(validated.spec) : [];
  return (
    <div className="instrument">
      <div className="decision-frame">
        <div className="authored">
          <Tab path={path} revision={file.revision} />
          {file.ok ? (
            <Contained key={file.revision} fallback={(error) => fallback([`render failed: ${error.message}`])}>
              <Authored path={path} file={file} task={task} onRefused={setRefused} />
            </Contained>
          ) : (
            fallback([file.text])
          )}
        </div>
        {recorded && (
          <p className="host-mark seal" title={`Host record: message ${recorded.key.slice(1)}`}>
            ✓ You chose {recorded.option} · revision {short(recorded.revision)} · {clock(recorded.at)} · {recorded.key}
          </p>
        )}
      </div>
      <div className="frame-foot">
        {refused && <p className="fail-fact fact-line">{refused}</p>}
        {earlier && (
          <p className="fact-line earlier-choice">
            No choice recorded on this revision. Your choice of {earlier.option} ({earlier.key}, {clock(earlier.at)}) belongs to revision {short(earlier.revision)}.
          </p>
        )}
        {file.ok && (
          <p className="fact-line attach">
            <span>Attach to my message</span>
            {options.map((o) => (
              <button key={o.id} className="btn small" onClick={() => pick(`file:${path}@${file.revision}#option=${o.id}`)}>
                option {o.id}
              </button>
            ))}
            <button className="btn small" onClick={() => pick(`file:${path}@${file.revision}`)}>
              this revision
            </button>
          </p>
        )}
      </div>
      <Positions name={fileName(path)} revision={file.revision} positions={positions} asked={asked} state={state} />
    </div>
  );
}
