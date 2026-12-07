import { useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { JSONUIProvider, Renderer, useStateStore } from "@json-render/react";
import { resolvePropValue, type Spec } from "@json-render/core";
import { z } from "zod";
import { actions, reference } from "../instruments/catalog.ts";
import { choiceOptions, validateInstrument, type Option, type View } from "../instruments/validate.ts";
import * as api from "./api.ts";
import { clock, type HostState, type Instrument, type Mentions, type TaskFile, type TaskInfo } from "./api.ts";
import { focusOf, Live } from "./facts.ts";
import { agentStyle, Mark, viewTitle } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import { fileName, HtmlFrame, Preview, short } from "./views/evidence.tsx";
import { bindSources, within, Contained, reads, useData, useLive, useTheme, ViewContext, Workspace, type SentMessage, type SourceView, type ViewHost } from "./views/host.tsx";
import { typing } from "./keys.tsx";
import { DecisionKey, Loaded, type Recorded, type Sent } from "./views/inputs.tsx";
import { registry } from "./views/registry.tsx";
import { RefChip, refPattern, Words as Linked } from "./words.tsx";
import "./instruments.css";

export { Linked, RefChip, refPattern };
export { fileName, isImage, short, TaskImage } from "./views/evidence.tsx";
export { Workspace, type Draft, type Proposal } from "./views/host.tsx";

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
      <h3>{viewTitle(path)} cannot be shown</h3>
      <p className="fact-line">
        {fileName(path)} @ {short(revision) || "not loaded"}
      </p>
      <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
      <p className="label">Source</p>
      <pre>{text}</pre>
    </section>
  );
}

