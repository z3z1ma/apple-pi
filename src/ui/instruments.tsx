import { Component, createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { defineRegistry, JSONUIProvider, Renderer, useBoundProp, type Components } from "@json-render/react";
import { catalog } from "../instruments/catalog.ts";
import { choiceOptions, validateInstrument, type Validated } from "../instruments/validate.ts";
import type { HostState } from "../host.ts";

type TaskInfo = HostState["tasks"][number];

// Host-owned navigation and selection, available to every view.
export const Workspace = createContext<{ open: (ref: string) => void; pick: (ref: string) => void }>({ open() {}, pick() {} });
const TaskDir = createContext("");

const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);
const fileUrl = (path: string) => `/api/file?path=${encodeURIComponent(path)}`;
const refsIn = (text: string) => text.match(/\b(?:entry|file):[^\s)]+/g) ?? [];

async function loadFile(path: string) {
  const response = await fetch(fileUrl(path));
  if (!response.ok) return { revision: "", text: `cannot load ${path}: ${(await response.json()).error}`, ok: false };
  return { revision: response.headers.get("x-revision")!, text: isImage(path) ? "" : await response.text(), ok: true };
}

export function RefChip({ value }: { value: string }) {
  const { open } = useContext(Workspace);
  return (
    <button className="ref" data-ref={value} onClick={() => open(value)}>
      {value}
    </button>
  );
}

function Preview({ path }: { path: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!isImage(path)) loadFile(path).then((file) => setText(file.text));
  }, [path]);
  return isImage(path) ? <img src={fileUrl(path)} alt={path} style={{ maxWidth: "100%" }} /> : <pre className="preview">{text}</pre>;
}

