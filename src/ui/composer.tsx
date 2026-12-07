// The one place a human writes: to agents, on a task, or to a new agent, with the exact references picked anywhere.
// It always shows whom it addresses and when the message will arrive.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import * as api from "./api.ts";
import { operation, type HostState, type HumanRequest, type StoredEntry } from "./api.ts";
import { useTiers } from "./attention.ts";
import { activity, busy, focusOf } from "./facts.ts";
import { fileName, RefChip, short, type Draft } from "./instruments.tsx";
import { KEYS, KeyHint } from "./keys.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";
import { EFFORTS } from "./trajectory.tsx";
import { refPattern } from "./words.tsx";
import "./composer.css";

export type Addressee = { kind: "trajectory"; name: string } | { kind: "task"; id: number; goal: string };
export type ComposerHandle = { draft: (draft: Draft) => void; pick: (ref: string) => void; insert: (text: string) => void; toParticipants: (task: number) => void };

type Fresh = { name: string; model: string; effort: string };
// An unsent message: its words, the agents mentioned in them, a task it is filed on, whether it reaches those on the task
// (null: the default), the picked references and a new agent it starts.
type Message = { text: string; to: string[]; task: number | null; broadcast: boolean | null; refs: string[]; fresh: Fresh | null };
type Row = { key: string; group: string; label: string; hint?: string; mark?: string; lead?: string; pick: () => void };

const EMPTY: Message = { text: "", to: [], task: null, broadcast: null, refs: [], fresh: null };
const DRAFT = "apple-pi-draft:";
const SENT = "apple-pi-sent:";
const WRITTEN = "apple-pi-written";

const read = <T,>(key: string, fallback: T): T => JSON.parse(sessionStorage.getItem(key) ?? "null") ?? fallback;
const write = (key: string, value: unknown) => sessionStorage.setItem(key, JSON.stringify(value));

const reference = (draft: Draft) => `file:${draft.path}@${draft.revision}`;
const lines = (draft: Draft) => {
  const count = draft.text.split("\n").length;
  return count > 1 ? ` · ${count} lines` : "";
};
const mention = (name: string) => new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_.-]) ?`, "u");
const isName = (value: string) => /^[\p{L}\p{N}_.-]+$/u.test(value) && value.toLowerCase() !== "human";
const isRef = (value: string) => value.match(refPattern)?.[0] === value;

// The `@` word that ends at the caret, if any.
function tokenAt(text: string, caret: number) {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[2].length - 1, query: match[2] } : null;
}

// Where the caret is drawn, measured on a copy of the field's text.
function caretPoint(area: HTMLTextAreaElement, at: number) {
  const style = getComputedStyle(area);
  const mirror = document.createElement("div");
  for (const p of ["font", "letterSpacing", "padding", "borderWidth", "boxSizing", "width", "lineHeight"] as const) mirror.style[p] = style[p];
  Object.assign(mirror.style, { position: "fixed", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", borderStyle: "solid" });
  mirror.textContent = area.value.slice(0, at);
  const mark = mirror.appendChild(document.createElement("span"));
  mark.textContent = "​";
  document.body.append(mirror);
  const box = area.getBoundingClientRect();
  const point = { x: box.left + mark.offsetLeft - area.scrollLeft, y: box.top + mark.offsetTop - area.scrollTop };
  mirror.remove();
  return point;
}

function entryText({ entry }: StoredEntry) {
  const content = (entry as any).message?.content ?? (entry as any).content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((b: any) => (b.type === "text" ? b.text : b.type === "toolCall" ? `${b.name} ${JSON.stringify(b.arguments)}` : "")).join(" ") : "";
  return text.replace(/\s+/g, " ").trim();
}

const arrives = (state: HostState | undefined, name: string) =>
  state?.trajectories.find((t) => t.name === name)?.state === "running" ? `${name} is busy · arrives at its next inference boundary` : `wakes ${name} now`;

// The host's acceptance of a send, as one printed line: the message, then who gets it and when.
function Recorded({ text }: { text: string }) {
  const id = /message (\d+)/.exec(text)?.[1];
  const audience = [...text.matchAll(/(\S+) \((wakes|at next turn)\)/g)].map(([, name, when]) => (when === "wakes" ? `wakes ${name} now` : `arrives at ${name}'s next inference boundary`));
  if (/the human/.test(text)) audience.push("reaches you");
  return (
    <p className="recorded" role="status">
      <span className="label">recorded</span>
      {id && <RefChip value={`message:${id}`} />}
      <span>{audience.length ? audience.join(" · ") : text}</span>
    </p>
  );
}

