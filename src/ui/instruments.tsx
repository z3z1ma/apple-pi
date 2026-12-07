import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { JSONUIProvider, Renderer, useStateStore } from "@json-render/react";
import type { Spec } from "@json-render/core";
import { actions, reference } from "../instruments/catalog.ts";
import { choiceOptions, validateInstrument } from "../instruments/validate.ts";
import * as api from "./api.ts";
import { clock, type HostState, type Instrument, type Mentions, type TaskFile, type TaskInfo } from "./api.ts";
import { focusOf } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import { fileName, HtmlFrame, short } from "./views/evidence.tsx";
import { Contained, reads, useData, useTheme, ViewContext, Workspace, type ViewHost } from "./views/host.tsx";
import { DecisionKey, Loaded, type Recorded, type Sent } from "./views/inputs.tsx";
import { registry } from "./views/registry.tsx";
import { RefChip, refPattern, Words as Linked } from "./words.tsx";
import "./instruments.css";

export { Linked, RefChip, refPattern };
export { fileName, isImage, short, TaskImage } from "./views/evidence.tsx";
export { Workspace, type Draft } from "./views/host.tsx";

const isHtml = (path: string) => /\.html$/i.test(path);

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

function Fallback({ path, revision, text, errors, report }: { path: string; revision: string; text: string; errors: string[]; report?: (message: string) => void }) {
  useEffect(() => report?.(errors.join("; ")), [errors.join("\n")]);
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
      // The human's own message is named and opened, not repeated.
      text: choice ? m.body.split("\n\n").slice(1).join("\n\n") : human ? "" : m.body,
      evidence: human && !choice ? [`message:${m.id}`] : [],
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
  return (
    <div className="position" data-author={p.author ?? "human"} data-choice={p.choice || undefined}>
      <div className="who">
        {p.choice ? (
          <span className="seal">✓ You chose {p.option}</span>
        ) : (
          <span className="attribution" style={p.author && p.author !== "host" ? agentStyle(state, p.author) : undefined}>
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
  return (
    <div className="position was-asked" data-author={a.responder} data-answered={a.answeredBy !== null || undefined}>
      <div className="who">
        <span className={a.answeredBy === null ? "attribution silent" : "attribution"} style={a.responder !== "human" ? agentStyle(state, a.responder) : undefined}>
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
          <span className="tab-mark">agent-made</span>
        </button>
      ))}
    </div>
  );
}

// The note each Choice's binding reads from state, labelled as the agent's TextInput bound to it labels it.
function notesOf(spec: Spec) {
  const elements = Object.values(spec.elements);
  return Object.fromEntries(
    Object.entries(spec.elements).flatMap(([key, el]) => {
      const select = el.on?.select;
      const path = Array.isArray(select) ? undefined : (select?.params?.note as { $state?: unknown } | undefined)?.$state;
      if (el.type !== "Choice" || typeof path !== "string") return [];
      const input = elements.find((other) => other.type === "TextInput" && (other.props.value as { $bindState?: unknown } | undefined)?.$bindState === path);
      return [[key, { path, label: input ? String(input.props.label) : "Note" }]];
    }),
  );
}

type Framing = { path: string; file: TaskFile; task: TaskInfo; recorded: Recorded | null; sent?: Sent | null; finished: boolean; onRefused: (message: string) => void; onChosen?: (result: api.Result | null) => void };

// What the agent wrote, in its labelled boundary, then each of its choices drawn by the host below it. Validated and
// rendered inside the error boundary, so no view can blank the page.
function Framed(framing: Framing) {
  const { path, file, task } = framing;
  const report = (message: string) => api.reportViewError({ task: task.id, path, revision: file.revision, message });
  const failed = (errors: string[]) => (
    <div className="authored">
      <Tab path={path} revision={file.revision} />
      <Fallback path={path} revision={file.revision} text={file.text} errors={errors} report={file.ok ? report : undefined} />
    </div>
  );
  if (!file.ok) return failed([file.text]);
  return (
    <Contained key={file.revision} fallback={(error) => failed([`render failed: ${error.message}`])}>
      <Authored {...framing} failed={failed} report={report} />
    </Contained>
  );
}

// A relative file is in the task directory and a view in its instruments/ folder; the host decides how to show it.
const absolute = (ref: string, dir: string) => ref.replace(/^(file:|view:)(?!\/)/, (_, kind) => `${kind}${dir}/${kind === "view:" ? "instruments/" : ""}`);

