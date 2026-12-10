// The one place a human writes: to agents, on a task, or to a new agent, with the exact references picked anywhere.
// It always shows whom it addresses and when the message will arrive.
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { canonicalOperationName } from "../core/operation-names.ts";
import { isNameWord, isHumanName } from "../core/trajectory-name.ts";
import { withReferences } from "../references.ts";
import * as api from "./api.ts";
import { operation, type HostState, type HumanRequest, type StoredEntry, type TrajectoryInfo } from "./api.ts";
import { useTiers } from "./attention.ts";
import { EMPTY, readDraft, saveDraft, type Act, type Fresh, type Message } from "./drafts.ts";
import { activity, busy, focusOf } from "./facts.ts";
import {
  AttachmentButton,
  clipboardFiles,
  ComposerAttachments,
  useComposerAttachments,
} from "./composer-attachments.tsx";
import { RefChip, short, viewRef, type Act as ViewAct, type Draft, type Proposal } from "./instruments.tsx";
import { KEYS, KeyHint } from "./keys.tsx";
import { agentStyle, authorOf, Mark, viewTitle } from "./marks.tsx";
import { matchingPrompts, slashAt, usePrompts } from "./prompts.ts";
import { go, paths } from "./route.ts";
import { EFFORTS, FEW } from "./trajectory.tsx";
import { refPattern } from "./words.tsx";
import "./composer.css";

export type Addressee = { kind: "trajectory"; name: string } | { kind: "task"; id: number; title: string };
// A draft a view places, with the exact references it cites.
export type Placed = Draft & { refs?: string[] };
export type ComposerHandle = {
  draft: (draft: Placed) => void;
  propose: (act: Proposal) => string | undefined;
  withdraw: (id: string) => void;
  pick: (ref: string) => void;
  insert: (text: string) => void;
  quote: (words: string, ref: string) => void;
  toParticipants: (task: number) => void;
};

// An act the host was asked to do on this page: running, or what it answered.
type Done = { act: Act; status: ViewAct["status"]; ref?: string | undefined; refused?: string | undefined };
// A link that lets a view act directly, or takes that back, is made only by the human's own control on the view's page.
const grants = (act: Proposal) =>
  act.operation === "link" && /^(allows|revokes)-acts$/.test(String(act.params.relation));
type Row = {
  key: string;
  group: string;
  label: string;
  purpose?: string;
  hint?: string;
  mark?: string;
  lead?: string;
  pick: () => void;
};

const SENT = "apple-pi-sent:";
const WRITTEN = "apple-pi-written";

const read = <T,>(key: string, fallback: T): T => JSON.parse(sessionStorage.getItem(key) ?? "null") ?? fallback;
const write = (key: string, value: unknown) => sessionStorage.setItem(key, JSON.stringify(value));

const reference = (draft: Draft) => viewRef(draft.path, draft.revision);
const lines = (draft: Draft) => {
  const count = draft.text.split("\n").length;
  return count > 1 ? ` · ${count} lines` : "";
};
const mention = (name: string) =>
  new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_.-]) ?`, "u");
const isRef = (value: string) => value.match(refPattern)?.[0] === value;

// The `@` word that ends at the caret, if any.
function mentionAt(text: string, caret: number) {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return match?.[2] !== undefined ? { start: caret - match[2].length - 1, query: match[2] } : null;
}

function tokenAt(text: string, caret: number) {
  const mention = mentionAt(text, caret);
  if (mention) return { ...mention, kind: "mention" as const };
  const slash = slashAt(text, caret);
  return slash ? { ...slash, kind: "prompt" as const } : null;
}

// Where the caret is drawn, measured on a copy of the field's text.
function caretPoint(area: HTMLTextAreaElement, at: number) {
  const style = getComputedStyle(area);
  const mirror = document.createElement("div");
  for (const p of ["font", "letterSpacing", "padding", "borderWidth", "boxSizing", "width", "lineHeight"] as const)
    mirror.style[p] = style[p];
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    borderStyle: "solid",
  });
  mirror.textContent = area.value.slice(0, at);
  const mark = mirror.appendChild(document.createElement("span"));
  mark.textContent = "​";
  document.body.append(mirror);
  const box = area.getBoundingClientRect();
  const point = { x: box.left + mark.offsetLeft - area.scrollLeft, y: box.top + mark.offsetTop - area.scrollTop };
  mirror.remove();
  return point;
}

// An entry as one printed line: its words, or what it ran.
function entryText({ entry }: StoredEntry) {
  const content = (entry as any).message?.content ?? (entry as any).content;
  const call = (b: any) =>
    b.name === "bash"
      ? `Ran ${b.arguments?.command ?? ""}`
      : [b.name, ...Object.values(b.arguments ?? {}).filter((v) => typeof v === "string")].join(" ");
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((b: any) => (b.type === "text" ? b.text : b.type === "toolCall" ? call(b) : "")).join(" ")
        : "";
  return text.replace(/\s+/g, " ").trim();
}

// A link to an entry, an output line, a file or a view of this interface, as the exact reference it shows.
function linkedRef(text: string) {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.origin !== location.origin) return null;
  const panel = url.searchParams.get("panel") ?? "";
  if (panel.startsWith("file:")) return panel;
  if (panel.startsWith("view:")) return `file:${panel.slice("view:".length)}`;
  const view = url.searchParams.get("instrument");
  if (view) return `file:${view}`;
  const agent = /^\/(?:agent|t)\/([^/]+)$/.exec(url.pathname)?.[1];
  const entry = url.searchParams.get("entry");
  if (!agent || !entry) return null;
  return `entry:${decodeURIComponent(agent)}/${entry}${lineSuffix(url.searchParams.get("line"))}`;
}

function lineSuffix(value: string | null) {
  const line = /^(?:(stdout|stderr):)?(\d+)$/.exec(value ?? "");
  return line ? `#${line[1] ? `${line[1]}:` : ""}L${line[2]}-L${line[2]}` : "";
}

// The first line of the message that started an agent, which the host records beside its name.
const purposeOf = (t: TrajectoryInfo) => (t as TrajectoryInfo & { purpose?: string | null }).purpose ?? "";

const gets = (name: string) => `${name} gets it when it finishes this step`;

const isReference = (value: string) => /^(entry|file|message|task|link|trajectory|agent|view):\S+$/.test(value);