const components: Components<typeof catalog> = {
  Stack: ({ children }) => <div className="stack">{children}</div>,
  Columns: ({ props, children }) => (
    <section aria-label={props.title} className="columns">
      {props.title && <b>{props.title}</b>}
      <div style={{ display: "flex", gap: 16 }}>{children}</div>
    </section>
  ),
  Text: ({ props }) => <p>{props.text}</p>,
  Preview: ({ props }) => <Preview path={`${useContext(TaskDir)}/${props.path}`} />,
  Table: ({ props }) => (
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
  ),
  Choice: ({ props, bindings, emit }) => {
    const [selected, setSelected] = useBoundProp<string | null>(props.selected, bindings?.selected);
    return (
      <fieldset>
        <legend>{props.question}</legend>
        {props.options.map((o) => (
          <button key={o.id} aria-pressed={selected === o.id} onClick={() => (setSelected(o.id), emit("select"))}>
            {o.label}
          </button>
        ))}
      </fieldset>
    );
  },
  TextInput: ({ props, bindings }) => {
    const [value, setValue] = useBoundProp<string>(props.value, bindings?.value);
    return (
      <label>
        {props.label} <input value={value ?? ""} onChange={(e) => setValue(e.target.value)} />
      </label>
    );
  },
  Ref: ({ props }) => {
    const dir = useContext(TaskDir);
    const t = props.target;
    const ref = t.kind === "entry" ? `entry:${t.id}` : `file:${dir}/${t.path}${t.revision ? `@${t.revision}` : ""}`;
    return (
      <span>
        {props.label}: <RefChip value={ref} />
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
      <b>This instrument cannot be shown. Nothing in it was rendered or run.</b>
      <p className="label">
        {path} @ {revision}
      </p>
      <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
      <pre>{text}</pre>
    </section>
  );
}

type Mentions = {
  messages: { id: number; body: string; author: string | null; created_at: string }[];
  links: { id: number; from_ref: string; relation: string; to_ref: string; note: string | null; source_entry_id: string | null; author: string | null }[];
};

// The attributed facts that reference this instrument, per revision. Nothing is tallied or concluded.
function Decision({ path, revision, task, version }: { path: string; revision: string; task: TaskInfo; version: unknown }) {
  const [mentions, setMentions] = useState<Mentions>({ messages: [], links: [] });
  useEffect(() => {
    fetch(`/api/mentions?text=${encodeURIComponent(`file:${path}@`)}`)
      .then((r) => r.json())
      .then(setMentions);
  }, [path, version]);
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
    <section className="decision">
      {revisions.map((rev) => {
        const here = facts.filter((f) => f.revision === rev);
        return (
          <div key={rev} className="revision" data-revision={rev}>
            <b>{rev === revision ? `Current revision ${rev}` : `Earlier revision ${rev} (not the current content; nothing here applies to it)`}</b>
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
    </section>
  );
}

function Fact({ author, what, text, entry }: { author: string | null; what: string; text: string; entry: string | null }) {
  return (
    <div className="fact" data-author={author ?? "human"}>
      <span className="label">
        {author ?? "human"} · {what}
      </span>
      {entry && <RefChip value={`entry:${entry}`} />}
      <pre>{text}</pre>
      {refsIn(text).map((ref, i) => <RefChip key={i} value={ref} />)}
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
    <span className="instruments">
      <button className={current ? "" : "selected"} onClick={() => onOpen(null)}>messages</button>
      {list.map((i) => (
        <button key={i.path} className={i.path === current ? "selected" : ""} onClick={() => onOpen(i.path)}>
          {i.name}
        </button>
      ))}
    </span>
  );
}

// The file is read again whenever host state changes; only a new revision replaces the rendered view.
export function InstrumentView({ path, task, version }: { path: string; task: TaskInfo; version: unknown }) {
  const { pick } = useContext(Workspace);
  const [file, setFile] = useState<{ revision: string; text: string; ok: boolean }>();
  useEffect(() => {
    loadFile(path).then((loaded) => setFile((old) => (old?.revision === loaded.revision && old.text === loaded.text ? old : loaded)));
  }, [path, version]);
  if (!file) return <div className="log">Loading…</div>;
  const result: Validated = file.ok ? validateInstrument(file.text) : { ok: false, errors: [file.text] };
  const handlers = {
    choose: async (params: Record<string, unknown>) => {
      const parsed = catalog.data.actions.choose.params.safeParse(params);
      if (!parsed.success) return;
      const response = await fetch("/api/choices", { method: "POST", body: JSON.stringify({ path, revision: file.revision, ...parsed.data }) });
      if (!response.ok) alert((await response.json()).error);
    },
  };
  const fallback = (errors: string[]) => <Fallback path={path} revision={file.revision} text={file.text} errors={errors} />;
  return (
    <div className="log instrument">
      <TaskDir.Provider value={task.dir}>
        {result.ok ? (
          <Contained key={file.revision} fallback={(error) => fallback([`render failed: ${error.message}`])}>
            <JSONUIProvider registry={registry} initialState={result.spec.state} handlers={handlers}>
              <Renderer spec={result.spec} registry={registry} />
            </JSONUIProvider>
          </Contained>
        ) : (
          fallback(result.errors)
        )}
      </TaskDir.Provider>
      {result.ok && (
        <p className="options">
          {choiceOptions(result.spec).map((o) => (
            <button key={o.id} onClick={() => pick(`file:${path}@${file.revision}#option=${o.id}`)}>
              select option {o.id}
            </button>
          ))}
        </p>
      )}
      <Decision path={path} revision={file.revision} task={task} version={version} />
    </div>
  );
}

export function FileView({ value, onClose }: { value: string; onClose: () => void }) {
  const { pick } = useContext(Workspace);
  const [, path, pinned, selection] = /^file:([^@#]+)(?:@([^#]+))?(?:#(.*))?$/.exec(value) ?? [];
  const [file, setFile] = useState<{ revision: string; text: string; ok: boolean }>();
  const [range, setRange] = useState({ from: 1, to: 1 });
  useEffect(() => {
    loadFile(path).then(setFile);
  }, [path]);
  const marked = /^L(\d+)-L(\d+)$/.exec(selection ?? "");
  return (
    <section>
      <div className="bar">
        <b>{path}</b>
        <span className="label">revision {file?.revision}</span>
        {pinned && file && pinned !== file.revision && <span className="error">referenced revision {pinned}; the file has changed since</span>}
        <button onClick={onClose}>Close</button>
      </div>
      <div className="log file-view">
        {file && isImage(path) && <img src={fileUrl(path)} alt={path} style={{ maxWidth: "100%" }} />}
        {file &&
          !isImage(path) &&
          file.text.split("\n").map((line, i) => (
            <pre key={i} className={marked && i + 1 >= Number(marked[1]) && i + 1 <= Number(marked[2]) ? "line marked" : "line"}>
              {String(i + 1).padStart(4)} {line}
            </pre>
          ))}
      </div>
      {file?.ok && (
        <form
          className="lines"
          onSubmit={(event) => {
            event.preventDefault();
            pick(`file:${path}@${file.revision}${isImage(path) ? "" : `#L${range.from}-L${range.to}`}`);
          }}
        >
          {!isImage(path) && (
            <>
              lines <input name="from" type="number" min={1} value={range.from} onChange={(e) => setRange({ ...range, from: Number(e.target.value) })} />
              to <input name="to" type="number" min={1} value={range.to} onChange={(e) => setRange({ ...range, to: Number(e.target.value) })} />
            </>
          )}
          <button>Select</button>
        </form>
      )}
    </section>
  );
}

export function SelectionTray({ refs, onChange }: { refs: string[]; onChange: (refs: string[]) => void }) {
  if (!refs.length) return null;
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value.trim();
    const to = field("to").split(",").map((n) => n.trim()).filter(Boolean);
    const message = `${field("words")}\n\nReferences:\n${refs.map((r) => `- ${r}`).join("\n")}`;
    const response = await fetch("/api/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, to, task: field("task") ? Number(field("task")) : undefined }),
    });
    if (!response.ok) return alert((await response.json()).error);
    onChange([]);
  }
  return (
    <form className="tray" onSubmit={send}>
      <b>Selected</b>
      {refs.map((r) => (
        <span key={r} className="picked">
          <RefChip value={r} />
          <button type="button" onClick={() => onChange(refs.filter((x) => x !== r))}>
            ×
          </button>
        </span>
      ))}
      <textarea name="words" placeholder="A few words" />
      <input name="to" placeholder="to (names)" />
      <input name="task" placeholder="task (id)" />
      <button>Send selection</button>
    </form>
  );
}