let newAgent: (() => void) | null = null;
let newAgentPending = false;
let focusFor: string | null = null;
let focusNow: (() => void) | null = null;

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

export function Composer({
  state,
  to,
  context,
  fromFile,
  answering,
  onAnswered,
  input,
  handle,
  live,
}: {
  state?: HostState;
  to: Addressee | null;
  context: string;
  fromFile: boolean;
  answering: HumanRequest | null;
  onAnswered: () => void;
  input: RefObject<HTMLTextAreaElement | null>;
  handle: RefObject<ComposerHandle | null>;
  live: boolean;
}) {
  const [message, setMessage] = useState<Message>(() => read(DRAFT + context, EMPTY));
  const [shownFor, setShownFor] = useState(context);
  const [placed, setPlaced] = useState<Draft | null>(null);
  const [offered, setOffered] = useState<Draft | null>(null);
  const [recorded, setRecorded] = useState<string | null>(null);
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

  if (context !== shownFor) {
    setShownFor(context);
    setMessage(read(DRAFT + context, EMPTY));
    setRecorded(null);
    setRecall(null);
    setPlaced(null);
    setOffered(null);
  }

  useEffect(() => {
    if (JSON.stringify(message) === JSON.stringify(EMPTY)) sessionStorage.removeItem(DRAFT + shownFor);
    else write(DRAFT + shownFor, message);
  }, [message, shownFor]);

  useLayoutEffect(() => {
    if (caretNext.current === null || !input.current) return;
    input.current.setSelectionRange(caretNext.current, caretNext.current);
    setCaret(caretNext.current);
    caretNext.current = null;
  });

  const update = (change: Partial<Message>) => setMessage((m) => ({ ...m, ...change }));
  const base = message.fresh ? null : to;
  const task = base?.kind === "task" ? base.id : message.task;
  const taskInfo = state?.tasks.find((t) => t.id === (task ?? (base?.kind === "trajectory" && state ? focusOf(state, base.name)?.id : undefined)));
  // On a task's page a message reaches those on the task or, when nobody is on it, the agent that created it, unless the
  // human keeps it as a quiet record.
  const broadcast = message.broadcast ?? Boolean(base?.kind === "task" && taskInfo?.participants.length);
  const creator = base?.kind === "task" && message.broadcast === null && !broadcast ? state?.trajectories.find((t) => t.id === taskInfo?.created_by)?.name : undefined;
  const agents = [...new Set([...(base?.kind === "trajectory" ? [base.name] : []), ...(creator ? [creator] : []), ...message.to])];
  const reached = [...new Set([...agents, ...(broadcast ? (taskInfo?.participants.map((p) => p.name) ?? []) : [])])];
  const addressed = Boolean(message.fresh || agents.length || task !== null);
  const token = tokenAt(message.text, caret);
  const open = Boolean(live && token && token.start !== closedAt);
  const query = token?.query.toLowerCase() ?? "";
  const roots = [...new Set([taskInfo?.dir, state?.cwd].filter((dir): dir is string => Boolean(dir)))];
  const folder = query.includes("/") ? query.slice(0, query.lastIndexOf("/") + 1) : "";
  const leaf = query.slice(folder.length);
  const entriesOf = agents[0] ?? null;

  useEffect(() => {
    if (!open) return;
    for (const root of roots) {
      const dir = `${root}/${token!.query.slice(0, token!.query.lastIndexOf("/") + 1)}`;
      if (!(dir in listed)) api.pathAt(dir).then((at) => setListed((l) => ({ ...l, [dir]: at.entries ?? [] })), () => setListed((l) => ({ ...l, [dir]: [] })));
    }
  }, [open, folder, roots.join("\n")]);

  useEffect(() => {
    if (open && entriesOf && entries?.name !== entriesOf) api.entries(entriesOf).then((list) => setEntries({ name: entriesOf, list }), () => {});
    if (!open) setListed({});
  }, [open, entriesOf]);

  function replaceToken(insert: string) {
    const text = message.text.slice(0, token!.start) + insert + message.text.slice(caret);
    caretNext.current = token!.start + insert.length;
    return text;
  }

  function pickAgent(name: string) {
    setMessage((m) => ({ ...m, text: replaceToken(`@${name} `), to: [...new Set([...m.to, name])] }));
  }

  function pickFresh(name: string) {
    setMessage((m) => ({ ...m, text: replaceToken(""), fresh: { name, model: "", effort: "" } }));
  }

  async function pickFile(path: string) {
    const text = replaceToken("");
    const at = await api.pathAt(path).catch(() => ({ revision: undefined }));
    const ref = `file:${path}${at.revision ? `@${at.revision}` : ""}`;
    setMessage((m) => ({ ...m, text, refs: m.refs.includes(ref) ? m.refs : [...m.refs, ref] }));
  }

  function addRef(ref: string, text = message.text) {
    setMessage((m) => ({ ...m, text, refs: m.refs.includes(ref) ? m.refs : [...m.refs, ref] }));
  }

  const has = (value: string) => value.toLowerCase().includes(query);
  const written = read<string[]>(WRITTEN, []);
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
          .filter((t) => !agents.includes(t.name) && has(t.name))
          .sort((a, b) => rank(a.name) - rank(b.name))
          .map((t) => ({ key: `agent:${t.name}`, group: "Agents", label: t.name, hint: activity(state, t, Date.now()).words, mark: t.name, pick: () => pickAgent(t.name) })),
      );
    const fresh = (name: string) => ({ key: "new", group: "A new agent", label: name ? `A new agent named ${name}` : "A new agent", hint: "Send starts it with this message", lead: "+", pick: () => pickFresh(name) });
    if (!message.fresh && has("a new agent")) rows.push(fresh(""));
    if (base?.kind !== "task")
      rows.push(
        ...state.tasks
          .filter((t) => t.id !== message.task && (has(`task ${t.id}`) || has(t.goal)))
          .map((t) => ({ key: `task:${t.id}`, group: "Tasks", label: t.goal, hint: `task ${t.id} · ${t.status}`, lead: "T", pick: () => update({ text: replaceToken(""), task: t.id }) })),
      );
    for (const root of roots)
      for (const item of listed[`${root}/${token!.query.slice(0, token!.query.lastIndexOf("/") + 1)}`] ?? [])
        if (item.name.toLowerCase().startsWith(leaf) && (leaf.startsWith(".") || !item.name.startsWith("."))) {
          const relative = `${token!.query.slice(0, token!.query.lastIndexOf("/") + 1)}${item.name}`;
          const where = root === state.cwd ? "working directory" : `task ${taskInfo?.id}`;
          rows.push({
            key: `file:${root}/${relative}`,
            group: "Files",
            label: item.dir ? `${relative}/` : relative,
            hint: where,
            lead: item.dir ? "/" : "·",
            pick: item.dir ? () => update({ text: replaceToken(`@${relative}/`) }) : () => void pickFile(`${root}/${relative}`),
          });
        }
    if (entries && entries.name === entriesOf)
      for (const e of [...entries.list].reverse()) {
        const text = entryText(e);
        if (!text || !(/^#?\d+$/.test(query) ? String(e.seq).startsWith(query.replace("#", "")) : has(text))) continue;
        rows.push({ key: `entry:${e.entry.id}`, group: `Entries of ${entries.name}`, label: text, lead: `#${e.seq}`, pick: () => addRef(`entry:${entries.name}/${e.entry.id}`, replaceToken("")) });
      }
    const named = token!.query;
    if (!message.fresh && !has("a new agent") && isName(named) && !state.trajectories.some((t) => t.name === named)) rows.push(fresh(named));
  }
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

  function use(next: Draft) {
    setMessage((m) => ({ ...m, text: next.text, refs: m.refs.includes(reference(next)) ? m.refs : [...m.refs, reference(next)] }));
    setPlaced(next);
    setOffered(null);
  }

  function discard() {
    setMessage((m) => ({ ...m, text: "", refs: m.refs.filter((ref) => ref !== reference(placed!)) }));
    setPlaced(null);
  }

  // A draft lands only in an empty field and only for its own task, or an agent on it; otherwise it waits as an
  // offer, so text the human read never changes under Send.
  useEffect(() => {
    handle.current = {
      draft: (next) => {
        const on = state?.tasks.find((t) => t.id === next.task)?.participants.some((p) => agents.includes(p.name));
        if (task !== next.task && !on) return;
        if (message.text.trim()) setOffered(next);
        else use(next);
      },
      pick: (ref) => addRef(ref),
      insert: (text) => {
        setMessage((m) => ({ ...m, text: text + m.text }));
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
    return () => void (newAgent = focusNow = null);
  });

  async function send() {
    const words = message.text.trim();
    if (!live || !addressed || (!words && !message.refs.length)) return;
    const form = input.current!.form!;
    const body = message.refs.length ? `${words}\n\nReferences:\n${message.refs.map((ref) => `- ${ref}`).join("\n")}` : words;
    const sent = message;
    if (message.fresh) {
      const { model, effort } = message.fresh;
      const name = message.fresh.name.trim();
      const result = await busy(form, operation("start", { message: body, ...(name && { name }), ...(model && { model }), ...(effort && { effort }) }));
      if (!result) return;
      if (agents.length || task !== null) await operation("send", { message: body, to: agents, ...(task !== null && { task, broadcast }) });
      remember(sent);
      setMessage(EMPTY);
      go(paths.trajectory(result.name as string));
      return;
    }
    const answers = answering ? { answers: answering.id } : {};
    const result = await busy(form, operation("send", { message: body, to: agents, ...(task !== null && { task, broadcast }), ...answers }));
    if (!result) return;
    remember(sent);
    write(WRITTEN, [...new Set([...agents, ...written])]);
    setMessage(EMPTY);
    setRecorded(result.text);
    setPlaced(null);
    if (answering) onAnswered();
  }

  function remember(sent: Message) {
    write(SENT + shownFor, [...read<Message[]>(SENT + shownFor, []), sent]);
    setRecall(null);
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (open && rows.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        rows[at].pick();
        return;
      }
    }
    if (open && event.key === "Escape") {
      event.preventDefault();
      setClosedAt(token!.start);
      return;
    }
    const sent = read<Message[]>(SENT + shownFor, []);
    if (event.key === "ArrowUp" && !event.shiftKey && (message.text === "" || (recall !== null && message.text === sent[recall]?.text)) && sent.length) {
      const next = recall === null ? sent.length - 1 : Math.max(0, recall - 1);
      event.preventDefault();
      setRecall(next);
      setMessage(sent[next]);
      caretNext.current = sent[next].text.length;
    } else if (event.key === "Escape" && recall !== null && message.text === sent[recall]?.text) {
      setRecall(null);
      setMessage(EMPTY);
    } else if (event.key === "Enter" && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send();
    } else if (event.key === "Escape") event.currentTarget.blur();
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData("text").trim();
    if (!isRef(pasted)) return;
    event.preventDefault();
    addRef(pasted);
  }

  function edit(text: string, at: number) {
    setCaret(at);
    if (closedAt >= 0 && tokenAt(text, at)?.start !== closedAt) setClosedAt(-1);
    setMessage((m) => ({ ...m, text, to: m.to.filter((name) => mention(name).test(text)) }));
  }

  const t = agents.length === 1 ? state?.trajectories.find((x) => x.name === agents[0]) : undefined;
  const sendLabel = message.fresh
    ? `Start ${[message.fresh.name || "a new agent", ...agents].join(" + ")}`
    : reached.length
      ? `Send to ${reached.join(" + ")}${task !== null ? ` on task ${task}` : ""}`
      : task !== null
        ? `Record on task ${task} · reaches no one`
        : "Send";
  const facts = [
    ...(message.fresh ? [`starts ${message.fresh.name || "an agent the host names"} on ${message.fresh.model || state?.model}${message.fresh.effort ? ` · effort ${message.fresh.effort}` : ""}`] : []),
    ...agents.map((name) => arrives(state, name)),
    ...(task === null ? [] : [broadcast ? `wakes those on task ${task} · a busy one gets it at its next inference boundary` : `kept on task ${task}'s record${reached.length ? "" : " · reaches no one"}`]),
  ];
  const why = !live ? "The host does not answer. Nothing can be sent until it does." : !addressed ? "Type @ to choose an agent, a task or a new agent." : "";

  return (
    <>
      {recorded && <Recorded text={recorded} />}
      <form className="composer" onSubmit={(event) => (event.preventDefault(), send())} style={t ? agentStyle(state, t.name) : undefined} aria-disabled={!live}>
        <div className="to">
          <span className="label">To</span>
          {agents.map((name) => (
            <span key={name} className="picked recipient" data-name={name}>
              <span className="addr" tabIndex={0} data-agent={name}>
                <Mark state={state} name={name} size="sm" />
                {name}
              </span>
              {message.to.includes(name) && (
                <button type="button" className="remove" aria-label={`Do not send to ${name}`} onClick={() => update({ to: message.to.filter((n) => n !== name), text: message.text.replace(mention(name), "$1") })}>
                  ×
                </button>
              )}
            </span>
          ))}
          {task !== null && (
            <span className="picked task-chip">
              <span className="addr">task {task}</span>
              <select name="delivery" aria-label="Delivery" value={broadcast ? "broadcast" : "quiet"} onChange={(e) => update({ broadcast: e.target.value === "broadcast" })}>
                <option value="quiet">quiet record</option>
                <option value="broadcast">broadcast to those on it</option>
              </select>
              {message.task === task && base?.kind !== "task" && (
                <button type="button" className="remove" aria-label={`Do not file on task ${task}`} onClick={() => update({ task: null })}>
                  ×
                </button>
              )}
            </span>
          )}
          {message.fresh && (
            <span className="picked fresh">
              <button type="button" className="addr" popoverTarget="new-agent" aria-label="Name, model and effort of the new agent">
                <span className="plus">+</span>
                {message.fresh.name || "new agent"}
                {message.fresh.model && <span className="model">{message.fresh.model}</span>}
              </button>
              <button type="button" className="remove" aria-label="Do not start a new agent" onClick={() => update({ fresh: null })}>
                ×
              </button>
              <div popover="auto" id="new-agent" className="new-agent" onToggle={(e) => e.newState === "open" && api.models().then(setModels, () => setModels([]))}>
                <div className="form">
                  <span className="label">The new agent</span>
                  <label>
                    Name <input name="name" value={message.fresh.name} placeholder="the host picks one" autoComplete="off" spellCheck={false} onChange={(e) => update({ fresh: { ...message.fresh!, name: e.target.value } })} />
                  </label>
                  <label>
                    Model
                    <input name="model" list="new-agent-models" value={message.fresh.model} placeholder={`${state?.model} (host default)`} autoComplete="off" onChange={(e) => update({ fresh: { ...message.fresh!, model: e.target.value } })} />
                  </label>
                  <datalist id="new-agent-models">
                    {models.map((m) => (
                      <option key={m.model} value={m.model} />
                    ))}
                  </datalist>
                  <label>
                    Effort
                    <select name="effort" value={message.fresh.effort} onChange={(e) => update({ fresh: { ...message.fresh!, effort: e.target.value } })}>
                      <option value="">default</option>
                      {EFFORTS.map((e) => (
                        <option key={e}>{e}</option>
                      ))}
                    </select>
                  </label>
                  <p>Name, model and effort are optional. Send starts the agent with this message.</p>
                </div>
              </div>
            </span>
          )}
          <span className="arrival" title={why || facts.join(" · ")}>
            {why || facts.join(" · ")}
            {fromFile && " · where this file was opened from"}
          </span>
          <span className="hint">
            <KeyHint of={KEYS.composer.mention} />
            <KeyHint of={KEYS.anywhere.help} />
          </span>
        </div>
        {answering && (
          <div className="answering">
            <span className="seal">answers request {answering.id}</span>
            <span className="q">{answering.body}</span>
            <button type="button" className="link" onClick={onAnswered}>
              not an answer
            </button>
          </div>
        )}
        {message.refs.length > 0 && (
          <div className="refs-row">
            <span className="label">References</span>
            {message.refs.map((ref) => (
              <span key={ref} className="picked">
                <RefChip value={ref} />
                <button type="button" className="remove" aria-label={`Remove ${ref}`} onClick={() => update({ refs: message.refs.filter((r) => r !== ref) })}>
                  ×
                </button>
              </span>
            ))}
            <button type="button" className="link" onClick={() => update({ refs: [] })}>
              clear
            </button>
          </div>
        )}
        {offered ? (
          <div className="drafting" title={reference(offered)}>
            <span className="from">
              <span className="tag">agent-made</span> {fileName(offered.path)} revision {short(offered.revision)} offers a draft{lines(offered)}
            </span>
            <span className="q">{offered.text}</span>
            <button type="button" className="btn small" onClick={() => use(offered)}>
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
                draft from <span className="tag">agent-made</span> {fileName(placed.path)} revision {short(placed.revision)}
                {lines(placed)}
              </span>
              <button type="button" className="link" onClick={discard}>
                Discard
              </button>
            </div>
          )
        )}
        <div className="write">
          <textarea
            ref={input}
            name="text"
            rows={1}
            disabled={!live}
            value={message.text}
            role="combobox"
            aria-expanded={open && rows.length > 0}
            aria-controls="mention-list"
            aria-activedescendant={open && rows.length ? `mention-${at}` : undefined}
            aria-autocomplete="list"
            placeholder={
              !live
                ? why
                : message.fresh
                  ? "Write the new agent's first message."
                  : base?.kind === "trajectory" && !message.to.length
                    ? `Write to ${base.name}. @ adds agents, a task, files or entries.`
                    : base?.kind === "task"
                      ? `Write on task ${base.id}: ${base.goal}`
                      : addressed
                        ? "Write your message."
                        : "Write to @…"
            }
            onChange={(e) => edit(e.target.value, e.target.selectionStart)}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKey}
            onPaste={onPaste}
            onBlur={() => setClosedAt(token?.start ?? -1)}
            onFocus={() => setClosedAt(-1)}
          />
          <button className="btn primary send" disabled={!live || !addressed} title={why || undefined}>
            {sendLabel}
          </button>
        </div>
      </form>
      <div ref={list} popover="manual" id="mention-list" className="mentions" role="listbox" aria-label="Mention" onPointerDown={(e) => e.preventDefault()}>
        <ul>
          {rows.map((row, i) => (
            <Fragment key={row.key}>
              {row.group !== rows[i - 1]?.group && (
                <li className="label group-h" role="presentation">
                  {row.group}
                </li>
              )}
              <li id={`mention-${i}`} role="option" data-group={row.group} data-agent={row.mark} aria-selected={i === at} onPointerEnter={() => setActive(i)} onClick={row.pick}>
                <span className="lead">{row.mark ? <Mark state={state} name={row.mark} size="xs" /> : row.lead}</span>
                <span className="what">{row.label}</span>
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