// A parameter's value as printed: a reference by what it points to, words quoted unless plain, anything else as written.
function Value({ value, plain }: { value: unknown; plain?: boolean }): ReactNode {
  if (typeof value === "string")
    return isReference(value) ? (
      <RefChip value={value} />
    ) : plain ? (
      <span>{value}</span>
    ) : (
      <span className="act-words">“{value}”</span>
    );
  if (Array.isArray(value)) return value.map((v, i) => <Value key={i} value={v} />);
  return <span>{JSON.stringify(value)}</span>;
}

// The few operations whose parameters read better as a phrase; the parameters each phrase names.
const phrases: Record<string, [string[], (p: Record<string, unknown>) => ReactNode]> = {
  task_status: [["task", "status"], (p) => `task ${p.task} → ${p.status}`],
  link: [
    ["from", "relation", "to"],
    (p) => (
      <>
        <Value value={p.from} plain />
        <Value value={p.relation} plain />
        <Value value={p.to} plain />
      </>
    ),
  ],
};

// An act as the host will call it, printed from its operation and its parameters only: every parameter is shown.
// An operation an agent made is printed with its owner, as the host found it.
// A view by its name; one written in a message with its author's mark.
function ViewName({ draft, state }: { draft: Draft; state?: HostState | undefined }) {
  const author = /^(entry|message):/.test(draft.path) ? (authorOf(draft.path) ?? draft.to?.[0]) : undefined;
  return (
    <>
      {author && (
        <>
          <Mark state={state} name={author} size="xs" />{" "}
        </>
      )}
      {viewTitle(draft.path, draft.source)}
    </>
  );
}

function ActLine({ act, state }: { act: Proposal; state?: HostState | undefined }) {
  const [named, phrase] = phrases[canonicalOperationName(act.operation)] ?? [[], () => null];
  const rest = Object.entries(act.params).filter(([key]) => !named.includes(key));
  const owner = state?.extensions.find(
    (e) => e.kind === "operation" && e.state !== "refused" && e.name === act.operation,
  )?.owner;
  return (
    <span className="act-line">
      {owner && <span className="act-owner">{owner}</span>}
      <b className="act-op" title={`${viewTitle(act.path)} · ${short(act.revision)}`}>
        {act.operation}
      </b>
      {phrase(act.params)}
      {rest.map(([key, value]) => (
        <Fragment key={key}>
          <span className="act-key">{key}</span>
          <Value value={value} />
        </Fragment>
      ))}
    </span>
  );
}

// The host's acceptance of a send, as one printed line: the message, then who gets it and when.
function Recorded({ text, state }: { text: string; state?: HostState | undefined }) {
  const started = /^Started (\S+)/.exec(text)?.[1];
  if (started)
    return (
      <p className="recorded" role="status">
        <span className="label">started</span>
        <button type="button" className="link" data-agent={started} onClick={() => go(paths.trajectory(started))}>
          <Mark state={state} name={started} size="xs" />
          {started}
        </button>
      </p>
    );
  const id = /message (\d+)/.exec(text)?.[1];
  const audience = [...text.matchAll(/(\S+) \((wakes|at next turn)\)/g)].map(([, name, when]) =>
    when === "wakes" ? `wakes ${name} now` : gets(name!),
  );
  if (/the human/.test(text)) audience.push("reaches you");
  return (
    <p className="recorded" role="status">
      <span className="label">recorded</span>
      {id && <RefChip value={`message:${id}`} />}
      {audience.length > 0 && <span>{audience.join(" · ")}</span>}
    </p>
  );
}

let newAgent: (() => void) | null = null;
let newAgentPending = false;
let focusFor: string | null = null;
let focusNow: (() => void) | null = null;
let insertPrompt: ((id: string) => void) | null = null;

// The palette and slash picker both put literal text into the current draft.
export function choosePrompt(id: string) {
  insertPrompt?.(id);
}

// Opens an agent's record with the composer focused and addressed to that agent; a draft already there stays.
export function writeTo(name: string) {
  document.querySelectorAll("dialog[open]").forEach((dialog) => (dialog as HTMLDialogElement).close());
  focusFor = `agent:${name}`;
  go(paths.trajectory(name));
  focusNow?.();
}

// Opens the composer addressed to a new agent; from a view without a composer it goes to the floor first.
export function startAgent() {
  if (newAgent) return newAgent();
  newAgentPending = true;
  go(paths.floor);
}

type ComposerProps = {
  state?: HostState | undefined;
  to: Addressee | null;
  context: string;
  answering: HumanRequest | null;
  onAnswered: () => void;
  input: RefObject<HTMLTextAreaElement | null>;
  handle: RefObject<ComposerHandle | null>;
  live: boolean;
  onActs: (acts: ViewAct[]) => void;
};