function Authored({ path, file, task, recorded, sent = null, finished, onRefused, onChosen, failed, report }: Framing & { failed: (errors: string[]) => ReactNode; report: (message: string) => void }) {
  const workspace = useContext(Workspace);
  const result = useMemo(() => validateInstrument(file.text), [file.text]);
  const data = useData(result.ok ? result.spec.data : undefined, task.dir);
  const theme = useTheme();
  const clicked = useRef<string | null>(null);
  const failing = Object.entries(data?.errors ?? {});
  useEffect(() => failing.forEach(([name, error]) => report(`data ${name}: ${error}`)), [JSON.stringify(failing)]);
  if (!result.ok) return failed(result.errors);
  const head = <Tab path={path} revision={file.revision} />;
  if (!data)
    return (
      <div className="authored">
        {head}
        <p className="canvas reading">reading data</p>
      </div>
    );
  const host: ViewHost = {
    dir: task.dir,
    theme,
    attach: workspace.pick,
    draft: (text) => workspace.draft({ task: task.id, path, revision: file.revision, text }),
    open: (ref) => workspace.open(absolute(ref, task.dir)),
    report,
    live: { state: workspace.state, partials: workspace.partials, read: reads },
  };
  const notes = notesOf(result.spec);
  const decisions = Object.keys(result.spec.elements).filter((key) => result.spec.elements[key].type === "Choice");
  const handlers = {
    choose: async (params: Record<string, unknown>) => {
      const parsed = actions.choose.params.safeParse(params);
      if (!parsed.success) return onRefused("The view's choice binding did not name an option; nothing was recorded.");
      if (parsed.data.option !== clicked.current) return onRefused(`The view's binding names option ${parsed.data.option}, not the ${clicked.current} you clicked; nothing was recorded.`);
      onRefused("");
      const result = await api.choose({ task: task.id, path, revision: file.revision, ...parsed.data });
      onChosen?.(result);
    },
    draft: (params: Record<string, unknown>) => {
      const parsed = actions.draft.params.safeParse(params);
      if (parsed.success) host.draft(parsed.data.text);
      else onRefused("The view's draft had no text; nothing was offered.");
    },
    open: (params: Record<string, unknown>) => {
      const parsed = reference.safeParse(params.ref);
      if (parsed.success) host.open(parsed.data);
      else onRefused(`The view asked to open ${JSON.stringify(params.ref)}, which is not a reference; nothing was opened.`);
    },
  };
  return (
    <ViewContext.Provider value={host}>
      <Loaded.Provider value={{ revision: file.revision, clicked, notes, recorded, finished, sent }}>
        <JSONUIProvider registry={registry} initialState={{ ...result.spec.state, data: data.values }} handlers={handlers}>
          <Refresh values={data.values} />
          <div className="authored">
            {head}
            {failing.map(([name, error]) => (
              <p key={name} className="view-error" role="alert">
                data {name}: {error}
              </p>
            ))}
            <div className="canvas">
              <Renderer spec={result.spec} registry={registry} />
            </div>
          </div>
          {decisions.map((key) => (
            <DecisionKey.Provider key={key} value={key}>
              <Renderer spec={{ ...result.spec, root: key }} registry={registry} />
            </DecisionKey.Provider>
          ))}
        </JSONUIProvider>
      </Loaded.Provider>
    </ViewContext.Provider>
  );
}

// Each data source's latest value, written into view state at /data/<name>.
function Refresh({ values }: { values: Record<string, unknown> }) {
  const store = useStateStore();
  useEffect(() => store.update(Object.fromEntries(Object.entries(values).map(([name, value]) => [`/data/${name}`, value]))), [values]);
  return null;
}

function Tab({ path, revision }: { path: string; revision: string }) {
  return (
    <p className="authored-head" title={`${path}\n${revision}`}>
      <span className="tag">agent-made</span>
      <span>{fileName(path)}</span>
      <span>revision {short(revision) || "not loaded"}</span>
    </p>
  );
}

// An agent-made view alone in its labelled boundary, with the host's choice control and its guard, for the Needs You sheet.
export function AgentView({ path, task, onChosen }: { path: string; task: TaskInfo; onChosen: (result: api.Result | null) => void }) {
  const [file, setFile] = useState<TaskFile>();
  const [refused, setRefused] = useState("");
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path]);
  if (!file) return null;
  return (
    <>
      <Framed path={path} file={file} task={task} recorded={null} finished={false} onRefused={setRefused} onChosen={onChosen} />
      {refused && <p className="fail-fact fact-line">{refused}</p>}
    </>
  );
}