type Position = {
  key: string;
  revision: string;
  option: string | null;
  item: string | null;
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
const isChoice = (l: Mentions["links"][number]) => l.relation === "chose" && l.author === null && l.from_ref === "human";

function recordsOf(path: string, mentions: Mentions) {
  const prefix = `file:${path}@`;
  const cite = (text: string) => {
    const at = text.indexOf(prefix);
    if (at < 0) return null;
    const ref = text.slice(at).match(refPattern)![0];
    const [revision, selection = ""] = ref.slice(prefix.length).split("#");
    const chosen = new URLSearchParams(selection.startsWith("option=") ? selection : "");
    return { ref, revision, option: chosen.get("option"), item: chosen.get("item") };
  };
  const positions: Position[] = [];
  const asked: Asked[] = [];
  // The host tells of a choice in a message from the human that cites the chosen option; the choice is its link.
  const chosen = new Set(mentions.links.filter(isChoice).map((l) => l.to_ref));
  const telling = new Set(mentions.links.filter((l) => l.relation === "cites" && chosen.has(l.to_ref)).map((l) => l.from_ref));
  for (const m of mentions.messages) {
    const c = cite(m.body)!;
    if (m.author === null && telling.has(`message:${m.id}`)) continue;
    if (m.responder) {
      asked.push({ key: `r${m.id}`, revision: c.revision, responder: m.responder, asker: m.author, request: m.id, answeredBy: m.answered_by, at: m.created_at });
      continue;
    }
    const human = m.kind === "message" && m.author === null;
    positions.push({
      key: `m${m.id}`,
      revision: c.revision,
      option: c.option,
      item: c.item,
      author: human ? null : (m.author ?? "host"),
      what: `${m.kind === "message" ? "message" : m.kind} m${m.id}`,
      relation: null,
      at: m.created_at,
      // The human's own message is named and opened, not repeated.
      text: human ? "" : m.body,
      evidence: human ? [`message:${m.id}`] : [],
      choice: false,
    });
  }
  for (const l of mentions.links) {
    // A message's citation is the message itself, listed above.
    if (l.relation === "cites" && l.from_kind === "message") continue;
    const choice = isChoice(l);
    const fromCites = l.from_ref.startsWith(prefix);
    const c = cite(fromCites ? l.from_ref : l.to_ref.startsWith(prefix) ? l.to_ref : (l.note ?? ""));
    if (!c) continue;
    positions.push({
      key: `l${l.id}`,
      revision: c.revision,
      option: c.option,
      item: c.item,
      author: l.author,
      what: `link ${l.id}`,
      relation: l.relation,
      at: l.created_at,
      text: l.note ?? "",
      evidence: choice ? [] : [fromCites ? l.to_ref : l.from_ref, ...(l.source_entry_id && l.author ? [`entry:${l.author}/${l.source_entry_id}`] : [])],
      choice,
    });
  }
  return { positions, asked };
}

function PositionRow({ p, state }: { p: Position; state?: HostState }) {
  return (
    <div className="position" data-author={p.author ?? "human"} data-choice={p.choice || undefined}>
      <div className="who">
        {p.choice ? (
          <span className="seal">
            ✓ You chose {p.option}
            {p.item !== null && ` for ${p.item}`}
          </span>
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

// The attributed records that cite this view, per revision, the one shown first. Nothing is tallied or concluded.
function Positions({ revision, positions, asked, state }: { revision: string; positions: Position[]; asked: Asked[]; state?: HostState }) {
  const revisions = [revision, ...new Set([...positions, ...asked].map((r) => r.revision).filter((r) => r !== revision))];
  return (
    <section className="positions" aria-label="Records">
      {revisions.map((rev) => {
        const here = positions.filter((p) => p.revision === rev).sort((a, b) => Number(b.choice) - Number(a.choice));
        const silent = asked.filter((a) => a.revision === rev);
        if (!here.length && !silent.length) return null;
        return (
          <div key={rev} className="revision" data-revision={rev}>
            {rev !== revision && <h3 title={rev}>earlier revision {short(rev)}</h3>}
            {here.map((p) => (
              <PositionRow key={p.key} p={p} state={state} />
            ))}
            {silent.map((a) => (
              <AskedRow key={a.key} a={a} state={state} />
            ))}
          </div>
        );
      })}
    </section>
  );
}

export { viewTitle as viewName };

// Where a view lives: a task's instruments/ folder, or the own directory of the agent that owns it. A path the view names
// is relative to dir.
export type Home = { task: TaskInfo | null; agent: string | null; dir: string };
export const taskHome = (task: TaskInfo): Home => ({ task, agent: null, dir: task.dir });
export const agentHome = (agent: string, path: string): Home => ({ task: null, agent, dir: path.slice(0, path.lastIndexOf("/instruments/")) });

// The note each Choice's binding reads from state, labelled as the agent's TextInput bound to it labels it. A queue
// draws no note of its own, so the agent's TextInput stays in the view.
function notesOf(spec: Spec) {
  const elements = Object.values(spec.elements);
  return Object.fromEntries(
    Object.entries(spec.elements).flatMap(([key, el]) => {
      const select = el.on?.select;
      const path = Array.isArray(select) ? undefined : (select?.params?.note as { $state?: unknown } | undefined)?.$state;
      if (el.type !== "Choice" || el.props.items !== undefined || typeof path !== "string") return [];
      const input = elements.find((other) => other.type === "TextInput" && (other.props.value as { $bindState?: unknown } | undefined)?.$bindState === path);
      return [[key, { path, label: input ? String(input.props.label) : "Note" }]];
    }),
  );
}

// Where the human came from when they opened a view's page, so Escape returns there.
let cameFrom: string | null = null;
function goToView(to: string) {
  cameFrom = location.pathname + location.search;
  go(to);
}
export const openView = (task: number, path: string) => goToView(paths.task(task, path));
export const openPlace = (agent: string, path: string) => goToView(paths.place(agent, path));
function leaveView(home: Home) {
  const back = cameFrom ?? (home.task ? paths.task(home.task.id) : paths.floor);
  cameFrom = null;
  go(back);
}

type Framing = {
  path: string;
  file: TaskFile;
  home: Home;
  recorded: Recorded | null;
  sent?: Sent | null;
  messages?: SentMessage[];
  finished: boolean;
  // The host's line above the view: the task's tabs, if any, and the info control. The Needs You sheet has none.
  line?: { tabs?: ReactNode; info: ReactNode };
  // The Needs You sheet asks each single choice above the view with its note; the host then draws only queues below.
  asked?: boolean;
  onRefused: (message: string) => void;
  onChosen?: (result: api.Result | null) => void;
};

// What the agent wrote, under the host's line if any, with the host's choices below it. Validated and rendered inside the
// error boundary, so no view can blank the page.
function Framed(framing: Framing) {
  const { path, file, home, line } = framing;
  const report = (message: string) => api.reportViewError({ task: home.task?.id, path, revision: file.revision, message });
  const frame = (content: ReactNode) => (
    <>
      {line && (
        <header className="view-line">
          {line.tabs}
          {line.info}
        </header>
      )}
      <div className="authored">{content}</div>
    </>
  );
  const failed = (errors: string[]) => frame(<Fallback path={path} revision={file.revision} text={file.text} errors={errors} report={file.ok ? report : undefined} />);
  if (!file.ok) return failed([file.text]);
  return (
    <Contained key={file.revision} fallback={(error) => failed([`render failed: ${error.message}`])}>
      <Authored {...framing} failed={failed} frame={frame} report={report} />
    </Contained>
  );
}

// A relative file is in the task directory and a view in its instruments/ folder; the host decides how to show it.
const absolute = (ref: string, dir: string) => ref.replace(/^(file:|view:)(?!\/)/, (_, kind) => `${kind}${dir}/${kind === "view:" ? "instruments/" : ""}`);

type Choosing = { spec: View; path: string; revision: string; home: Home; finished: boolean; onRefused: (message: string) => void; onChosen?: (result: api.Result | null) => void };

function Authored({
  path,
  file,
  home,
  recorded,
  sent = null,
  messages = [],
  finished,
  asked,
  onRefused,
  onChosen,
  failed,
  frame,
  report,
}: Framing & { failed: (errors: string[]) => ReactNode; frame: (content: ReactNode) => ReactNode; report: (message: string) => void }) {
  const workspace = useContext(Workspace);
  const result = useMemo(() => validateInstrument(file.text), [file.text]);
  const theme = useTheme();
  const clicked = useRef<string | null>(null);
  if (!result.ok) return failed(result.errors);
  const spec = result.spec;
  const host: ViewHost = {
    dir: home.dir,
    theme,
    attach: workspace.pick,
    draft: (text, refs) => workspace.draft({ task: home.task?.id ?? null, to: spec.to, path, revision: file.revision, text, refs }),
    open: (ref) => workspace.open(absolute(ref, home.dir)),
    report,
    sent: messages,
    live: { state: workspace.state, partials: workspace.partials, read: reads },
  };
  const choosing: Choosing = { spec, path, revision: file.revision, home, finished, onRefused, onChosen };
  const decisions = Object.keys(spec.elements).filter((key) => spec.elements[key].type === "Choice");
  const handlers = {
    choose: async (params: Record<string, unknown>) => {
      const parsed = actions.choose.params.safeParse(params);
      if (!parsed.success || !clicked.current) return onRefused("The view's choice binding is not one the host can record; nothing was recorded.");
      if (parsed.data.option !== undefined && parsed.data.option !== clicked.current) return onRefused(`The view's binding names option ${parsed.data.option}, not the ${clicked.current} you clicked; nothing was recorded.`);
      onRefused("");
      const result = await api.choose({ task: home.task?.id, path, revision: file.revision, note: parsed.data.note, option: clicked.current });
      onChosen?.(result);
    },
    draft: (params: Record<string, unknown>) => {
      const parsed = actions.draft.params.safeParse(params);
      if (parsed.success) host.draft(parsed.data.text);
      else onRefused("The view's draft had no text; nothing was offered.");
    },
    propose: (params: Record<string, unknown>) => {
      const parsed = actions.propose.params.safeParse(params);
      if (parsed.success) workspace.propose({ task: home.task?.id ?? null, path, revision: file.revision, operation: parsed.data.operation, params: parsed.data.params ?? {} });
      else onRefused(`The view proposed ${JSON.stringify(params.operation)}, which the host does not take from a view; nothing was proposed.`);
    },
    open: (params: Record<string, unknown>) => {
      const parsed = reference.safeParse(params.ref);
      if (parsed.success) host.open(parsed.data);
      else onRefused(`The view asked to open ${JSON.stringify(params.ref)}, which is not a reference; nothing was opened.`);
    },
  };
  return (
    <ViewContext.Provider value={host}>
      <Loaded.Provider value={{ revision: file.revision, clicked, notes: notesOf(spec), recorded, finished, sent }}>
        <JSONUIProvider registry={registry} initialState={{ ...spec.state, data: {} }} handlers={handlers}>
          <Sourced spec={spec} view={{ path, task: home.task?.id, dir: home.dir }} report={report} reading={frame(<p className="canvas reading">reading data</p>)}>
            {(failing) => (
              <>
                {frame(
                  <>
                    {failing.map(([name, error]) => (
                      <p key={name} className="view-error" role="alert">
                        data source {name}: {error}
                      </p>
                    ))}
                    <div className="canvas">
                      <Renderer spec={spec} registry={registry} />
                    </div>
                  </>,
                )}
                {decisions.map((key) =>
                  spec.elements[key].props.items !== undefined ? (
                    <Queue key={key} id={key} {...choosing} />
                  ) : asked ? (
                    <OptionPreviews key={key} options={spec.elements[key].props.options as Option[]} dir={home.dir} />
                  ) : (
                    <DecisionKey.Provider key={key} value={key}>
                      <Renderer spec={{ ...spec, root: key }} registry={registry} />
                    </DecisionKey.Provider>
                  ),
                )}
              </>
            )}
          </Sourced>
        </JSONUIProvider>
      </Loaded.Provider>
    </ViewContext.Provider>
  );
}

// The previews of a choice asked elsewhere, as evidence: each option's file with its label, nothing to press.
function OptionPreviews({ options, dir }: { options: (Option & { preview?: string })[]; dir: string }) {
  const shown = options.filter((o) => o.preview);
  if (!shown.length) return null;
  return (
    <div className="tiles">
      {shown.map((o) => (
        <div key={o.id} className="tile">
          <div className="tile-preview">
            <Preview path={within(dir, o.preview!)} />
          </div>
          <p className="tile-press tile-label">
            {o.label} <span className="tile-id">{o.id}</span>
          </p>
        </div>
      ))}
    </div>
  );
}

// Each data source, read with the view state it is bound to and again when that state changes, written into view state
// at /data/<name>. The view is drawn once every source has loaded.
function Sourced({ spec, view, report, reading, children }: { spec: View; view: SourceView; report: (message: string) => void; reading: ReactNode; children: (failing: [string, string][]) => ReactNode }) {
  const store = useStateStore();
  const data = useData(spec.data && bindSources(spec.data, store.state), view);
  const [shown, setShown] = useState<typeof data>();
  useEffect(() => {
    if (!data) return;
    store.update(Object.fromEntries(Object.entries(data.values).map(([name, value]) => [`/data/${name}`, value])));
    setShown(data);
  }, [data]);
  const failing = Object.entries(shown?.errors ?? {});
  // The first failure of each source is told; the host records one per source and revision.
  const told = useRef(new Set<string>());
  useEffect(() => failing.forEach(([name, error]) => told.current.has(name) || (told.current.add(name), report(`data source ${name}: ${error}`))), [JSON.stringify(failing)]);
  return shown ? children(failing) : reading;
}

// Records the human's press of an option in a host control, with the note the agent's binding reads, if any. A
// control whose select is not bound to choose records nothing.
function useRecord({ spec, path, revision, home, onRefused }: Choosing, id: string) {
  const store = useStateStore();
  const el = spec.elements[id];
  const binding = [el.on?.select ?? []].flat()[0];
  const bound = binding?.action === "choose";
  return {
    bound,
    record: async (option: string, item?: string) => {
      const selected = (el.props.selected as { $bindState?: unknown } | undefined)?.$bindState;
      if (typeof selected === "string") store.set(selected, option);
      const params = resolvePropValue(binding?.params ?? {}, { stateModel: store.getSnapshot() }) as { note?: unknown };
      onRefused("");
      return api.choose({ task: home.task?.id, path, revision, option, item, note: typeof params.note === "string" ? params.note : undefined });
    },
  };
}

const itemList = z.array(z.object({ id: z.string().min(1), label: z.string(), detail: z.string().nullish() }));
type Answer = { option: string; link: number; at: string; revision: string };

// A queue's items as the view holds them, and the latest choice the host recorded for each item in its home.
function useQueue({ spec, path }: Choosing, id: string) {
  const store = useStateStore();
  const written = spec.elements[id].props.items as unknown;
  const at = (written as { $state?: unknown }).$state;
  const items = itemList.safeParse(typeof at === "string" ? store.get(at) : written);
  const mentions = useLive(() => api.mentions(`file:${path}@`), `queue ${path}`);
  const answers = new Map<string, Answer>();
  const prefix = `file:${path}@`;
  for (const l of mentions?.links ?? []) {
    if (!isChoice(l) || !l.to_ref.startsWith(prefix)) continue;
    const [revision, selection = ""] = l.to_ref.slice(prefix.length).split("#");
    const chosen = new URLSearchParams(selection);
    const item = chosen.get("item");
    if (item !== null) answers.set(item, { option: chosen.get("option")!, link: l.id, at: l.created_at, revision });
  }
  const options = (spec.elements[id].props.options as Option[]).map((o) => o.id);
  const list = items.success ? items.data : [];
  const open = list.filter((i) => !options.includes(answers.get(i.id)?.option ?? ""));
  return { items, list, open, answers };
}

// The host's control for a queue: the question, then one row per item with its options; the option the host recorded
// for an item is a solid ink block with the message that recorded it.
function Queue(props: Choosing & { id: string }) {
  const { spec, id, finished, revision, onChosen } = props;
  const { question, options } = spec.elements[id].props as { question: string; options: Option[] };
  const { bound, record } = useRecord(props, id);
  const { items, list, open, answers } = useQueue(props, id);
  const live = useContext(Live);
  const [busy, setBusy] = useState<string | null>(null);
  const choose = async (item: string, option: string) => {
    setBusy(item);
    const result = await record(option, item).finally(() => setBusy(null));
    if (result && open.every((i) => i.id === item)) onChosen?.(result);
  };
  return (
    <section className="queue" aria-label={question}>
      <header className="queue-h">
        <h3>{question}</h3>
        <span className="queue-count">
          {open.length} of {list.length} open
        </span>
      </header>
      {!items.success && <p className="fail-fact fact-line">items: {items.error.issues.map((i) => `${i.path.join("/")} ${i.message}`).join("; ")}</p>}
      <ol className="queue-items">
        {list.map((item) => {
          const answer = answers.get(item.id);
          return (
            <li key={item.id} className="queue-item" data-open={!answer || undefined}>
              <span className="queue-what">
                <span className="queue-label">{item.label}</span>
                <span className="queue-id">
                  {item.id}
                  {item.detail && ` · ${item.detail}`}
                </span>
              </span>
              <span className="queue-options">
                {options.map((o) => (
                  <button
                    key={o.id}
                    className="btn small queue-option"
                    data-recorded={answer?.option === o.id || undefined}
                    aria-pressed={answer?.option === o.id}
                    disabled={!bound || finished || !live || busy === item.id}
                    onClick={() => choose(item.id, o.id)}
                  >
                    {o.label}
                  </button>
                ))}
              </span>
              <span className="queue-fact">{answer && `l${answer.link} · ${clock(answer.at)}${answer.revision === revision ? "" : ` · revision ${short(answer.revision)}`}`}</span>
            </li>
          );
        })}
      </ol>
      {(finished || !bound) && <p className="choose-says">{finished ? "Task closed" : "Not connected: records nothing"}</p>}
    </section>
  );
}


// The detail of a view, one step away: who made it, its file and revision, references to it for a message, and the
// records that cite it.
function ViewInfo({ path, revision, home, options, children }: { path: string; revision: string; home: Home; options: Option[]; children?: ReactNode }) {
  const { pick, state } = useContext(Workspace);
  const by = home.agent ?? state?.trajectories.find((t) => t.id === home.task?.created_by)?.name;
  const id = `info-${useId()}`;
  return (
    <>
      <button className="btn small view-info" popoverTarget={id} aria-label={`About ${viewTitle(path)}`} title="About this view">
        i
      </button>
      <div popover="auto" id={id} className="view-info-layer">
        <dl className="view-facts-host">
          <div>
            <dt className="label">made by</dt> <dd>
              {by ?? "an agent"}
              {home.task && ` on task ${home.task.id}`}
            </dd>
          </div>
          <div>
            <dt className="label">file</dt> <dd><Path value={path} /></dd>
          </div>
          <div>
            <dt className="label">revision</dt> <dd title={revision}>{short(revision) || "not loaded"}</dd>
          </div>
          <div>
            <dt className="label">attach</dt>
            <dd>
              <button className="btn small" onClick={() => pick(`file:${path}@${revision}`)}>
                this revision
              </button>
              {options.map((o) => (
                <button key={o.id} className="btn small" onClick={() => pick(`file:${path}@${revision}#option=${o.id}`)}>
                  option {o.id}
                </button>
              ))}
            </dd>
          </div>
        </dl>
        {children}
      </div>
    </>
  );
}

// A view in the Needs You sheet, which asks its single choices above it; a queue is drawn below it.
export function AgentView({ path, home, onChosen }: { path: string; home: Home; onChosen: (result: api.Result | null) => void }) {
  const [file, setFile] = useState<TaskFile>();
  const [refused, setRefused] = useState("");
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path]);
  if (!file) return null;
  return (
    <>
      <Framed path={path} file={file} home={home} recorded={null} finished={false} asked onRefused={setRefused} onChosen={onChosen} />
      {refused && <p className="fail-fact fact-line">{refused}</p>}
    </>
  );
}

// A view as a page: the host's line (the task's tabs when it is the task's page), then the view to the bottom. The file
// is read again only when the host lists a new revision; the records citing it, at every host change. On its task's
// page Escape returns to where the human came from.
export function InstrumentView({ path, revision, home, state, finished, tabs }: { path: string; revision: string; home: Home; state?: HostState; finished: boolean; tabs?: ReactNode }) {
  const { draft, propose, writeTo } = useContext(Workspace);
  const [file, setFile] = useState<TaskFile>();
  const [mentions, setMentions] = useState<Mentions>({ messages: [], links: [] });
  const [refused, setRefused] = useState("");
  const [chose, setChose] = useState(false);
  const paged = tabs !== undefined;
  // The host line ends with the mark of the agent that owns the view, or that created its task.
  const maker = home.agent ?? state?.trajectories.find((t) => t.id === home.task?.created_by)?.name;
  const owner = maker && (
    <span className="place-owner" data-agent={maker} tabIndex={0} aria-label={maker}>
      <Mark state={state} name={maker} size="sm" />
    </span>
  );
  useEffect(() => {
    api.taskFile(path).then(setFile);
  }, [path, revision]);
  useEffect(() => {
    if (!isHtml(path)) api.mentions(`file:${path}@`).then(setMentions);
  }, [path, state]);
  useEffect(() => {
    if (!paged) return;
    document.documentElement.toggleAttribute("data-view-page", true);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !typing(event.target) && !document.querySelector("dialog[open], [popover]:popover-open")) leaveView(home);
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      document.documentElement.removeAttribute("data-view-page");
    };
  }, [paged, home.task?.id, home.agent]);
  if (!file) return <div className="view-page instrument empty">{tabs && <header className="view-line">{tabs}</header>}</div>;

  if (isHtml(path))
    return (
      <div className="view-page instrument whole">
        <header className="view-line">
          {tabs}
          <ViewInfo path={path} revision={file.revision} home={home} options={[]} />
          {owner}
        </header>
        <div className="authored">
          {file.ok ? (
            <HtmlFrame
              key={file.revision}
              html={file.text}
              title={viewTitle(path)}
              view={{ path, task: home.task?.id, dir: home.dir }}
              onDraft={(text, refs, to) => draft({ task: home.task?.id ?? null, to, path, revision: file.revision, text, refs })}
              onPropose={(operation, params) => {
                const parsed = actions.propose.params.safeParse({ operation, params });
                if (parsed.success) propose({ task: home.task?.id ?? null, path, revision: file.revision, operation: parsed.data.operation, params: parsed.data.params ?? {} });
              }}
              onError={(message) => api.reportViewError({ task: home.task?.id, path, revision: file.revision, message })}
            />
          ) : (
            <Fallback path={path} revision={file.revision} text={file.text} errors={[file.text]} />
          )}
        </div>
      </div>
    );

  const { positions, asked } = recordsOf(path, mentions);
  const choices = positions.filter((p) => p.choice && p.item === null);
  const recorded = choices.filter((p) => p.revision === file.revision).at(-1);
  const sent = positions.filter((p) => p.author === null && !p.choice && p.revision === file.revision).at(-1);
  const earlier = !recorded ? choices.at(-1) : undefined;
  const validated = file.ok ? validateInstrument(file.text) : null;
  const options = validated?.ok ? choiceOptions(validated.spec) : [];
  const seal = recorded && {
    option: recorded.option!,
    seal: `✓ You chose ${recorded.option} · revision ${short(recorded.revision)} · ${clock(recorded.at)} · ${recorded.key}`,
    title: `Host record: ${recorded.what}`,
  };
  const messages = mentions.messages
    .filter((m) => m.kind === "message" && m.author === null && m.body.includes(`file:${path}@${file.revision}`))
    .map((m) => ({ id: m.id, body: m.body, refs: m.body.match(refPattern) ?? [], at: m.created_at }));
  const info = (
    <ViewInfo path={path} revision={file.revision} home={home} options={options}>
      <Positions revision={file.revision} positions={positions} asked={asked} state={state} />
    </ViewInfo>
  );
  return (
    <div className="view-page instrument">
      <Framed path={path} file={file} home={home} recorded={seal ?? null} sent={sent ?? null} messages={messages} finished={finished} line={{ tabs, info: <>{info}{owner}</> }} onRefused={setRefused} onChosen={(result) => setChose(result !== null)} />
      {chose && !refused && (
        <p className="fact-line page-refused chose-line">
          Recorded. Nobody was woken.{" "}
          {home.task && (
            <button className="btn small" onClick={() => writeTo(home.task!.id)}>
              Write to those on the task
            </button>
          )}
        </p>
      )}
      {(refused || earlier) && (
        <p className="fact-line page-refused">
          {refused || `Your choice of ${earlier!.option} (${earlier!.key}) was on revision ${short(earlier!.revision)}.`}
        </p>
      )}
    </div>
  );
}

// A view in an agent's own directory as a page of the workspace: its name, then the view to the bottom.
export function AgentPlace({ state, agent, name }: { state: HostState; agent: string; name: string }) {
  const view = state.views.find((v) => v.agent === agent && paths.place(agent, v.path) === paths.place(agent, name));
  if (!view) return <p className="empty">No view {name} of {agent}</p>;
  const title = <h1 className="place-name">{viewTitle(view.path)}</h1>;
  return <InstrumentView key={view.path} path={view.path} revision={view.revision} home={agentHome(agent, view.path)} state={state} finished={false} tabs={title} />;
}

// A view in the side panel, beside an agent's record: the same view as on its page, read again on each new revision.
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
          {task ? (
            <button className="link" onClick={() => openView(task.id, path)}>
              <b>{viewTitle(path)}</b>
            </button>
          ) : (
            <b>{viewTitle(path)}</b>
          )}
          {task && <span className="label">{task.goal.split("\n")[0]}</span>}
        </span>
        <button className="close" aria-label="Close the side panel" onClick={onClose}>
          ✕
        </button>
      </header>
      {!task || !listed ? (
        <p className="empty">{task ? "Reading…" : `No task has ${path}.`}</p>
      ) : (
        <div className="beside">
          <InstrumentView key={path} path={path} revision={listed.revision} home={taskHome(task)} state={state} finished={task.status === "closed"} />
        </div>
      )}
    </>
  );
}

// The views of an agent's focus task: a name opens the view beside its record.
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
          {viewTitle(i.path)}
        </button>
      ))}
    </span>
  );
}