export function Composer({ state, to, context, answering, onAnswered, input, handle, live, onActs }: ComposerProps) {
  const [message, setMessage] = useState<Message>(() => readDraft(context));
  const [shownFor, setShownFor] = useState(context);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [offered, setOffered] = useState<Placed | null>(null);
  const [editing, setEditing] = useState(false);
  const [recorded, setRecorded] = useState<string | null>(null);
  const [done, setDone] = useState<Done[]>([]);
  const [allDone, setAllDone] = useState(false);
  const [recall, setRecall] = useState<number | null>(null);
  const [caret, setCaret] = useState(0);
  const [closedAt, setClosedAt] = useState(-1);
  const [active, setActive] = useState(0);
  const [listed, setListed] = useState<Record<string, { name: string; dir: boolean }[]>>({});
  const [entries, setEntries] = useState<{ name: string; list: StoredEntry[] } | null>(null);
  const [models, setModels] = useState<Awaited<ReturnType<typeof api.models>>>([]);
  const list = useRef<HTMLDivElement>(null);
  const caretNext = useRef<number | null>(null);
  const tiers = useTiers(state);
  const promptRequest = useRef(0);
  const [loadingPrompt, setLoadingPrompt] = useState(false);
  const [promptError, setPromptError] = useState("");

  if (context !== shownFor) {
    setShownFor(context);
    setMessage(readDraft(context));
    setRecorded(null);
    setDone([]);
    setAllDone(false);
    setRecall(null);
    setPlaced(null);
    setOffered(null);
  }

  useEffect(() => {
    saveDraft(shownFor, message);
  }, [message, shownFor]);

  useLayoutEffect(() => {
    if (caretNext.current === null || !input.current) return;
    input.current.setSelectionRange(caretNext.current, caretNext.current);
    setCaret(caretNext.current);
    caretNext.current = null;
  });

  const attachments = useComposerAttachments(shownFor, message, setMessage);
  const update = (change: Partial<Message>) => setMessage((m) => ({ ...m, ...change }));
  const { base, task, taskInfo, broadcast, agents, reached, addressed } = addressingOf(message, to, state, placed);
  const token = tokenAt(message.text, caret);
  const { open, query, roots, folder, leaf, entriesOf } = mentionContext(
    live,
    token,
    closedAt,
    taskInfo,
    state,
    agents,
  );

  const promptOpen = pickerOpen(open, token, "prompt");
  const mentionOpen = pickerOpen(open, token, "mention");
  const prompts = usePrompts(promptOpen);

  // A response belongs to the exact draft and caret where it was requested.
  useLayoutEffect(() => {
    setLoadingPrompt(false);
    setPromptError("");
    return () => void ++promptRequest.current;
  }, [context, message.text, caret, live]);

  useEffect(() => {
    if (!mentionOpen) return;
    for (const root of roots) {
      const dir = `${root}${folder}`;
      if (!(dir in listed))
        api.pathAt(dir).then(
          (at) => setListed((l) => ({ ...l, [dir]: at.entries ?? [] })),
          () => setListed((l) => ({ ...l, [dir]: [] })),
        );
    }
  }, [mentionOpen, folder, roots.join("\n")]);

  useEffect(() => {
    if (mentionOpen && entriesOf && entries?.name !== entriesOf)
      api.entries(entriesOf).then(
        (list) => setEntries({ name: entriesOf, list }),
        () => {},
      );
    if (!mentionOpen) setListed({});
  }, [mentionOpen, entriesOf]);

  function replaceToken(insert: string) {
    const text = message.text.slice(0, token!.start) + insert + message.text.slice(caret);
    caretNext.current = token!.start + insert.length;
    return text;
  }

  function pickAgent(name: string) {
    if (agents.includes(name)) return update({ text: replaceToken("") });
    setMessage((m) => ({ ...m, text: replaceToken(`@${name} `), to: [...new Set([...m.to, name])] }));
  }

  function pickFresh(name: string) {
    setMessage((m) => ({ ...m, text: replaceToken(""), fresh: { name, model: "", effort: "" } }));
  }

  async function pickFile(path: string) {
    const text = replaceToken("");
    const at = await api.pathAt(path).catch(() => ({ revision: undefined }));
    addRefs([`file:${path}${at.revision ? `@${at.revision}` : ""}`], { text });
  }

  function addRefs(refs: string[], change: Partial<Message> = {}) {
    setMessage((m) => ({ ...m, ...change, refs: [...new Set([...m.refs, ...refs])] }));
  }

  const written = read<string[]>(WRITTEN, []);
  function expandPrompt(id: string, start: number, end: number) {
    if (!live) return;
    const request = ++promptRequest.current;
    setLoadingPrompt(true);
    setPromptError("");
    api.prompt(id).then(
      ({ text }) => {
        if (request !== promptRequest.current) return;
        setLoadingPrompt(false);
        const expanded = message.text.slice(0, start) + text + message.text.slice(end);
        setClosedAt(tokenAt(expanded, start + text.length)?.start ?? -1);
        caretNext.current = start + text.length;
        // Text only: not a send, operation, reference or recipient selection.
        setMessage((m) => ({ ...m, text: m.text.slice(0, start) + text + m.text.slice(end) }));
      },
      (error: unknown) => {
        if (request !== promptRequest.current) return;
        setLoadingPrompt(false);
        setPromptError(error instanceof Error ? error.message : "Could not read prompt");
      },
    );
  }

  const rows = pickerRows(promptOpen, prompts, query, token, expandPrompt, () =>
    mentionRows({
      query,
      written,
      taskInfo,
      tiers,
      open: mentionOpen,
      state,
      agents,
      message,
      base,
      roots,
      listed,
      token,
      leaf,
      entries,
      entriesOf,
      update,
      replaceToken,
      pickFile,
      addRefs,
      pickAgent,
      pickFresh,
    }),
  );
  const at = Math.min(active, rows.length - 1);

  useEffect(() => setActive(0), [query, open]);

  useLayoutEffect(() => {
    const layer = list.current;
    if (!layer) return;
    if (!open || !rows.length) return void (layer.matches(":popover-open") && layer.hidePopover());
    const point = caretPoint(input.current!, token!.start);
    layer.style.left = `${Math.max(8, Math.min(point.x - 12, innerWidth - layer.offsetWidth - 8))}px`;
    layer.style.bottom = `${innerHeight - Math.min(point.y, input.current!.form!.getBoundingClientRect().top) + 4}px`;
    if (!layer.matches(":popover-open")) layer.showPopover();
    layer.querySelector(`[aria-selected="true"]`)?.scrollIntoView({ block: "nearest" });
  });

  // The draft keeps the references it brought, so Discard takes away those and no reference the human picked.
  function acceptDraft(next: Placed) {
    const refs = [...(next.refs ?? []), reference(next)];
    addRefs(refs, { text: next.text });
    setPlaced({ ...next, refs: refs.filter((ref) => !message.refs.includes(ref)) });
    setOffered(null);
    setEditing(false);
  }

  function discard() {
    setMessage((m) => ({ ...m, text: "", refs: m.refs.filter((ref) => !placed!.refs!.includes(ref)) }));
    setPlaced(null);
  }

  // A draft or an act lands only for its own task, or an agent on it, or from an agent's own view, which only its page
  // shows. A draft lands only in an empty field; otherwise it waits as an offer, so text the human read never changes
  // under Send.
  const mine = (from: { task: number | null }) =>
    from.task === null ||
    task === from.task ||
    Boolean(state?.tasks.find((t) => t.id === from.task)?.participants.some((p) => agents.includes(p.name)));
  // The pending acts as of the last propose or withdraw, which a view can call twice before the next render.
  const pending = useRef(message.acts);
  pending.current = message.acts;
  useEffect(() => {
    handle.current = {
      draft: (next) => {
        if (!mine(next)) return;
        if (message.text.trim()) setOffered(next);
        else acceptDraft(next);
      },
      propose: (act) => {
        if (!mine(act)) return;
        const same = pending.current.find(
          (a) =>
            a.path === act.path &&
            a.operation === act.operation &&
            JSON.stringify(a.params) === JSON.stringify(act.params),
        );
        if (same) return same.id;
        const id = crypto.randomUUID();
        if (act.direct && !grants(act)) void commitDirect({ ...act, id });
        else {
          pending.current = [...pending.current, { ...act, id }];
          setMessage((m) => ({ ...m, acts: [...m.acts, { ...act, id }] }));
        }
        return id;
      },
      withdraw: (id) => (
        (pending.current = pending.current.filter((a) => a.id !== id)),
        setMessage((m) => ({ ...m, acts: m.acts.filter((a) => a.id !== id) }))
      ),
      pick: (ref) => addRefs([ref]),
      insert: (text) => {
        setMessage((m) => ({ ...m, text: text + m.text }));
        input.current?.focus();
      },
      quote: (words, ref) => {
        setMessage((m) => ({
          ...m,
          text: `${words.trim().replace(/^/gm, "> ")}\n\n${m.text}`,
          refs: [...new Set([...m.refs, ref])],
        }));
        input.current?.focus();
      },
      toParticipants: (next) => {
        if (task !== next) return;
        update({ broadcast: taskInfo?.participants.length ? true : null });
        input.current?.focus();
      },
    };
    newAgent = () => {
      setMessage((m) => ({ ...m, fresh: m.fresh ?? { name: "", model: "", effort: "" } }));
      input.current?.focus();
    };
    if (newAgentPending) {
      newAgentPending = false;
      newAgent();
    }
    focusNow = () => {
      if (focusFor !== shownFor) return;
      focusFor = null;
      input.current?.focus();
    };
    focusNow();
    insertPrompt = (id) => {
      const area = input.current;
      if (!area || !live) return;
      area.focus();
      const start = area.selectionStart;
      const end = area.selectionEnd;
      expandPrompt(id, start, end);
    };
    return () => void (newAgent = focusNow = insertPrompt = null);
  });

  // Runs each pending act in order as the human; a refused one stays with the host's refusal and the rest still run.
  async function commit(acts: Act[]) {
    const left: Act[] = [];
    const made: Done[] = [];
    for (const act of acts) {
      const result = await api.commitAct(act.operation, act.params, viewRef(act.path, act.revision));
      if (result.error !== undefined) left.push({ ...act, refused: result.error });
      else made.push({ act, status: "recorded", ref: result.ref });
    }
    setDone((d) => [...d, ...made]);
    setMessage((m) => ({ ...m, acts: [...left, ...m.acts.filter((a) => !acts.includes(a))] }));
    return { left, refs: made.flatMap((d) => (d.ref ? [d.ref] : [])) };
  }

  // An act from a view revision the human lets act directly: done at once, its refusal shown where its record would be.
  async function commitDirect(act: Act) {
    setDone((d) => [...d, { act, status: "pending" }]);
    const result = await api.commitAct(act.operation, act.params, viewRef(act.path, act.revision));
    const answer: Done =
      result.error !== undefined
        ? { act, status: "refused", refused: result.error }
        : { act, status: "recorded", ref: result.ref };
    setDone((d) => d.map((x) => (x.act.id === act.id ? answer : x)));
  }

  const viewActs: ViewAct[] = [
    ...done.map(({ act, status, ref, refused }) => ({
      ...act,
      status,
      ...(ref !== undefined && { record: ref }),
      ...(refused !== undefined && { refusal: refused }),
    })),
    ...message.acts.map(({ refused, ...act }) => ({
      ...act,
      status: refused ? ("refused" as const) : ("pending" as const),
      ...(refused !== undefined && { refusal: refused }),
    })),
  ];
  const told = JSON.stringify(viewActs);
  useEffect(() => onActs(viewActs), [told]);

  // Commits the pending acts, then sends the words, if any, with the records the acts made; words wait while an act is refused.
  async function send() {
    const words = message.text.trim();
    const saying = hasWords(message);
    if (!canSend(live, message.acts.length, addressed, saying)) return;
    const form = input.current!.form!;
    if (sendBlocked(form, loadingPrompt, attachments.busy())) return;
    if (message.acts.length) setRecorded(null);
    const committed = message.acts.length ? await busy(form, commit(message.acts)) : { left: [], refs: [] };
    if (committed.left.length || !addressed || !saying) return;
    const refs = [...new Set([...message.refs, ...committed.refs])];
    const body = withReferences(words, refs);
    const sent = { ...message, acts: [] };
    if (message.fresh) return sendFresh(message.fresh, form, body, sent);
    return sendExisting(form, body, sent);
  }

  async function sendFresh(fresh: Fresh, form: HTMLFormElement, body: string, sent: Message) {
    const { model, effort } = fresh;
    const name = fresh.name.trim();
    const result = await busy(
      form,
      operation("spawn", {
        message: body,
        ...attachmentParams(sent),
        ...(name && { name }),
        ...(model && { model }),
        ...(effort && { effort }),
      }),
    );
    if (!result) return;
    if (agents.length || task !== null)
      await operation("send", {
        message: body,
        ...attachmentParams(sent),
        to: agents,
        ...(task !== null && { task, broadcast }),
      });
    attachments.dismiss();
    remember(sent, [`agent:${result.name}`]);
    setMessage((m) => ({ ...EMPTY, acts: m.acts }));
    setRecorded(`Started ${result.name}`);
  }

  async function sendExisting(form: HTMLFormElement, body: string, sent: Message) {
    const answers = answering ? { answers: answering.id } : {};
    const result = await busy(
      form,
      operation("send", {
        message: body,
        ...attachmentParams(sent),
        to: agents,
        ...(task !== null && { task, broadcast }),
        ...answers,
      }),
    );
    if (!result) return;
    attachments.dismiss();
    remember(sent);
    write(WRITTEN, [...new Set([...agents, ...written])]);
    setMessage((m) => ({ ...EMPTY, acts: m.acts }));
    setRecorded(result.text);
    setPlaced(null);
    if (answering) onAnswered();
  }

  // Up recalls the last message to an addressee wherever it was written: here, on its agent's record or its task's page.
  function remember(sent: Message, more: string[] = []) {
    for (const key of new Set([
      shownFor,
      ...more,
      ...reached.map((name) => `agent:${name}`),
      ...(task === null ? [] : [`task:${task}`]),
    ]))
      write(SENT + key, [...read<Message[]>(SENT + key, []), sent]);
    setRecall(null);
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (pendingPromptKey(event)) return;
    if (mentionKey(event)) return;
    if (recallKey(event)) return;
    if (event.key === "Enter" && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send();
    } else if (event.key === "Escape") event.currentTarget.blur();
  }

  function pendingPromptKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (loadingPrompt && ["Enter", "Tab", "Escape"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Escape") {
        ++promptRequest.current;
        setLoadingPrompt(false);
        setClosedAt(token?.start ?? -1);
      }
      return true;
    }
    return false;
  }

  function mentionKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open) return false;
    if (promptOpen && event.key === "Enter" && event.shiftKey) return false;
    if (chooseRow(event)) return true;
    if (promptOpen && prompts === null && ["Enter", "Tab"].includes(event.key)) {
      event.preventDefault();
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setClosedAt(token!.start);
      return true;
    }
    return false;
  }

  function chooseRow(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (rows.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        rows[at]?.pick();
        return true;
      }
    }
    return false;
  }
  function recallKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    const sent = read<Message[]>(SENT + shownFor, []);
    const wasRecalled = matchesRecall(recall, message, sent);
    if (
      event.key === "ArrowUp" &&
      !event.shiftKey &&
      ((message.text === "" && !message.attachments.length) || wasRecalled) &&
      sent.length
    ) {
      const next = recall === null ? sent.length - 1 : Math.max(0, recall - 1);
      event.preventDefault();
      setRecall(next);
      setMessage({ ...EMPTY, ...sent[next], acts: message.acts });
      caretNext.current = sent[next]!.text.length;
      return true;
    } else if (event.key === "Escape" && wasRecalled) {
      setRecall(null);
      setMessage({ ...EMPTY, acts: message.acts });
      return true;
    }
    return false;
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = clipboardFiles(event.clipboardData);
    if (files.length) {
      // Preserve a plain-text portion of a mixed clipboard payload.
      if (!event.clipboardData.getData("text/plain")) event.preventDefault();
      if (live && !event.currentTarget.form?.hasAttribute("aria-busy")) void attachments.add(files);
      return;
    }
    const pasted = event.clipboardData.getData("text").trim();
    const ref = isRef(pasted) ? pasted : linkedRef(pasted);
    if (!ref) return;
    event.preventDefault();
    addRefs([ref]);
  }

  function edit(text: string, at: number) {
    setCaret(at);
    if (closedAt >= 0 && tokenAt(text, at)?.start !== closedAt) setClosedAt(-1);
    setMessage((m) => ({ ...m, text, to: m.to.filter((name) => mention(name).test(text)) }));
  }

  const t = soleRecipient(state, reached);
  // The chips say whom it reaches and where it is filed, so the control names only who gets it.
  function sendLabelOf() {
    return message.fresh
      ? `Start ${[message.fresh.name || "a new agent", ...agents].join(" + ")}`
      : reached.length
        ? `Send to ${reached.join(" + ")}`
        : task !== null
          ? "Record"
          : "Send";
  }
  const sendLabel = sendLabelOf();
  const acts = message.acts.length;
  const saying = hasWords(message) && addressed;
  const label = makeSendLabel(acts, saying, sendLabel);
  const folded = isFolded(placed, editing);
  const why = inactiveReason(live);
  const addressing = isAddressing(acts, saying, reached, task, message.fresh);
  const shownDone = shownRecords(done, allDone);

  function renderCompleted() {
    return (
      <>
        {done.length > 0 && (
          <ol className="acts-done" role="status" data-all={allDone || undefined}>
            {done.length > FEW && (
              <li>
                <button
                  type="button"
                  className="link acts-more"
                  aria-expanded={allDone}
                  onClick={() => setAllDone(!allDone)}
                >
                  {allDone ? "fewer" : `${done.length - FEW} more`}
                </button>
              </li>
            )}
            {shownDone.map(({ act, status, ref, refused }) => (
              <li key={act.id} className="recorded" data-status={status}>
                <span className="label">{status}</span>
                <ActLine act={act} state={state} />
                {ref && <RefChip value={ref} />}
                {refused && <span className="act-refused">{refused}</span>}
              </li>
            ))}
          </ol>
        )}
      </>
    );
  }
  function renderTaskChip() {
    return (
      <>
        {task !== null && (
          <span className="picked task-chip">
            <span className="addr">task {task}</span>
            <select
              name="delivery"
              aria-label="Delivery"
              value={broadcast ? "broadcast" : "quiet"}
              onChange={(e) => update({ broadcast: e.target.value === "broadcast" })}
            >
              <option value="quiet">quiet record</option>
              <option value="broadcast">broadcast to those on it</option>
            </select>
            {message.task === task && base?.kind !== "task" && (
              <button
                type="button"
                className="remove"
                aria-label={`Do not file on task ${task}`}
                onClick={() => update({ task: null })}
              >
                ×
              </button>
            )}
          </span>
        )}
      </>
    );
  }
  function renderFreshChip() {
    return (
      <>
        {message.fresh && (
          <span className="picked starts">
            <button
              type="button"
              className="addr"
              popoverTarget="new-agent"
              aria-label="Name, model and effort of the new agent"
            >
              <span className="plus">+</span>
              {message.fresh.name || "new agent"}
              <span className="model" title={message.fresh.model || state?.model}>
                {(message.fresh.model || state?.model)?.split("/").pop()}
                {message.fresh.effort && ` · ${message.fresh.effort}`}
              </span>
            </button>
            <button
              type="button"
              className="remove"
              aria-label="Do not start a new agent"
              onClick={() => update({ fresh: null })}
            >
              ×
            </button>
            <div
              popover="auto"
              id="new-agent"
              className="new-agent"
              onToggle={(e) => e.newState === "open" && api.models().then(setModels, () => setModels([]))}
            >
              <div className="form">
                <span className="label">The new agent</span>
                <label>
                  Name{" "}
                  <input
                    name="name"
                    value={message.fresh.name}
                    placeholder="the host picks one"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => update({ fresh: { ...message.fresh!, name: e.target.value } })}
                  />
                </label>
                <label>
                  Model
                  <input
                    name="model"
                    list="new-agent-models"
                    value={message.fresh.model}
                    placeholder={`${state?.model} (host default)`}
                    autoComplete="off"
                    onChange={(e) => update({ fresh: { ...message.fresh!, model: e.target.value } })}
                  />
                </label>
                <datalist id="new-agent-models">
                  {models.map((m) => (
                    <option key={m.model} value={m.model} />
                  ))}
                </datalist>
                <label>
                  Effort
                  <select
                    name="effort"
                    value={message.fresh.effort}
                    onChange={(e) => update({ fresh: { ...message.fresh!, effort: e.target.value } })}
                  >
                    <option value="">default</option>
                    {EFFORTS.map((e) => (
                      <option key={e}>{e}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </span>
        )}
      </>
    );
  }
  function renderRecipients() {
    return (
      <>
        <div className="to" hidden={!addressing}>
          <span className="label">To</span>
          {reached.map((name) => (
            <span key={name} className="picked recipient" data-name={name}>
              <span className="addr" tabIndex={0} data-agent={name}>
                <Mark state={state} name={name} size="sm" />
                {name}
              </span>
              {(message.to.includes(name) || placed?.to?.includes(name)) && (
                <button
                  type="button"
                  className="remove"
                  aria-label={`Do not send to ${name}`}
                  onClick={() => (
                    setPlaced((p) => (p && p.to ? { ...p, to: p.to.filter((n) => n !== name) } : p)),
                    update({
                      to: message.to.filter((n) => n !== name),
                      text: message.text.replace(mention(name), "$1"),
                    })
                  )}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {renderTaskChip()}
          {renderFreshChip()}
        </div>
      </>
    );
  }
  function renderAnswer() {
    return (
      <>
        {answering && (
          <div className="answering">
            <span className="seal">answers request {answering.id}</span>
            <span className="q">{answering.body}</span>
            <button type="button" className="link" onClick={onAnswered}>
              not an answer
            </button>
          </div>
        )}
      </>
    );
  }
  function renderPendingActs() {
    return (
      <>
        {acts > 0 && (
          <ol className="acts" aria-label="Pending acts">
            {message.acts.map((act, i) => (
              <li key={i} data-refused={act.refused ? "" : undefined}>
                <ActLine act={act} state={state} />
                {act.refused && <span className="act-refused">{act.refused}</span>}
                <button
                  type="button"
                  className="remove"
                  aria-label={`Remove ${act.operation}`}
                  onClick={() => update({ acts: message.acts.filter((a) => a !== act) })}
                >
                  ×
                </button>
              </li>
            ))}
          </ol>
        )}
      </>
    );
  }
  function renderReferences() {
    return (
      <>
        {message.refs.length > 0 && (
          <div className="refs-row">
            <span className="label">References</span>
            {message.refs.map((ref) => (
              <span key={ref} className="picked">
                <RefChip value={ref} />
                <button
                  type="button"
                  className="remove"
                  aria-label={`Remove ${ref}`}
                  onClick={() => update({ refs: message.refs.filter((r) => r !== ref) })}
                >
                  ×
                </button>
              </span>
            ))}
            <button type="button" className="link" onClick={() => update({ refs: [] })}>
              clear
            </button>
          </div>
        )}
      </>
    );
  }
  function renderDrafts() {
    return (
      <>
        {offered ? (
          <div className="drafting" title={reference(offered)}>
            <span className="from">
              <ViewName draft={offered} state={state} /> offers a draft{lines(offered)}
            </span>
            <span className="q">{offered.text}</span>
            <button type="button" className="btn small" onClick={() => acceptDraft(offered)}>
              Use
            </button>
            <button type="button" className="link" onClick={() => setOffered(null)}>
              Dismiss
            </button>
          </div>
        ) : (
          placed && (
            <div className="drafting" title={reference(placed)}>
              <span className="from">
                draft from <ViewName draft={placed} state={state} />
                {lines(placed)}
              </span>
              {folded && (
                <button type="button" className="link" onClick={() => input.current?.focus()}>
                  Edit
                </button>
              )}
              <button type="button" className="link" onClick={discard}>
                Discard
              </button>
            </div>
          )
        )}
      </>
    );
  }
  function placeholder() {
    return !live
      ? why
      : message.fresh
        ? "First message"
        : base?.kind === "trajectory" && !message.to.length
          ? `Write to ${base.name}`
          : base?.kind === "task"
            ? `Write on task ${base.id}`
            : addressed
              ? "Write"
              : "Write to @…";
  }
  function renderSendButton() {
    return (
      <button
        className={`btn send${reached.length || message.fresh || acts ? " primary" : ""}`}
        disabled={!live || loadingPrompt || attachments.uploading || (!addressed && !acts)}
        title={why || label}
      >
        <span>{label}</span>
      </button>
    );
  }
  function renderWriting() {
    return (
      <>
        <div className="write">
          <AttachmentButton
            disabled={!live || attachments.uploading}
            add={(files) => void attachments.add(files)}
            input={input}
          />
          <textarea
            ref={input}
            name="text"
            className={folded ? "folded" : undefined}
            rows={1}
            disabled={!live}
            value={message.text}
            role="combobox"
            aria-expanded={open && rows.length > 0}
            aria-controls="mention-list"
            aria-activedescendant={open && rows.length ? `mention-${at}` : undefined}
            aria-autocomplete="list"
            placeholder={placeholder()}
            onChange={(e) => edit(e.target.value, e.target.selectionStart)}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKey}
            onPaste={onPaste}
            onBlur={() => setClosedAt(token?.start ?? -1)}
            onFocus={() => (setClosedAt(-1), setEditing(true))}
          />
          {renderSendButton()}
        </div>
      </>
    );
  }
  function renderMentions() {
    return (
      <>
        <div
          ref={list}
          popover="manual"
          id="mention-list"
          className="mentions"
          role="listbox"
          aria-label={promptOpen ? "Prompts" : "Mention"}
          onPointerDown={(e) => e.preventDefault()}
        >
          <ul>
            {rows.map((row, i) => (
              <Fragment key={row.key}>
                {row.group !== rows[i - 1]?.group && (
                  <li className="label group-h" role="presentation">
                    {row.group}
                  </li>
                )}
                <li
                  id={`mention-${i}`}
                  role="option"
                  data-group={row.group}
                  data-agent={row.mark}
                  aria-selected={i === at}
                  onPointerEnter={() => setActive(i)}
                  onClick={row.pick}
                >
                  <span className="lead">{row.mark ? <Mark state={state} name={row.mark} size="xs" /> : row.lead}</span>
                  <span className="what">
                    {row.label}
                    {row.purpose && <span className="purpose">{row.purpose}</span>}
                  </span>
                  {row.hint && <span className="hint">{row.hint}</span>}
                </li>
              </Fragment>
            ))}
          </ul>
          <p className="mention-keys">
            <KeyHint of={KEYS.composer.choose} />
            <KeyHint of={KEYS.composer.pick} />
            <KeyHint of={KEYS.composer.close} />
          </p>
        </div>
      </>
    );
  }
  return (
    <>
      {renderCompleted()}
      {recorded && <Recorded text={recorded} state={state} />}
      <form
        className="composer"
        onSubmit={(event) => (event.preventDefault(), send())}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          if (live && !event.currentTarget.hasAttribute("aria-busy"))
            void attachments.add(Array.from(event.dataTransfer.files));
        }}
        style={t ? agentStyle(state, t.name) : undefined}
        aria-disabled={!live}
      >
        {renderRecipients()}
        {renderAnswer()}
        {renderPendingActs()}
        {renderReferences()}
        <ComposerAttachments
          files={message.attachments}
          remove={(id) => update({ attachments: message.attachments.filter((f) => f.id !== id) })}
          uploading={attachments.uploading}
          error={attachments.error}
          dismiss={attachments.dismiss}
        />
        {renderDrafts()}
        {promptError && <p role="alert">{promptError}</p>}
        {loadingPrompt && <p role="status">Reading prompt…</p>}
        {renderWriting()}
      </form>
      {renderMentions()}
    </>
  );
}

function pickerOpen(open: boolean, token: ReturnType<typeof tokenAt>, kind: "mention" | "prompt") {
  return open && token?.kind === kind;
}

function pickerRows(
  promptOpen: boolean,
  prompts: ReturnType<typeof usePrompts>,
  query: string,
  token: ReturnType<typeof tokenAt>,
  expand: (id: string, start: number, end: number) => void,
  mentions: () => Row[],
): Row[] {
  if (!promptOpen || token?.kind !== "prompt") return mentions();
  return matchingPrompts(prompts ?? [], query).map((prompt) => ({
    key: `prompt:${prompt.id}`,
    group: "Prompts",
    label: `/${prompt.name}`,
    purpose: prompt.description,
    hint: prompt.source,
    lead: "/",
    pick: () => expand(prompt.id, token.start, token.end),
  }));
}

function addressingOf(message: Message, to: Addressee | null, state: HostState | undefined, placed: Placed | null) {
  const base = message.fresh ? null : to;
  const task = base?.kind === "task" ? base.id : message.task;
  const taskInfo = addressedTask(state, base, task);
  const { broadcast, agents } = recipientsOf(message, base, state, taskInfo, placed);
  const reached = [...new Set([...agents, ...(broadcast ? (taskInfo?.participants.map((p) => p.name) ?? []) : [])])];
  const addressed = Boolean(message.fresh || agents.length || task !== null);
  return { base, task, taskInfo, broadcast, agents, reached, addressed };
}

function fileRootHint(root: string, cwd: string, taskId: number | undefined) {
  return !root ? "absolute path" : root === `${cwd}/` ? "working directory" : `task ${taskId}`;
}

function appendFileRows({
  rows,
  roots,
  listed,
  token,
  leaf,
  state,
  taskInfo,
  update,
  replaceToken,
  pickFile,
}: RowInputs & {
  rows: Row[];
  state: HostState;
  token: NonNullable<ReturnType<typeof tokenAt>>;
}) {
  const folder = token.query.slice(0, token.query.lastIndexOf("/") + 1);
  for (const root of roots)
    for (const item of listed[`${root}${folder}`] ?? [])
      if (matchesFile(item.name, leaf)) {
        const relative = `${folder}${item.name}`;
        const where = fileRootHint(root, state.cwd, taskInfo?.id);
        rows.push({
          key: `file:${root}${relative}`,
          group: "Files",
          label: item.dir ? `${relative}/` : relative,
          hint: where,
          lead: item.dir ? "/" : "·",
          pick: item.dir
            ? () => update({ text: replaceToken(`@${relative}/`) })
            : () => void pickFile(`${root}${relative}`),
        });
      }
}

type RowInputs = {
  query: string;
  written: string[];
  taskInfo: ReturnType<typeof addressingOf>["taskInfo"];
  tiers: ReturnType<typeof useTiers>;
  open: boolean;
  state: HostState | undefined;
  agents: string[];
  message: Message;
  base: Addressee | null;
  roots: string[];
  listed: Record<string, { name: string; dir: boolean }[]>;
  token: ReturnType<typeof tokenAt>;
  leaf: string;
  entries: { name: string; list: StoredEntry[] } | null;
  entriesOf: string | null;
  update: (change: Partial<Message>) => void;
  replaceToken: (insert: string) => string;
  pickFile: (path: string) => Promise<void>;
  addRefs: (refs: string[], change?: Partial<Message>) => void;
  pickAgent: (name: string) => void;
  pickFresh: (name: string) => void;
};
function mentionRows(options: RowInputs) {
  const {
    query,
    written,
    taskInfo,
    tiers,
    open,
    state,
    agents,
    message,
    base,
    token,
    update,
    replaceToken,
    pickAgent,
    pickFresh,
  } = options;
  const has = (value: string) => value.toLowerCase().includes(query);
  const rank = (name: string) => {
    const at = written.indexOf(name);
    if (at >= 0) return at;
    if (taskInfo?.participants.some((p) => p.name === name)) return written.length;
    return tiers?.quiet.has(name) ? written.length + 2 : written.length + 1;
  };
  const rows: Row[] = [];
  if (open && state) {
    rows.push(
      ...state.trajectories
        .filter((t) => has(t.name) || has(purposeOf(t)))
        .sort(
          (a, b) => Number(agents.includes(a.name)) - Number(agents.includes(b.name)) || rank(a.name) - rank(b.name),
        )
        .map((t) => ({
          key: `agent:${t.name}`,
          group: "Agents",
          label: t.name,
          purpose: purposeOf(t),
          hint: agents.includes(t.name) ? "added" : activity(state, t, Date.now()).words,
          mark: t.name,
          pick: () => pickAgent(t.name),
        })),
    );
    const fresh = (name: string) => ({
      key: "new",
      group: "A new agent",
      label: name ? `A new agent named ${name}` : "A new agent",
      lead: "+",
      pick: () => pickFresh(name),
    });
    if (!message.fresh && has("a new agent")) rows.push(fresh(""));
    if (base?.kind !== "task")
      rows.push(
        ...state.tasks
          .filter((t) => t.id !== message.task && (has(`task ${t.id}`) || has(t.title)))
          .map((t) => ({
            key: `task:${t.id}`,
            group: "Tasks",
            label: t.title,
            hint: `task ${t.id} · ${t.status}`,
            lead: "T",
            pick: () => update({ text: replaceToken(""), task: t.id }),
          })),
      );
    appendFileRows({ ...options, rows, state, token: token! });
    appendEntryRows({ ...options, rows, has });
    const named = token!.query;
    if (!message.fresh && !has("a new agent") && unusedName(named, state)) rows.push(fresh(named));
  }
  return rows;
}

function makeSendLabel(acts: number, saying: boolean, sendLabel: string) {
  return acts && !saying ? `Do ${acts}` : acts ? `Do ${acts} · ${sendLabel}` : sendLabel;
}
function attachmentParams(message: Message) {
  return message.attachments.length ? { attachments: message.attachments.map((file) => file.id) } : {};
}

function hasWords(message: Message) {
  return Boolean(message.text.trim() || message.refs.length || message.attachments.length || message.fresh);
}
function isAddressing(acts: number, saying: boolean, reached: string[], task: number | null, fresh: Fresh | null) {
  return (!acts || saying) && Boolean(reached.length || task !== null || fresh);
}
function soleRecipient(state: HostState | undefined, reached: string[]) {
  return reached.length === 1 ? state?.trajectories.find((x) => x.name === reached[0]) : undefined;
}
function isFolded(placed: Placed | null, editing: boolean) {
  return Boolean(placed && !editing);
}
function inactiveReason(live: boolean) {
  return live ? "" : "The host does not answer";
}
function shownRecords(done: Done[], allDone: boolean) {
  return allDone ? done : done.slice(-FEW);
}

function mentionContext(
  live: boolean,
  token: ReturnType<typeof tokenAt>,
  closedAt: number,
  taskInfo: ReturnType<typeof addressingOf>["taskInfo"],
  state: HostState | undefined,
  agents: string[],
) {
  const open = Boolean(live && token && token.start !== closedAt);
  const path = token?.query ?? "";
  const query = path.toLowerCase();
  const roots = path.startsWith("/")
    ? [""]
    : [...new Set([taskInfo?.dir, state?.cwd].filter((dir): dir is string => Boolean(dir)).map((dir) => `${dir}/`))];
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  const leaf = query.slice(folder.length);
  const entriesOf = agents[0] ?? null;
  return { open, query, roots, folder, leaf, entriesOf };
}

function sendBlocked(form: HTMLFormElement, loadingPrompt: boolean, uploading: boolean) {
  return loadingPrompt || uploading || form.hasAttribute("aria-busy");
}

function canSend(live: boolean, acts: number, addressed: boolean, saying: boolean) {
  return live && Boolean(acts || (addressed && saying));
}

function addressedTask(state: HostState | undefined, base: Addressee | null, task: number | null) {
  return state?.tasks.find(
    (t) => t.id === (task ?? (base?.kind === "trajectory" && state ? focusOf(state, base.name)?.id : undefined)),
  );
}
function recipientsOf(
  message: Message,
  base: Addressee | null,
  state: HostState | undefined,
  taskInfo: ReturnType<typeof addressedTask>,
  placed: Placed | null,
) {
  // On a task's page a message reaches those on the task or, when nobody is on it, the agent that created it, unless the
  // human keeps it as a quiet record.
  const broadcast = message.broadcast ?? Boolean(base?.kind === "task" && taskInfo?.participants.length);
  const creator = taskCreator(base, message, broadcast, state, taskInfo);
  // A draft from a view that names its recipients goes to them instead of the page's addressee.
  const agents = [
    ...new Set([
      ...(placed?.to ?? [...(base?.kind === "trajectory" ? [base.name] : []), ...(creator ? [creator] : [])]),
      ...message.to,
    ]),
  ];
  return { broadcast, agents };
}

function taskCreator(
  base: Addressee | null,
  message: Message,
  broadcast: boolean,
  state: HostState | undefined,
  taskInfo: ReturnType<typeof addressedTask>,
) {
  const creator =
    base?.kind === "task" && message.broadcast === null && !broadcast
      ? state?.trajectories.find((t) => t.id === taskInfo?.created_by)?.name
      : undefined;
  return creator;
}

function appendEntryRows({
  entries,
  entriesOf,
  query,
  addRefs,
  replaceToken,
  rows,
  has,
}: RowInputs & { rows: Row[]; has: (s: string) => boolean }) {
  if (entries && entries.name === entriesOf)
    for (const e of [...entries.list].reverse()) {
      const text = entryText(e);
      if (!text || !(/^#?\d+$/.test(query) ? String(e.seq).startsWith(query.replace("#", "")) : has(text))) continue;
      rows.push({
        key: `entry:${e.entry.id}`,
        group: `Entries of ${entries.name}`,
        label: text,
        lead: `#${e.seq}`,
        pick: () => addRefs([`entry:${entries.name}/${e.entry.id}`], { text: replaceToken("") }),
      });
    }
}

function unusedName(named: string, state: HostState) {
  return isNameWord(named) && !isHumanName(named) && !state.trajectories.some((t) => t.name === named);
}

function matchesFile(name: string, leaf: string) {
  return name.toLowerCase().startsWith(leaf) && (leaf.startsWith(".") || !name.startsWith("."));
}

function matchesRecall(recall: number | null, message: Message, sent: Message[]) {
  return recall !== null && message.text === sent[recall]?.text;
}