// The file is read again only when the host lists a new revision; the records citing it, at every host change.
export function InstrumentView({ path, revision, task, state, finished }: { path: string; revision: string; task: TaskInfo; state?: HostState; finished: boolean }) {
  const { pick, draft, writeTo } = useContext(Workspace);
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
          {file.ok ? (
            <HtmlFrame
              key={file.revision}
              html={file.text}
              title={fileName(path)}
              onDraft={(text) => draft({ task: task.id, path, revision: file.revision, text })}
              onError={(message) => api.reportViewError({ task: task.id, path, revision: file.revision, message })}
            />
          ) : (
            fallback([file.text])
          )}
        </div>
      </div>
    );

  const { positions, asked } = recordsOf(path, task, mentions);
  const choices = positions.filter((p) => p.choice);
  const recorded = choices.filter((p) => p.revision === file.revision).at(-1);
  const sent = positions.filter((p) => p.author === null && !p.choice && p.revision === file.revision).at(-1);
  const earlier = !recorded ? choices.at(-1) : undefined;
  const validated = file.ok ? validateInstrument(file.text) : null;
  const options = validated?.ok ? choiceOptions(validated.spec) : [];
  const seal = recorded && {
    option: recorded.option!,
    seal: `✓ You chose ${recorded.option} · revision ${short(recorded.revision)} · ${clock(recorded.at)} · ${recorded.key}`,
    title: `Host record: message ${recorded.key.slice(1)}`,
  };
  return (
    <div className="instrument">
      <Framed path={path} file={file} task={task} recorded={seal ?? null} sent={sent ?? null} finished={finished} onRefused={setRefused} />
      <div className="frame-foot">
        {refused && <p className="fail-fact fact-line">{refused}</p>}
        {earlier && (
          <p className="fact-line earlier-choice">
            No choice recorded on this revision. Your choice of {earlier.option} ({earlier.key}, {clock(earlier.at)}) belongs to revision {short(earlier.revision)}.
          </p>
        )}
        {recorded && (
          <p className="fact-line chose-line">
            Recorded. Nobody was woken.
            {!finished && (
              <button className="btn small" onClick={() => writeTo(task.id)}>
                Write to those on the task
              </button>
            )}
          </p>
        )}
        {file.ok && (
          <details className="attach">
            <summary className="fact-line">Attach to my message</summary>
            <p className="fact-line">
              {options.map((o) => (
                <button key={o.id} className="btn small" onClick={() => pick(`file:${path}@${file.revision}#option=${o.id}`)}>
                  option {o.id}
                </button>
              ))}
              <button className="btn small" onClick={() => pick(`file:${path}@${file.revision}`)}>
                this revision
              </button>
            </p>
          </details>
        )}
      </div>
      <Positions name={fileName(path)} revision={file.revision} positions={positions} asked={asked} state={state} />
    </div>
  );
}

// A view in the side panel, beside an agent's record: the same view as on its task page, read again on each new revision.
export function ViewBeside({ path, state, onClose }: { path: string; state?: HostState; onClose: () => void }) {
  const task = state?.tasks.find((t) => path.startsWith(`${t.dir}/instruments/`));
  const [list, setList] = useState<Instrument[]>([]);
  useEffect(() => {
    if (task) api.instruments(task.id).then(setList, () => {});
  }, [task?.id, state]);
  const listed = list.find((i) => i.path === path);
  return (
    <>
      <header className="panel-h">
        <span className="panel-what">
          <span className="label">View</span>
          <b>task {task?.id ?? "?"}</b>
        </span>
        {task && (
          <button className="link" onClick={() => go(paths.task(task.id, path))}>
            open full width
          </button>
        )}
        <button className="close" aria-label="Close the side panel" onClick={onClose}>
          ✕
        </button>
      </header>
      {!task || !listed ? (
        <p className="empty">{task ? "Reading the view…" : `No task has the view ${path}.`}</p>
      ) : (
        <div className="beside">
          <InstrumentView key={path} path={path} revision={listed.revision} task={task} state={state} finished={task.status === "closed"} />
        </div>
      )}
    </>
  );
}

// The views of an agent's focus task, each opened beside its record.
export function FocusViews({ state, name }: { state: HostState; name: string }) {
  const task = focusOf(state, name);
  const [list, setList] = useState<Instrument[]>([]);
  useEffect(() => {
    if (task) api.instruments(task.id).then(setList, () => {});
    else setList([]);
  }, [task?.id, state]);
  if (!task || !list.length) return null;
  return (
    <span>
      views{" "}
      {list.map((i) => (
        <button key={i.path} className="link focus-view" onClick={() => setParam("panel", `view:${i.path}`)}>
          {i.name}
        </button>
      ))}
    </span>
  );
}
