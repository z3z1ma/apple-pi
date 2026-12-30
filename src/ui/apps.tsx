import { schedulePreview } from "./app-previews.ts";
import { appTitle, NavigationToggle } from "./navigation.tsx";
import { AppSidebarHost } from "./app-sidebar.tsx";
import { useSourceReview } from "./view-permission.tsx";
import { pauseViews, safeViews, ViewSource } from "./views/safe.tsx";
import { session, namedViewer, humanAuthor, recipientLabel } from "./identity.ts";
import { useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { JSONUIProvider, Renderer, useStateStore } from "@json-render/react";
import { resolvePropValue, type Spec, type UIElement } from "@json-render/core";
import { z } from "zod";
import { actions, hostActionNames, reference, type HostActionName } from "../apps/catalog.ts";
import { choiceOptions, proposal, validateApp, viewsOpened, type Option, type View } from "../apps/validate.ts";
import * as api from "./api.ts";
import { clock, type HostState, type App, type Mentions, type TaskFile, type TaskInfo } from "./api.ts";
import { focusOf, Live } from "./facts.ts";
import { agentStyle, Mark, PinGlyph, viewTitle } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import { fileName, HtmlFrame, short } from "./views/evidence.tsx";
import {
  AppSettingsHost,
  type OpenAppSettings,
  Contained,
  reads,
  useData,
  useLive,
  useTheme,
  ViewContext,
  Workspace,
  type SentMessage,
  type SourceView,
  type ViewHost,
  absolute,
  type Act,
  type Emitting,
} from "./views/host.tsx";
import { typing } from "./keys.tsx";
import { ReplyDraft, DecisionKey, Loaded, type Recorded, type Sent } from "./views/decision-context.ts";
import { ViewRegistry, type Said } from "./render-context.ts";
import { Path } from "./path.tsx";
export { Path } from "./path.tsx";
import { RefChip, refPattern, Words as Linked } from "./words.tsx";
import { useFileMenu } from "./file-menu.tsx";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import { ImprovementText } from "./view-changes.tsx";
import { ViewComparison } from "./view-comparison.tsx";
import { formatLabel, ownerLabel, PlaceLibrary } from "./place-library.tsx";
import { When, fullTime } from "./time.tsx";
import { Copy } from "./controls.tsx";
import "./apps.css";

export { Linked, RefChip };
export { isImage } from "./views/evidence.tsx";
export { Workspace, type Act, type Draft, type Proposal } from "./views/host.tsx";

const isHtml = (path: string) => /\.html$/i.test(path);

// Optional values are absent from a host request when the view supplies none.
function optional<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function Fallback({
  path,
  revision,
  text,
  errors,
  report,
}: {
  path: string;
  revision: string;
  text: string;
  errors: string[];
  report?: ((message: string) => void) | undefined;
}) {
  useEffect(() => report?.(errors.join("; ")), [errors.join("\n")]);
  return (
    <section className="fallback" role="alert">
      <h3>{viewTitle(path)} cannot be shown</h3>
      <p className="fact-line">
        {fileName(path)} @ {short(revision) || "not loaded"}
      </p>
      <ul>
        {errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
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
  person?: string;
  what: string;
  relation: string | null;
  at: string;
  text: string;
  evidence: string[];
  choice: boolean;
};
type Asked = {
  key: string;
  revision: string;
  responder: string;
  asker: string | null;
  request: number;
  answeredBy: number | null;
  dismissed: boolean;
  at: string;
};

// Every message and link citing a revision of the file, sorted into attributed positions and the requests that asked someone.
const isChoice = (l: Mentions["links"][number]) =>
  l.relation === "chose" && l.author === null && l.from_ref === "human";

function choiceActor(link: { person_id: string | null; person_name: string | null }) {
  return link.person_id === "solo" && !namedViewer() ? "You" : humanAuthor(link);
}

function messageRefs(m: Mentions["messages"][number]): string[] {
  return m.refs ? JSON.parse(m.refs) : [];
}
function tellingOfChoice(m: Mentions["messages"][number], telling: Set<string>) {
  return m.author === null && telling.has(`message:${m.id}`);
}
function humanMessage(m: Mentions["messages"][number]) {
  return m.kind === "message" && m.author === null;
}
function linkEvidence(l: Mentions["links"][number], fromCites: boolean) {
  return [
    fromCites ? l.to_ref : l.from_ref,
    ...(l.source_entry_id && l.author ? [`entry:${l.author}/${l.source_entry_id}`] : []),
  ];
}

function messageEvidence(m: Mentions["messages"][number], human: boolean) {
  if (m.decision_id) return [`message:${m.id}`, `decision:${m.decision_id}`];
  return human ? [`message:${m.id}`] : [];
}
function recordsOf(path: string, mentions: Mentions) {
  const prefix = `file:${path}@`;
  const cite = (text: string, exact?: string[]) => {
    const found = exact?.find((ref) => ref.startsWith(prefix));
    const at = text.indexOf(prefix);
    if (at < 0 && !found) return null;
    const ref = found ?? text.slice(at).match(refPattern)?.[0];
    if (!ref) return null;
    const [revision = "", selection = ""] = ref.slice(prefix.length).split("#");
    const chosen = new URLSearchParams(selection.startsWith("option=") ? selection : "");
    return { ref, revision, option: chosen.get("option"), item: chosen.get("item") };
  };
  const positions: Position[] = [];
  const asked: Asked[] = [];
  // The host tells of a choice in a message from the human that cites the chosen option; the choice is its link.
  const chosen = new Set(mentions.links.filter(isChoice).map((l) => l.to_ref));
  const telling = new Set(
    mentions.links.filter((l) => l.relation === "cites" && chosen.has(l.to_ref)).map((l) => l.from_ref),
  );
  function addMessage(m: Mentions["messages"][number]) {
    const c = cite(m.body, messageRefs(m));
    if (!c) return;
    if (tellingOfChoice(m, telling)) return;
    if (m.responder && !m.decision_id) {
      asked.push({
        key: `r${m.id}`,
        revision: c.revision,
        responder: m.responder,
        asker: m.author ?? humanAuthor(m),
        request: m.id,
        answeredBy: m.answered_by,
        dismissed: !!m.dismissed_at,
        at: m.created_at,
      });
      return;
    }
    const human = humanMessage(m);
    positions.push({
      key: `m${m.id}`,
      revision: c.revision,
      option: c.option,
      item: c.item,
      author: human ? null : (m.author ?? "host"),
      person: humanAuthor(m),
      what: `${m.kind === "message" ? "message" : m.kind} m${m.id}`,
      relation: null,
      at: m.created_at,
      // The human's own message is named and opened, not repeated.
      text: human ? "" : m.body,
      evidence: messageEvidence(m, human),
      choice: false,
    });
  }
  function addLink(l: Mentions["links"][number]) {
    // A message's citation is the message itself, listed above.
    if (l.relation === "cites" && l.from_kind === "message") return;
    const choice = isChoice(l);
    const fromCites = l.from_ref.startsWith(prefix);
    const c = cite(fromCites ? l.from_ref : l.to_ref.startsWith(prefix) ? l.to_ref : (l.note ?? ""));
    if (!c) return;
    positions.push({
      key: `l${l.id}`,
      revision: c.revision,
      option: c.option,
      item: c.item,
      author: l.author,
      person: choice ? choiceActor(l) : humanAuthor(l),
      what: `link ${l.id}`,
      relation: l.relation,
      at: l.created_at,
      text: l.note ?? "",
      evidence: choice ? [] : linkEvidence(l, fromCites),
      choice,
    });
  }
  mentions.messages.forEach(addMessage);
  mentions.links.forEach(addLink);
  return { positions, asked };
}

function PositionWho({ p, state }: { p: Position; state?: HostState | undefined }) {
  const attributed = p.author && p.author !== "host";
  if (p.choice)
    return (
      <span className="seal">
        ✓ {p.person} chose {p.option}
        {p.item !== null && ` for ${p.item}`}
      </span>
    );
  return (
    <span className="attribution" style={attributed ? agentStyle(state, p.author!) : undefined}>
      {attributed && <Mark state={state} name={p.author!} size="xs" />}
      <b>{p.author ?? p.person}</b>
      {(p.relation || p.option) && <span>{[p.relation, p.option && `on ${p.option}`].filter(Boolean).join(" ")}</span>}
    </span>
  );
}

function PositionRow({ p, state }: { p: Position; state?: HostState | undefined }) {
  return (
    <div className="position" data-author={p.author ?? "human"} data-choice={p.choice || undefined}>
      <div className="who">
        <PositionWho p={p} state={state} />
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

function AskedRow({ a, state }: { a: Asked; state?: HostState | undefined }) {
  const agent = a.responder !== "human" && !a.responder.startsWith("person:");
  return (
    <div className="position was-asked" data-author={a.responder} data-answered={a.answeredBy !== null || undefined}>
      <div className="who">
        <span
          className={a.answeredBy === null ? "attribution silent" : "attribution"}
          style={agent ? agentStyle(state, a.responder) : undefined}
        >
          {agent && <Mark state={state} name={a.responder} size="xs" />}
          <b>{recipientLabel(a.responder)}</b>
          <span>
            {a.dismissed ? "dismissed" : a.answeredBy === null ? "no response" : `answered in m${a.answeredBy}`}
          </span>
        </span>
      </div>
      <div className="what">
        <p className="meta">
          asked by {a.asker ?? "you"} in request <RefChip value={`message:${a.request}`} /> · {clock(a.at)} · revision{" "}
          {short(a.revision)}
        </p>
      </div>
    </div>
  );
}

// The attributed records that cite this view, per revision, the one shown first. Nothing is tallied or concluded.
function Positions({
  revision,
  positions,
  asked,
  state,
}: {
  revision: string;
  positions: Position[];
  asked: Asked[];
  state?: HostState | undefined;
}) {
  const revisions = [
    revision,
    ...new Set([...positions, ...asked].map((r) => r.revision).filter((r) => r !== revision)),
  ];
  return (
    <section className="positions" aria-label="Records">
      {revisions.map((rev) => {
        const here = positions.filter((p) => p.revision === rev).sort((a, b) => Number(b.choice) - Number(a.choice));
        const silent = asked.filter((a) => a.revision === rev);
        if (!here.length && !silent.length) return null;
        return (
          <div key={rev} className="revision" data-revision={rev}>
            <h3 title={rev}>
              {rev === revision ? "This revision" : "Other revision"} · {short(rev)}
            </h3>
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

// Where a view lives: a task's apps/ folder, or the own directory of the agent that owns it. A path the view names
// is relative to dir.
export type Home = { task: TaskInfo | null; agent: string | null; dir: string };
export const taskHome = (task: TaskInfo): Home => ({ task, agent: null, dir: task.dir });
const agentHome = (agent: string, path: string): Home => ({
  task: null,
  agent,
  dir: path.slice(0, path.lastIndexOf("/apps/")),
});

// The note each Choice's binding reads from state, labelled as the agent's TextInput bound to it labels it. A queue
// draws no note of its own, so the agent's TextInput stays in the view.
function notesOf(spec: Spec) {
  const elements = Object.values(spec.elements);
  return Object.fromEntries(
    Object.entries(spec.elements).flatMap(([key, el]) => {
      const select = el.on?.select;
      const path = Array.isArray(select)
        ? undefined
        : (select?.params?.note as { $state?: unknown } | undefined)?.$state;
      if (el.type !== "Choice" || el.props.items !== undefined || typeof path !== "string") return [];
      const input = elements.find(
        (other) =>
          other.type === "TextInput" &&
          (other.props.value as { $bindState?: unknown } | undefined)?.$bindState === path,
      );
      return [[key, { path, label: input ? String(input.props.label) : "Note" }]];
    }),
  );
}

// Where the human came from when they opened a view's page, so Escape returns there.
let cameFrom: string | null = null;
export function goToView(to: string) {
  cameFrom = location.pathname + location.search;
  go(to);
}
export const openView = (task: number, path: string) => goToView(paths.task(task, path));
export const pinPlace = (v: HostState["views"][number]) =>
  api.operation("record", { from: "human", relation: v.pinned ? "unpinned" : "pinned", to: `file:${v.path}` });

export const openPlace = (agent: string, path: string) => goToView(paths.place(agent, path));
function leaveView(home: Home) {
  const back = cameFrom ?? (home.task ? paths.task(home.task.id) : paths.home);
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
  // The host's line above the view: the task's tabs, if any, and the info control.
  line?: { tabs?: ReactNode; info: ReactNode };
  onRefused: (message: string) => void;
  onChosen?: ((result: api.Result | null) => void) | undefined;
  // The human lets this revision act directly: its acts are done at once.
  direct?: boolean;
  // A component an HTML page mounts: the page's callback for each event of the root, with the value the event carried,
  // and the view state the page sets each time it renders it.
  events?: Record<string, (value: unknown) => void>;
  state?: Record<string, unknown>;
};

// What the agent wrote, under the host's line if any, with the host's choices below it. Validated and rendered inside the
// error boundary, so no view can blank the page.
export function Framed(framing: Framing) {
  const { path, file, home, line } = framing;
  const report = (message: string) =>
    api.reportViewError({ ...optional("task", home.task?.id), path, revision: file.revision, message });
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
  const failed = (errors: string[]) =>
    frame(
      <Fallback
        path={path}
        revision={file.revision}
        text={file.text}
        errors={errors}
        report={file.ok ? report : undefined}
      />,
    );
  if (safeViews) return frame(<ViewSource title={path || "Inline view"} text={file.text} revision={file.revision} />);
  if (!file.ok) return failed([file.text]);
  return (
    <Contained key={file.revision} fallback={(error) => failed([`render failed: ${error.message}`])}>
      <Authored {...framing} failed={failed} frame={frame} report={report} />
    </Contained>
  );
}

type Choosing = {
  spec: View;
  path: string;
  revision: string;
  home: Home;
  finished: boolean;
  onRefused: (message: string) => void;
  onChosen?: ((result: api.Result | null) => void) | undefined;
};

function Authored({
  path,
  file,
  home,
  recorded,
  sent = null,
  messages = [],
  finished,
  onRefused,
  onChosen,
  direct,
  events,
  state,
  failed,
  frame,
  report,
}: Framing & {
  failed: (errors: string[]) => ReactNode;
  frame: (content: ReactNode) => ReactNode;
  report: (message: string) => void;
}) {
  const reply = useContext(ReplyDraft);
  const registry = useContext(ViewRegistry);
  const workspace = useContext(Workspace);
  const named = Object.keys(events ?? {}).join(" ");
  const result = useMemo(() => withEvents(validateApp(file.text), named), [file.text, named]);
  const theme = useTheme();
  const clicked = useRef<string | null>(null);
  const emitting: Emitting = useRef(null);
  const callbacks = useRef(events);
  callbacks.current = events;
  // json-render keeps the handlers it was first given; these call the latest render's.
  const latest = useRef<Partial<Record<HostActionName | "page", (params: Record<string, unknown>) => unknown>>>({});
  const handlers = useRef(
    Object.fromEntries(
      [...hostActionNames, "page" as const].map((name) => [
        name,
        (params: Record<string, unknown>) => latest.current[name]?.(params),
      ]),
    ),
  ).current;
  // A written-out view reference that names no view is the author's to fix, told when the view is drawn.
  useEffect(() => {
    if (!result.ok || !path) return;
    for (const { at, ref } of viewsOpened(result.spec))
      api.viewNamed(ref, path).catch((error: Error) => {
        // Navigation may interrupt fetch. Only a host refusal is evidence of a broken reference.
        if (!(error instanceof TypeError)) report(`${at}: ${error.message}`);
      });
  }, [result, path]);
  if (!result.ok) return failed(result.errors);
  const spec = result.spec;
  const acts = workspace.acts.filter((a) => a.path === path);
  // json-render copies an element whose props it resolves; its bindings stay the same object.
  const keyOf = (element: UIElement) =>
    Object.keys(spec.elements).find(
      (key) => spec.elements[key]!.on !== undefined && spec.elements[key]!.on === element.on,
    );
  const host: ViewHost = {
    dir: home.dir,
    theme,
    attach: workspace.pick,
    // A view written in a message drafts to its author unless it names others.
    draft:
      reply ??
      ((text, refs, to) =>
        workspace.draft({
          task: home.task?.id ?? null,
          ...optional("to", to ?? spec.to ?? (!file.revision && home.agent ? [home.agent] : undefined)),
          path,
          revision: file.revision,
          text,
          ...optional("refs", refs),
          ...optional("source", file.revision ? undefined : file.text),
        })),
    open: (ref) => workspace.open(absolute(ref, home.dir), path),
    report,
    sent: messages,
    live: { ...optional("state", workspace.state), partials: workspace.partials, read: reads },
    actsOf: (element) => acts.filter((a) => a.element !== undefined && a.element === keyOf(element)),
    withdraw: workspace.withdraw,
    emitting,
  };
  const choosing: Choosing = { spec, path, revision: file.revision, home, finished, onRefused, onChosen };
  const decisions = Object.keys(spec.elements).filter((key) => spec.elements[key]!.type === "Choice");
  latest.current = {
    choose: async (params: Record<string, unknown>) => {
      const parsed = actions.choose.params.safeParse(params);
      if (!parsed.success || !clicked.current)
        return onRefused("The view's choice binding is not one the host can record; nothing was recorded.");
      if (parsed.data.option !== undefined && parsed.data.option !== clicked.current)
        return onRefused(
          `The view's binding names option ${parsed.data.option}, not the ${clicked.current} you clicked; nothing was recorded.`,
        );
      onRefused("");
      if (reply) return reply([clicked.current, parsed.data.note].filter(Boolean).join(" · "));
      const result = await api.choose({
        ...optional("task", home.task?.id),
        path,
        revision: file.revision,
        ...optional("note", parsed.data.note),
        option: clicked.current,
      });
      onChosen?.(result);
    },
    draft: (params: Record<string, unknown>) => {
      const parsed = actions.draft.params.safeParse(params);
      if (parsed.success) host.draft(parsed.data.text, parsed.data.refs, parsed.data.to);
      else onRefused("Check the draft text, agent names and references. Nothing was offered.");
    },
    propose: (params: Record<string, unknown>) => {
      const by = emitting.current;
      emitting.current = null;
      if (reply) return onRefused("This view can draft an answer, not propose an operation.");
      const parsed = actions.propose.params.safeParse(params);
      if (!parsed.success)
        return onRefused(
          `The view proposed ${JSON.stringify(params.operation)}, which the host does not take from a view; nothing was proposed.`,
        );
      const act = proposal(parsed.data.operation, parsed.data.params ?? {});
      if ("error" in act) return onRefused(`The view proposed ${act.error}; nothing was proposed.`);
      workspace.propose({
        task: home.task?.id ?? null,
        path,
        revision: file.revision,
        operation: parsed.data.operation,
        params: act.params,
        ...optional("element", by ? keyOf(by.element) : undefined),
        event: by?.event,
        ...optional("direct", direct),
      });
    },
    page: ({ event }: Record<string, unknown>) => {
      const by = emitting.current;
      emitting.current = null;
      callbacks.current?.[String(event)]?.(by?.event);
    },
    open: (params: Record<string, unknown>) => {
      const parsed = reference.safeParse(params.ref);
      if (parsed.success) host.open(parsed.data);
      else
        onRefused(
          `The view asked to open ${JSON.stringify(params.ref)}, which is not a reference; nothing was opened.`,
        );
    },
  } satisfies Record<HostActionName | "page", (params: Record<string, unknown>) => unknown>;
  return (
    <ViewContext.Provider value={host}>
      <Loaded.Provider value={{ revision: file.revision, clicked, notes: notesOf(spec), recorded, finished, sent }}>
        <JSONUIProvider
          registry={registry}
          initialState={{ ...spec.state, data: {}, acts: shownActs(acts) }}
          handlers={handlers}
        >
          <Pushed values={{ ...state, acts: shownActs(acts) }} />
          <Sourced
            spec={spec}
            view={{ path, ...optional("task", home.task?.id), dir: home.dir, revision: file.revision }}
            report={report}
            waiting={(words) => frame(<p className="canvas reading">{words}</p>)}
          >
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
                  spec.elements[key]!.props.items !== undefined ? (
                    <Queue key={key} id={key} {...choosing} />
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

// The acts of a view on this page as its state at /acts holds them, in the order they were proposed.
const shownActs = (acts: Act[]) =>
  acts.map(({ operation, params, status, record, refusal, event }) => ({
    operation,
    params,
    status,
    record,
    refusal,
    event,
  }));

// Values the host keeps in view state, set again whenever they change: the view's acts, and what an HTML page passes.
function Pushed({ values }: { values: Record<string, unknown> }) {
  const store = useStateStore();
  const text = JSON.stringify(values);
  useEffect(
    () => store.update(Object.fromEntries(Object.entries(values).map(([key, value]) => [`/${key}`, value]))),
    [text],
  );
  return null;
}

// A component an HTML page mounts is a view of one element; the page's events are bound on it, after the checker read it.
function withEvents(result: ReturnType<typeof validateApp>, named: string) {
  if (!result.ok || !named) return result;
  const root = result.spec.elements[result.spec.root];
  if (!root) return result;
  const on = Object.fromEntries(named.split(" ").map((event) => [event, { action: "page", params: { event } }]));
  return {
    ...result,
    spec: { ...result.spec, elements: { ...result.spec.elements, [result.spec.root]: { ...root, on } } },
  };
}

// Each data source, as the host reads it with the view state it is bound to, written into view state at /data/<name>. The
// view is drawn once every source has given a value. While the owner of its commands is stopped, the view says only that,
// which is not a failure.
function Sourced({
  spec,
  view,
  report,
  waiting,
  children,
}: {
  spec: View;
  view: SourceView & { revision: string };
  report: (message: string) => void;
  waiting: (words: string) => ReactNode;
  children: (failing: [string, string][]) => ReactNode;
}) {
  const store = useStateStore();
  const data = useData(spec, view, store.state);
  const [shown, setShown] = useState(data);
  useEffect(() => {
    if (!data) return;
    store.update(Object.fromEntries(Object.entries(data.values).map(([name, value]) => [`/data/${name}`, value])));
    setShown(data);
  }, [data]);
  const failing = Object.entries(shown?.errors ?? {});
  // The first failure of each source is told; the host records one per source and revision.
  const told = useRef(new Set<string>());
  useEffect(
    () =>
      failing.forEach(
        ([name, error]) => told.current.has(name) || (told.current.add(name), report(`data source ${name}: ${error}`)),
      ),
    [JSON.stringify(failing)],
  );
  return !shown
    ? waiting("reading data")
    : shown.stopped.length
      ? waiting(shown.stopped.join(", "))
      : children(failing);
}

// Records the human's press of an option in a host control, with the note the agent's binding reads, if any. A
// control whose select is not bound to choose records nothing.
function useRecord({ spec, path, revision, home, onRefused }: Choosing, id: string) {
  const store = useStateStore();
  const reply = useContext(ReplyDraft);
  const el = spec.elements[id]!;
  const binding = [el.on?.select ?? []].flat()[0];
  const bound = binding?.action === "choose";
  return {
    bound,
    record: async (option: string, item?: string) => {
      const selected = (el.props.selected as { $bindState?: unknown } | undefined)?.$bindState;
      if (typeof selected === "string") store.set(selected, option);
      const params = resolvePropValue(binding?.params ?? {}, { stateModel: store.getSnapshot() }) as { note?: unknown };
      onRefused("");
      if (reply) {
        reply([item, option, typeof params.note === "string" ? params.note : ""].filter(Boolean).join(" · "));
        return null;
      }
      return api.choose({
        ...optional("task", home.task?.id),
        path,
        revision,
        option,
        ...optional("item", item),
        ...optional("note", typeof params.note === "string" ? params.note : undefined),
      });
    },
  };
}

const itemList = z.array(z.object({ id: z.string().min(1), label: z.string(), detail: z.string().nullish() }));
type Answer = { person: string; option: string; link: number; at: string; revision: string };

// A queue's items as the view holds them, and the latest choice the host recorded for each item in its home.
function queueAnswers(path: string, links: Mentions["links"]) {
  const answers = new Map<string, Answer>();
  const prefix = `file:${path}@`;
  for (const l of links) {
    if (!isChoice(l) || !l.to_ref.startsWith(prefix)) continue;
    const [revision = "", selection = ""] = l.to_ref.slice(prefix.length).split("#");
    const chosen = new URLSearchParams(selection);
    const item = chosen.get("item");
    if (item !== null)
      answers.set(item, {
        person: choiceActor(l),
        option: chosen.get("option")!,
        link: l.id,
        at: l.created_at,
        revision,
      });
  }
  return answers;
}

function useQueue({ spec, path }: Choosing, id: string) {
  const store = useStateStore();
  const written = spec.elements[id]!.props.items as unknown;
  const at = (written as { $state?: unknown }).$state;
  const items = itemList.safeParse(typeof at === "string" ? store.get(at) : written);
  const mentions = useLive(() => api.mentions(`file:${path}@`), `queue ${path}`);
  const answers = queueAnswers(path, mentions?.links ?? []);
  const options = (spec.elements[id]!.props.options as Option[]).map((o) => o.id);
  const list = items.success ? items.data : [];
  const open = list.filter((i) => !options.includes(answers.get(i.id)?.option ?? ""));
  return { items, list, open, answers };
}

// The host's control for a queue: the question, then one row per item with its options; the option the host recorded
// for an item is a solid ink block with the message that recorded it.
function Queue(props: Choosing & { id: string }) {
  const { spec, id, finished, revision, onChosen } = props;
  const { question, options } = spec.elements[id]!.props as { question: string; options: Option[] };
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
      {!items.success && (
        <p className="fail-fact fact-line">
          items: {items.error.issues.map((i) => `${i.path.join("/")} ${i.message}`).join("; ")}
        </p>
      )}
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
              <span className="queue-fact">
                {answer &&
                  `${answer.person} · l${answer.link} · ${clock(answer.at)}${answer.revision === revision ? "" : ` · revision ${short(answer.revision)}`}`}
              </span>
            </li>
          );
        })}
      </ol>
      {(finished || !bound) && (
        <p className="choose-says">{finished ? "Task closed" : "Not connected: records nothing"}</p>
      )}
    </section>
  );
}

// A task creator or a directory owner is not necessarily the author of a particular file.
function ViewOrigin({ home, path, revision }: { home: Home; path: string; revision: string }) {
  const { state } = useContext(Workspace);
  if (home.task) {
    const task = home.task;
    const creator = state?.trajectories.find((t) => t.id === task.created_by);
    return (
      <>
        <div>
          <dt className="label">Task</dt>
          <dd>
            {task.id} · {task.title}
          </dd>
        </div>
        {creator && (
          <div>
            <dt className="label">Task creator</dt>
            <dd>{creator.name}</dd>
          </div>
        )}
      </>
    );
  }
  const listing = state?.views.find((v) => v.path === path && v.revision === revision);
  return (
    <>
      <div>
        <dt className="label">Owner</dt>
        <dd>{home.agent ?? "Shared workspace"}</dd>
      </div>
      {listing && (
        <div>
          <dt className="label">Changed</dt>
          <dd>
            <time dateTime={listing.changed}>{fullTime(listing.changed)}</time>
          </dd>
        </div>
      )}
    </>
  );
}

// File, revision, attachment controls and records citing this app.
function ViewInfo({
  path,
  revision,
  home,
  options,
  children,
}: {
  path: string;
  revision: string;
  home: Home;
  options: Option[];
  children?: ReactNode;
}) {
  const { pick } = useContext(Workspace);
  const id = `info-${useId()}`;
  const attach = () => pick(`file:${path}@${revision}`);
  return (
    <>
      {!home.task && revision && (
        <button
          className="btn small view-attach"
          aria-label="Attach"
          title={`Attach ${viewTitle(path)} · ${short(revision)}`}
          onClick={attach}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m6 9 5-5a1.4 1.4 0 1 1 2 2l-6 6a3 3 0 1 1-4.2-4.2L9 1.6M5 6l-1 1a4.5 4.5 0 0 0 6.4 6.4l4-4" />
          </svg>
          <span>Attach</span>
        </button>
      )}
      <button
        className="btn small view-info"
        popoverTarget={id}
        aria-label={`About ${viewTitle(path)}`}
        title="About this app"
        onContextMenu={(event) => {
          const menu = document.getElementById(id);
          if (!menu) return;
          event.preventDefault();
          event.stopPropagation();
          showMenu(menu, event.currentTarget, { x: event.clientX, y: event.clientY });
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="6.3" />
          <path d="M8 7v4.3M8 4.6V6" />
        </svg>
      </button>
      <div
        popover="auto"
        id={id}
        className="view-info-layer"
        onToggle={(event) => {
          if (event.newState === "closed") clearMenuPoint(event.currentTarget);
        }}
      >
        <dl className="view-facts-host">
          <ViewOrigin home={home} path={path} revision={revision} />
          <div>
            <dt className="label">file</dt>{" "}
            <dd>
              <Path value={path} />
            </dd>
          </div>
          <div>
            <dt className="label">revision</dt>
            <dd>
              <span title={revision}>{short(revision) || "not loaded"}</span>
              {revision && (
                <Copy key={revision} label="Copy reference to this revision" value={`file:${path}@${revision}`} />
              )}
            </dd>
          </div>
          <div>
            <dt className="label">attach</dt>
            <dd>
              <button className="btn small" onClick={attach}>
                this revision
              </button>
              {options.map((o) => (
                <button
                  key={o.id}
                  className="btn small"
                  onClick={() => pick(`file:${path}@${revision}#option=${o.id}`)}
                >
                  option {o.id}
                </button>
              ))}
            </dd>
          </div>
        </dl>
        <button className="btn small" type="button" onClick={pauseViews}>
          Pause apps and views in this tab and reload
        </button>
        {children}
      </div>
    </>
  );
}

// Whether the human lets a view revision act directly: the latest of their allows-acts and revokes-acts links to it.
function allowed(mentions: Mentions, revision: string) {
  const last = mentions.links
    .filter(
      (l) =>
        l.author === null &&
        l.person_id === session()?.person.id &&
        l.from_ref === "human" &&
        l.to_ref === revision &&
        /^(allows|revokes)-acts$/.test(l.relation),
    )
    .sort((a, b) => a.id - b.id)
    .at(-1);
  return last?.relation === "allows-acts";
}

// Where words that hold a view were written: the agent's entry or message, and its author. before counts the view blocks
// of the record's earlier parts when its words are drawn in parts.

const unwatched = () => () => {};

// A view an agent wrote in its words, the nth of its record: frozen, in a quiet frame in place. Without its record, as
// while it streams, nothing in it records. The human's choices in it are read when it is drawn and after each choice.
function inlineRecord(chosen: Awaited<ReturnType<typeof api.viewChoices>> | undefined) {
  const last = chosen?.filter((c) => c.item === undefined).at(-1);
  const recorded = last && {
    option: last.option!,
    seal: `✓ ${choiceActor(last)} chose ${last.option} · ${clock(last.created_at)} · l${last.id}`,
    title: `Host record: link ${last.id}`,
  };
  return recorded;
}

export function InlineView({ text, said, n }: { text: string; said: Said | null; n: number }) {
  const live = useContext(Live);
  const [refused, setRefused] = useState("");
  const [chose, setChose] = useState(0);
  const path = said ? `${said.ref}#view=${n}` : "";
  const reply = useContext(ReplyDraft);
  const asks = said !== null && !reply && /"Choice"/.test(text);
  const chosen = useLive(asks ? () => api.viewChoices(path) : null, path, String(chose), unwatched);
  const recorded = inlineRecord(chosen);
  return (
    <Live.Provider value={live && said !== null}>
      <div className="inline-view">
        <Framed
          path={path}
          file={{ ok: true, text, revision: "" }}
          home={{ task: null, agent: said?.agent ?? null, dir: "" }}
          recorded={recorded ?? null}
          finished={false}
          onRefused={setRefused}
          onChosen={(result) => result && setChose((count) => count + 1)}
        />
        {refused && <p className="fail-fact fact-line">{refused}</p>}
      </div>
    </Live.Provider>
  );
}

// A view as a page: the host's line (the task's tabs when it is the task's page), then the view to the bottom. The file
// is read again only when the host lists a new revision; the records citing it, at every host change. On its task's
// page Escape returns to where the human came from.
function viewOwner(home: Home, state: HostState | undefined) {
  const maker = home.agent ?? state?.trajectories.find((t) => t.id === home.task?.created_by)?.name;
  const owner = maker && (
    <span className="place-owner" data-agent={maker} title={maker} tabIndex={0} aria-label={maker}>
      <Mark state={state} name={maker} size="sm" />
      <bdi>{maker}</bdi>
    </span>
  );
  return { maker, owner };
}

function useAppPermissions(path: string, state: HostState | undefined) {
  const [mentions, setMentions] = useState<Mentions>({ messages: [], links: [] });
  const [reload, setReload] = useState(0);
  const [paused, setPaused] = useState(false);
  const [verified, setVerified] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    api.mentions(`file:${path}@`).then(
      (next) => {
        if (active) {
          setMentions(next);
          setUnavailable(false);
          setVerified(true);
        }
      },
      () => {
        if (active) {
          setVerified(false);
          setUnavailable(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [path, state, reload]);
  const retry = () => setReload((n) => n + 1);
  const pause = () => setPaused(true);
  const refresh = () => {
    setVerified(false);
    setPaused(false);
    retry();
  };
  return { mentions, verified, paused, unavailable, pause, refresh, retry };
}

// Never carry approval, loaded bytes or verified grants across a revision or task change.
export function AppView(props: Parameters<typeof AppRevision>[0]) {
  const {
    app: { path, revision },
    home,
  } = props;
  const settings = useRef<OpenAppSettings>(null);
  const scratch = useMemo(() => ({ text: "" }), [path, home.agent, home.task?.id, home.task?.created_by]);
  return (
    <ImprovementText.Provider value={scratch}>
      <AppSettingsHost.Provider value={settings}>
        <AppRevision
          key={JSON.stringify([path, revision, home.agent, home.task?.id, home.task?.created_by])}
          {...props}
        />
      </AppSettingsHost.Provider>
    </ImprovementText.Provider>
  );
}

function AppRevision({
  app,
  home,
  state,
  finished,
  tabs,
  beside = false,
}: {
  app: App | HostState["views"][number];
  home: Home;
  state?: HostState | undefined;
  finished: boolean;
  tabs?: ReactNode;
  beside?: boolean;
}) {
  const { path, revision } = app;
  const { writeTo } = useContext(Workspace);
  const [file, setFile] = useState<TaskFile>();
  const [refused, setRefused] = useState("");
  const [chose, setChose] = useState(false);
  const paged = tabs !== undefined && !beside;
  // The host line ends with the mark of the agent that owns the view, or that created its task.
  const { maker, owner } = viewOwner(home, state);
  useEffect(() => {
    let current = true;
    api.taskFile(path).then(
      (next) => {
        if (current) setFile(next);
      },
      (error: Error) => {
        if (current) setRefused(error.message);
      },
    );
    return () => {
      current = false;
    };
  }, [path, revision]);
  const permissions = useAppPermissions(path, state);
  const { mentions } = permissions;
  const granted = allowed(mentions, `file:${path}@${revision}`);
  const { review, permission, direct } = useSourceReview({
    app,
    path,
    revision,
    file,
    maker,
    home,
    state,
    tabs,
    granted,
    ...permissions,
  });
  useEffect(() => {
    if (!paged) return;
    document.documentElement.toggleAttribute("data-view-page", true);
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !typing(event.target) &&
        !document.querySelector("dialog[open], [popover]:popover-open")
      )
        leaveView(home);
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      document.documentElement.removeAttribute("data-view-page");
    };
  }, [paged, home.task?.id, home.agent]);
  if (!file)
    return (
      <div className="view-page app-page empty">
        {tabs && <header className="view-line">{tabs}</header>}
        {refused}
      </div>
    );

  const comparison = file.ok && <ViewComparison key={path} path={path} file={file} home={home} state={state} />;
  if (safeViews)
    return (
      <div className="view-page app-page">
        <header className="view-line">
          {tabs}
          {comparison}
          {owner}
        </header>
        <div className="authored">
          <ViewSource title={path} text={file.text} revision={file.revision} />
        </div>
      </div>
    );
  if (review) return review;
  const { positions, asked } = recordsOf(path, mentions);
  const control = (
    <>
      {permission}
      {comparison}
    </>
  );
  const loaded = { path, file, home, state, tabs, control, owner, maker, direct, positions, asked };
  if (isHtml(path)) return htmlApp(loaded);
  return <JsonApp {...loaded} {...{ mentions, finished, refused, chose, setRefused, setChose, writeTo }} />;
}

type LoadedApp = {
  path: string;
  file: TaskFile;
  home: Home;
  state: HostState | undefined;
  tabs: ReactNode;
  control: ReactNode;
  owner: ReactNode;
  maker: string | undefined;
  direct: boolean;
  positions: Position[];
  asked: Asked[];
};
function htmlApp({ path, file, home, state, tabs, control, owner, maker, direct, positions, asked }: LoadedApp) {
  return (
    <div className="view-page app-page whole">
      <header className="view-line">
        {tabs}
        {control}
        <ViewInfo path={path} revision={file.revision} home={home} options={[]}>
          <Positions revision={file.revision} positions={positions} asked={asked} state={state} />
        </ViewInfo>
        {owner}
      </header>
      <div className="authored">
        {file.ok ? (
          <HtmlFrame
            key={file.revision}
            html={file.text}
            title={viewTitle(path)}
            view={{
              path,
              ...optional("task", home.task?.id),
              dir: home.dir,
              revision: file.revision,
              owner: maker ?? null,
              direct,
            }}
          />
        ) : (
          <Fallback path={path} revision={file.revision} text={file.text} errors={[file.text]} />
        )}
      </div>
    </div>
  );
}

function viewRecords(positions: Position[], file: TaskFile) {
  const choices = positions.filter((p) => p.choice && p.item === null);
  const recorded = choices.filter((p) => p.revision === file.revision).at(-1);
  const sent = positions.filter((p) => p.author === null && !p.choice && p.revision === file.revision).at(-1);
  const earlier = !recorded ? choices.at(-1) : undefined;
  const seal = recorded && {
    option: recorded.option!,
    seal: `✓ ${recorded.person} chose ${recorded.option} · revision ${short(recorded.revision)} · ${clock(recorded.at)} · ${recorded.key}`,
    title: `Host record: ${recorded.what}`,
  };
  return { sent, earlier, seal };
}

function JsonApp({
  path,
  file,
  home,
  state,
  tabs,
  control,
  owner,
  direct,
  positions,
  asked,
  mentions,
  finished,
  refused,
  chose,
  setRefused,
  setChose,
  writeTo,
}: LoadedApp & {
  mentions: Mentions;
  finished: boolean;
  refused: string;
  chose: boolean;
  setRefused: (text: string) => void;
  setChose: (chosen: boolean) => void;
  writeTo: (task: number) => void;
}) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!page.current || home.task || !file.ok) return;
    const lifetime = new AbortController();
    schedulePreview(state, path, file.revision, page.current, lifetime.signal);
    return () => lifetime.abort();
  }, [path, file.revision]);
  const { sent, earlier, seal } = viewRecords(positions, file);
  // The attachment menu depends on the authored source, not the host stream.
  const options = useMemo(() => {
    const validated = file.ok ? validateApp(file.text) : null;
    return validated?.ok ? choiceOptions(validated.spec) : [];
  }, [file]);
  const messages = mentions.messages
    .filter(
      (m) =>
        m.kind === "message" &&
        m.author === null &&
        (m.body.includes(`file:${path}@${file.revision}`) ||
          (m.refs && (JSON.parse(m.refs) as string[]).some((ref) => ref.startsWith(`file:${path}@${file.revision}`)))),
    )
    .map((m) => ({
      id: m.id,
      body: m.body,
      refs: [...new Set([...(m.body.match(refPattern) ?? []), ...(m.refs ? (JSON.parse(m.refs) as string[]) : [])])],
      at: m.created_at,
    }));
  const info = (
    <ViewInfo path={path} revision={file.revision} home={home} options={options}>
      <Positions revision={file.revision} positions={positions} asked={asked} state={state} />
    </ViewInfo>
  );
  return (
    <div ref={page} className="view-page app-page">
      <Framed
        path={path}
        file={file}
        home={home}
        recorded={seal ?? null}
        sent={sent ?? null}
        messages={messages}
        finished={finished}
        direct={direct}
        line={{
          tabs,
          info: (
            <>
              {control}
              {info}
              {owner}
            </>
          ),
        }}
        onRefused={setRefused}
        onChosen={(result) => setChose(result !== null)}
      />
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
          {refused ||
            `${earlier!.person === "You" ? "Your" : `${earlier!.person}’s`} choice of ${earlier!.option} (${earlier!.key}) was on revision ${short(earlier!.revision)}.`}
        </p>
      )}
    </div>
  );
}

// Open the directory without leaving a view or reaching for a folded rail.
function PlaceHeading({ view, library }: { view: HostState["views"][number]; library: string }) {
  return (
    <button
      className="place-switch"
      popoverTarget={library}
      title="Switch apps"
      aria-label={`${appTitle(view)} · Switch apps`}
    >
      <span className="place-name">{appTitle(view)}</span>
      <svg aria-hidden="true" viewBox="0 0 16 16">
        <path d="m4 6 4 4 4-4" />
      </svg>
      <span className="place-byline">
        <bdi>{ownerLabel(view)}</bdi> · {formatLabel(view)} · <When at={view.changed} />
      </span>
    </button>
  );
}

// A view in an agent's own directory as a page of the workspace: its name, then the view to the bottom.
export function AgentPlace({
  state,
  agent,
  name,
  onClose,
}: {
  state: HostState;
  agent: string;
  name: string;
  onClose?: () => void;
}) {
  const menu = useFileMenu();
  const library = useId();
  const view = state.views.find((v) => v.agent === agent && paths.place(agent, v.path) === paths.place(agent, name));
  const browser = !onClose && <PlaceLibrary id={library} open={openPlace} pin={pinPlace} />;
  if (!view)
    return (
      <>
        {browser}
        <p className="empty">
          App not found: {name} · {agent}{" "}
          {onClose ? (
            <button className="btn" onClick={onClose}>
              Close
            </button>
          ) : (
            <button className="btn" popoverTarget={library}>
              Browse apps
            </button>
          )}
        </p>
      </>
    );
  const title = (
    <>
      <h1
        className="place-name"
        aria-label={appTitle(view)}
        title={appTitle(view)}
        onContextMenu={(event) => menu.view(event, view, () => openPlace(agent, view.path))}
      >
        {onClose ? appTitle(view) : <PlaceHeading view={view} library={library} />}
      </h1>
      {menu.layer}
      <NavigationToggle app={view} />
      <button
        className="btn small view-pin"
        aria-label="Pin current app"
        aria-pressed={view.pinned}
        title={view.pinned ? "Unpin current app" : "Pin current app"}
        onClick={() => pinPlace(view)}
      >
        <PinGlyph on={view.pinned} />
      </button>
      {onClose && (
        <button className="close" aria-label="Close the side panel" title="Close · Esc" onClick={onClose}>
          ✕
        </button>
      )}
    </>
  );
  // A view of the shared home belongs to no agent.
  const home = state.trajectories.some((t) => t.name === agent)
    ? agentHome(agent, view.path)
    : { ...agentHome(agent, view.path), agent: null };
  return (
    <>
      {browser}
      <AppSidebarHost value={onClose ? null : appTitle(view)}>
        <AppView
          app={view}
          key={view.path}
          home={home}
          state={state}
          finished={false}
          tabs={title}
          beside={Boolean(onClose)}
        />
      </AppSidebarHost>
    </>
  );
}

function besideTitle(path: string, listed?: App) {
  return appTitle(listed ?? { path });
}

// A view in the side panel, beside an agent's record: the same view as on its page, read again on each new revision.
export function ViewBeside({
  path,
  state,
  onClose,
}: {
  path: string;
  state?: HostState | undefined;
  onClose: () => void;
}) {
  const menu = useFileMenu();
  const task = state?.tasks.find((t) => path.startsWith(`${t.dir}/apps/`));
  const [list, setList] = useState<App[]>([]);
  useEffect(() => {
    if (task) api.apps(task.id).then(setList, () => {});
  }, [task?.id, state]);
  const listed = list.find((i) => i.path === path);
  const title = besideTitle(path, listed);
  return (
    <>
      <header className="panel-h">
        <span className="panel-what">
          {task ? (
            <button
              className="link"
              onClick={() => openView(task.id, path)}
              onContextMenu={(event) => listed && menu.view(event, listed, () => openView(task.id, path))}
            >
              <b>{title}</b>
            </button>
          ) : (
            <b>{title}</b>
          )}
          {task && <span className="label">{task.title}</span>}
        </span>
        {menu.layer}
        {task && listed && <NavigationToggle app={listed} task={task.id} />}
        <button className="close" aria-label="Close the side panel" onClick={onClose}>
          ✕
        </button>
      </header>
      {!task || !listed ? (
        <p className="empty">{task ? "Reading…" : `No task has ${path}.`}</p>
      ) : (
        <div className="beside">
          <AppView key={path} app={listed} home={taskHome(task)} state={state} finished={task.status === "closed"} />
        </div>
      )}
    </>
  );
}

// The views of an agent's focus task: a name opens the view beside its record.
export function FocusViews({ state, name }: { state: HostState; name: string }) {
  const menu = useFileMenu();
  const task = focusOf(state, name);
  const [list, setList] = useState<App[]>([]);
  useEffect(() => {
    if (task) api.apps(task.id).then(setList, () => {});
    else setList([]);
  }, [task?.id, state]);
  if (!task || !list.length) return null;
  return (
    <span>
      apps{" "}
      {list.map((i) => (
        <button
          key={i.path}
          className="link focus-view"
          onClick={() => setParam("panel", `view:${i.path}`)}
          onContextMenu={(event) => menu.view(event, i, () => setParam("panel", `view:${i.path}`))}
        >
          {appTitle(i)}
        </button>
      ))}
      {menu.layer}
    </span>
  );
}
