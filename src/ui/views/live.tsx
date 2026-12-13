import { forMe, namedViewer, humanAuthor, personAddress, recipientLabel } from "../identity.ts";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useBoundProp } from "@json-render/react";
import type { live as schemas } from "../../instruments/components/live.ts";
import {
  clock,
  type BashDetails,
  type Command,
  type HostState,
  type TaskInfo,
  type TaskMessage,
  type StoredEntry,
  type TrajectoryInfo,
} from "../api.ts";
import { needsOf, openNeeds, type Need } from "../attention.ts";
import { activity, contextOf, dollars, elapsed, focusOf, origin, tokens, topOf, useNow } from "../facts.ts";
import { streamingText, Tail } from "../floor.tsx";
import { agentStyle, HumanMark, Mark, viewTitle } from "../marks.tsx";
import { roster } from "../rail.tsx";
import { go, paths } from "../route.ts";
import { When } from "../shell.tsx";
import { Messages as Thread } from "../tasks.tsx";
import { terminalFacts, usePublicScreen } from "../terminal.tsx";
import { Score } from "../timeline.tsx";
import {
  Author,
  itemsOf,
  ItemBody,
  kindOf,
  outcomeOf,
  setupEntry,
  type Context,
  type Outcome,
} from "../trajectory.tsx";
import { Words } from "../words.tsx";
import { useLive, useView, type Partials } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

type Item = ReturnType<typeof itemsOf>[number];

const None = ({ children }: { children: ReactNode }) => <p className="live-none">{children}</p>;
const reading = <None>reading</None>;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

const taskOf = (state: HostState, dir: string) => state.tasks.find((task) => task.dir === dir);
const team = (state: HostState, dir: string) => taskOf(state, dir)?.participants.map((p) => p.name) ?? [];
const missing = (state: HostState, names: string[] | "all" = []) =>
  names === "all" ? [] : names.filter((name) => !state.trajectories.some((t) => t.name === name));
// The agents a component names: every one, the names given, or else the agents on the view's task.
const among = (state: HostState, dir: string, names?: string[] | "all") =>
  names === "all" ? () => true : (name: string) => (names ?? team(state, dir)).includes(name);

// Where an agent stands for the human, from the same host facts as its state word; the order is the order of attention.
const STANDINGS = {
  asks: ["asks you", "ask you"],
  failed: ["failed", "failed"],
  works: ["at work", "at work"],
  interrupted: ["interrupted", "interrupted"],
  settled: ["settled", "settled"],
} as const;
type Standing = keyof typeof STANDINGS;
function standing(state: HostState, t: TrajectoryInfo, now: number): Standing {
  const doing = activity(state, t, now);
  if (doing.needs) return "asks";
  if (doing.failed) return "failed";
  if (t.state === "running" || doing.watcher || doing.background) return "works";
  return doing.word === "interrupted" ? "interrupted" : "settled";
}

// Spend changes only with an entry. A human pass can also close a request without an entry or delivery.
const written = (state: HostState) => state.trajectories.map((t) => t.last_seq).join();
const messaged = (state: HostState) =>
  `${written(state)} ${state.trajectories.map((t) => t.pending).join()} ${state.requests.map((r) => r.id).join()}`;

// A read made when key or version changes, and at no other host change; the last value stays while the next is read.
function useReadAt<T>(read: (() => Promise<T>) | null, key: string, version: unknown): T | undefined {
  const [held, setHeld] = useState<{ key: string; value: T }>();
  useEffect(() => {
    if (!read) return;
    let alive = true;
    read().then((value) => alive && setHeld({ key, value }));
    return () => {
      alive = false;
    };
  }, [key, version]);
  return held?.key === key ? held.value : undefined;
}

function StateWords({ state, t, now }: { state: HostState; t: TrajectoryInfo; now: number }) {
  const doing = activity(state, t, now);
  return (
    <span className="state">
      <b className={doing.needs && t.state !== "running" ? "attn-fact" : doing.failed ? "fail-fact" : ""}>
        {doing.word}
      </b>
      {doing.detail && <span>{doing.detail}</span>}
    </span>
  );
}

function Readings({ state, t }: { state: HostState; t: TrajectoryInfo }) {
  const context = t.inference ? contextOf(t.inference.readings) : null;
  return (
    <>
      <span className="model">{(t.model ?? state.model).split("/").pop()}</span>
      <span className="ctx" title="The host's estimate of the context its last inference sent">
        <span className="bar">
          {context && <i style={{ width: `${Math.min(100, (context.used / context.window) * 100)}%` }} />}
        </span>
        {context ? tokens(context.used) : "—"}
      </span>
      <span className="spend">{dollars(t.cost)}</span>
    </>
  );
}

const lineage = (state: HostState, t: TrajectoryInfo) =>
  t.parent ? `⑂ ${t.parent} #${t.parent_seq}` : origin(state, t);

type Press = { press: (name: string) => void; selected?: string | undefined };

function Desk({
  state,
  t,
  tail,
  press,
  selected,
}: { state: HostState; t: TrajectoryInfo; tail?: boolean | undefined } & Press) {
  const { live } = useView();
  const now = useNow();
  const doing = activity(state, t, now);
  return (
    <article
      className={`live-desk${tail ? " tailed" : ""}`}
      style={agentStyle(state, t.name)}
      data-name={t.name}
      aria-current={selected === t.name || undefined}
    >
      <button className="live-desk-h" onClick={() => press(t.name)}>
        <Mark state={state} name={t.name} ring={doing.ring} needs={doing.needs} />
        <span className="nm">
          {t.name}
          <span className="lin">{lineage(state, t)}</span>
        </span>
        <StateWords state={state} t={t} now={now} />
      </button>
      {tail && (
        <div className="live-desk-b">
          <Tail t={t} partial={live.partials[t.name] ?? null} running={doing.foreground?.state === "running"} />
        </div>
      )}
      <p className="live-desk-f">
        <Readings state={state} t={t} />
      </p>
    </article>
  );
}

function Roster({
  state,
  list,
  press,
  selected,
}: { state: HostState; list: { t: TrajectoryInfo; depth: number }[] } & Press) {
  const now = useNow();
  const top = Math.min(...list.map((row) => row.depth));
  return (
    <div className="live-roster" role="list">
      {list.map(({ t, depth }) => {
        const doing = activity(state, t, now);
        return (
          <button
            key={t.name}
            role="listitem"
            className="live-row"
            style={{ ...agentStyle(state, t.name), "--depth": depth - top } as CSSProperties}
            data-name={t.name}
            aria-current={selected === t.name || undefined}
            onClick={() => press(t.name)}
          >
            <span className="who">
              <Mark state={state} name={t.name} size="sm" ring={doing.ring} needs={doing.needs} />
              <span className="nm">{t.name}</span>
            </span>
            <StateWords state={state} t={t} now={now} />
            <Readings state={state} t={t} />
          </button>
        );
      })}
    </div>
  );
}

function Marks({ state, list, press, selected }: { state: HostState; list: { t: TrajectoryInfo }[] } & Press) {
  const now = useNow();
  return (
    <div className="live-marks" role="list">
      {list.map(({ t }) => {
        const doing = activity(state, t, now);
        return (
          <button
            key={t.name}
            role="listitem"
            className="live-mark"
            data-name={t.name}
            title={`${t.name} · ${doing.words}`}
            aria-label={`${t.name}, ${doing.words}`}
            aria-current={selected === t.name || undefined}
            onClick={() => press(t.name)}
          >
            <Mark state={state} name={t.name} size="sm" ring={doing.ring} needs={doing.needs} />
          </button>
        );
      })}
    </div>
  );
}

// A group's head: what it is, how many it holds and where they stand, and what they spent.
function Rollup({
  state,
  title,
  list,
  now,
  standings,
}: {
  state: HostState;
  title: ReactNode;
  list: { t: TrajectoryInfo }[];
  now: number;
  standings: boolean;
}) {
  const counts = new Map<Standing, number>();
  for (const { t } of list) counts.set(standing(state, t, now), (counts.get(standing(state, t, now)) ?? 0) + 1);
  return (
    <header className="live-group-h">
      <span className="title">{title}</span>
      <span className="count">{plural(list.length, "agent")}</span>
      {(["asks", "failed", "works"] as const).map(
        (s) =>
          standings &&
          counts.has(s) && (
            <span key={s} className={s === "asks" ? "attn-fact" : s === "failed" ? "fail-fact" : ""}>
              {counts.get(s)} {STANDINGS[s][counts.get(s) === 1 ? 0 : 1]}
            </span>
          ),
      )}
      <span className="spend">{dollars(list.reduce((sum, { t }) => sum + t.cost, 0))}</span>
    </header>
  );
}

// An inherited entry belongs to the agent it was recorded in: up the fork chain while its seq is at or before the cut.
function ownerAt(state: HostState, name: string, seq: number) {
  let t = state.trajectories.find((x) => x.name === name);
  while (t?.parent && t.parent_seq !== null && seq <= t.parent_seq)
    t = state.trajectories.find((x) => x.name === t!.parent);
  return t?.name ?? name;
}

// Couple the record's items to their tool outcomes, preserving the record's grouping.
function recordItems(entries: StoredEntry[]) {
  const items = itemsOf(entries.filter(({ entry }) => !setupEntry(entry)));
  const outcomes = new Map<string, Outcome>();
  for (const item of items)
    for (const stored of item.entries.slice(1))
      if (stored.entry.type === "message") outcomes.set((stored.entry.message as any).toolCallId, outcomeOf(stored));
  return { items, outcomes };
}

function recordVersion(
  state: HostState | undefined,
  t: TrajectoryInfo | undefined,
  name: string,
  partial: Partials[string] | undefined,
) {
  return `${t?.last_seq} ${Boolean(partial)} ${state?.commands.filter((c) => c.trajectory === name).map((c) => `${c.id}:${c.state}`)}`;
}

// Part of an agent's record, drawn by the record's own pieces; streaming text follows when the part reaches the end.
function Excerpt({ name, choose }: { name: string; choose: (items: Item[]) => Item[] | string }) {
  const { live } = useView();
  const state = live.state;
  const t = state?.trajectories.find((x) => x.name === name);
  const known = Boolean(t);
  // The record changes only with this agent's own entries, commands and stream.
  const version = recordVersion(state, t, name, live.partials[name]);
  const entries = useReadAt(known ? () => live.read.entries(name).catch(() => []) : null, name, version);
  const records = useReadAt(known ? () => live.read.commands(name).catch(() => []) : null, name, version);
  if (!state) return reading;
  if (!known) return <None>No agent named {name}.</None>;
  if (!entries) return reading;
  const { items, outcomes } = recordItems(entries);
  const ctx: RecordContext = {
    name,
    state,
    records: records ?? [],
    outcomes,
    partial: live.partials[name] ?? null,
    scripts: () => null,
    selecting: { selection: null, select() {} },
  };
  return <RecordSlice ctx={ctx} items={items} choose={choose} />;
}

type RecordContext = Context & { state: HostState };

function RecordSlice({
  ctx,
  items,
  choose,
}: {
  ctx: RecordContext;
  items: Item[];
  choose: (items: Item[]) => Item[] | string;
}) {
  const { state, name } = ctx;
  const shown = choose(items);
  if (typeof shown === "string") return <None>{shown}</None>;
  const streaming = shown.at(-1) === items.at(-1) ? streamingText(ctx.partial) : "";
  return (
    <div className="live-record" style={agentStyle(state, name)}>
      {shown.map((item) => {
        const first = item.entries[0];
        const owner = ownerAt(state, name, first.seq);
        return (
          <article key={first.seq} className={`entry ${first.source}`} data-entry={first.entry.id}>
            <div className="mg">
              <b>#{first.seq}</b>
              <When at={first.entry.timestamp} />
              {kindOf(item, ctx.records)
                .split(" · ")
                .map((part) => (
                  <span key={part}>{part}</span>
                ))}
              {owner !== name && <span>{owner}'s</span>}
            </div>
            <div className="bd">
              <ItemBody item={item} ctx={owner === name ? ctx : { ...ctx, name: owner }} />
            </div>
          </article>
        );
      })}
      {streaming && (
        <article className="entry self streaming">
          <div className="mg">
            <b>now</b>
            <span>writing</span>
          </div>
          <div className="bd">
            <Author state={state} who={name} />
            <Words className="said" text={streaming}>
              <span className="caret" />
            </Words>
          </div>
        </article>
      )}
      {!shown.length && !streaming && <None>No entries yet.</None>}
    </div>
  );
}

// Only a foreground running command can have its output in the agent's current partial.
function commandOutput(c: Command, partial: Partials[string] | undefined) {
  if (c.background || c.state !== "running" || partial?.type !== "tool_execution_update") return undefined;
  return partial.partialResult?.details as BashDetails | undefined;
}

function CommandRow({ state, c, now }: { state: HostState; c: Command; now: number }) {
  const { live, open } = useView();
  const output = commandOutput(c, live.partials[c.trajectory]);
  async function press() {
    const found = await live.read.sql(
      `SELECT k.call_entry_id FROM commands c JOIN tool_calls k ON k.trajectory_id = c.trajectory_id AND k.call_id = c.call_id WHERE c.id = ${Number(c.id)}`,
    );
    const entry = "rows" in found ? found.rows[0]?.[0] : undefined;
    open(
      (typeof entry === "string" || typeof entry === "number") && entry
        ? `entry:${c.trajectory}/${entry}`
        : `agent:${c.trajectory}`,
    );
  }
  return (
    <article className="live-command" data-state={c.state} style={agentStyle(state, c.trajectory)}>
      <button className="live-command-h" onClick={press}>
        <span className={`dot${c.state === "running" ? " run" : ""}`} />
        <Mark state={state} name={c.trajectory} size="xs" />
        <b>{c.trajectory}</b>
        <span className="word">{c.state === "queued" ? "queued" : c.background ? "monitor" : "running"}</span>
        <span>{elapsed(c.started_at ?? c.queued_at, now)}</span>
        <span>load {c.load}</span>
        <span>command {c.id}</span>
      </button>
      <code>$ {c.command}</code>
      {output && (output.stdout || output.stderr) && (
        <div className="tail out">
          <div className="clip">
            <pre>
              {output.stdout.replace(/\n$/, "")}
              {output.stderr && <span className="err">{output.stderr.replace(/\n$/, "")}</span>}
            </pre>
          </div>
        </div>
      )}
    </article>
  );
}

// The rows that hold text, at a size that fits every column in the frame's width: the terminal page's letterbox scale.
function Screen({ id }: { id: string }) {
  const { live } = useView();
  const info = live.state?.terminals.find((t) => t.id === id);
  const screen = usePublicScreen(id);
  const pre = useRef<HTMLPreElement>(null);
  const [size, setSize] = useState<number>();
  useLayoutEffect(() => {
    const element = pre.current!;
    const frame = element.parentElement!;
    const fit = () => {
      const style = getComputedStyle(element);
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const ch = (element.offsetWidth - padding) / screen.cols / parseFloat(style.fontSize);
      setSize(Math.min(parseFloat(getComputedStyle(frame).fontSize), (frame.clientWidth - padding) / screen.cols / ch));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    document.fonts.ready.then(fit);
    return () => observer.disconnect();
  }, [screen.cols]);
  const lines = [...screen.lines];
  while (lines.length > 1 && !lines.at(-1)!.trim()) lines.pop();
  return (
    <figure className="live-terminal" data-private={info?.private || undefined}>
      <figcaption>
        <b>{id.slice(0, 8)}</b>
        <span>
          {screen.cols}×{screen.rows}
        </span>
        <span className="facts">{info ? terminalFacts(info) : "not live"}</span>
        <button className="btn small" onClick={() => go(paths.terminal(id))}>
          Open
        </button>
      </figcaption>
      <div className="live-screen-frame">
        <pre className="live-screen" ref={pre} style={{ "--cols": screen.cols, fontSize: size } as CSSProperties}>
          {lines.join("\n")}
        </pre>
        {info?.private && <p className="live-private">private</p>}
      </div>
    </figure>
  );
}

const OPEN_REQUESTS = `SELECT m.id, s.name, r.name, m.body, m.created_at, p.person_id, p.person_name, p.responder_person_id FROM open_requests m
  LEFT JOIN message_people p ON p.message_id=m.id
  LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
  ORDER BY m.id`;

const USAGE = `SELECT t.name, json_extract(e.entry, '$.timestamp') AS at, json_extract(e.entry, '$.message.model') AS model,
  coalesce(json_extract(e.entry, '$.message.usage.input'), 0) AS input,
  coalesce(json_extract(e.entry, '$.message.usage.cacheRead'), 0) + coalesce(json_extract(e.entry, '$.message.usage.cacheWrite'), 0) AS cache,
  coalesce(json_extract(e.entry, '$.message.usage.output'), 0) AS output, coalesce(json_extract(e.entry, '$.message.usage.cost.total'), 0) AS cost
  FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE e.role = 'assistant' ORDER BY at`;

type Sum = { input: number; cache: number; output: number; cost: number; responses: number };
const zero: Sum = { input: 0, cache: 0, output: 0, cost: 0, responses: 0 };
const add = (sum: Sum = zero, row: Omit<Sum, "responses">): Sum => ({
  input: sum.input + row.input,
  cache: sum.cache + row.cache,
  output: sum.output + row.output,
  cost: sum.cost + row.cost,
  responses: sum.responses + 1,
});

function SumRows({ label, sums, state }: { label: string; sums: Map<string, Sum>; state?: HostState }) {
  return (
    <table className="live-sums">
      <thead>
        <tr>
          <th>{label}</th>
          <th>replies</th>
          <th>in</th>
          <th>cache</th>
          <th>out</th>
          <th>spend</th>
        </tr>
      </thead>
      <tbody>
        {[...sums].map(([key, sum]) => (
          <tr key={key} style={state ? agentStyle(state, key) : undefined}>
            <td>
              {state && <Mark state={state} name={key} size="xs" />}
              {key}
            </td>
            <td>{sum.responses}</td>
            <td>{tokens(sum.input)}</td>
            <td>{tokens(sum.cache)}</td>
            <td>{tokens(sum.output)}</td>
            <td>{dollars(sum.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Each agent's running total over the session, as a step line in its hue on one time axis.
function Over({
  state,
  rows,
  measure,
}: {
  state: HostState;
  rows: { name: string; at: number; value: number }[];
  measure: (n: number) => string;
}) {
  const start = rows[0]!.at;
  const span = Math.max(1, rows.at(-1)!.at - start);
  const totals = new Map<string, number>();
  const lines = new Map<string, string[]>();
  for (const row of rows) {
    const before = totals.get(row.name) ?? 0;
    totals.set(row.name, before + row.value);
    const x = ((row.at - start) / span) * 100;
    lines.set(row.name, [...(lines.get(row.name) ?? [`0,${x}`]), `${x},${before}`, `${x},${before + row.value}`]);
  }
  const top = Math.max(...totals.values()) || 1;
  return (
    <figure className="live-over">
      <span className="top">{measure(top)}</span>
      <svg
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        aria-label={`running totals per agent, up to ${measure(top)}`}
      >
        {[...lines].map(([name, points]) => (
          <polyline
            key={name}
            style={agentStyle(state, name)}
            points={[...points.slice(1), `100,${totals.get(name)}`]
              .map((p) => p.split(",").map(Number))
              .map(([x, y]) => `${x},${40 - (y! / top) * 38}`)
              .join(" ")}
          />
        ))}
      </svg>
      <figcaption>
        <span>{clock(new Date(start).toISOString())}</span>
        <span>{clock(new Date(start + span).toISOString())}</span>
      </figcaption>
    </figure>
  );
}

function UsageView({ names }: { names?: string[] | undefined }) {
  const { live } = useView();
  const state = live.state;
  const result = useReadAt(() => live.read.sql(USAGE), "usage", state && written(state));
  if (!state || !result) return reading;
  if ("error" in result) return <p className="view-error">Usage: {result.error}</p>;
  const keep = names && new Set(names);
  const rows = result.rows
    .map(([name, at, model, input, cache, output, cost]) => ({
      name: String(name),
      at: Date.parse(String(at)),
      model: String(model),
      input: Number(input),
      cache: Number(cache),
      output: Number(output),
      cost: Number(cost),
    }))
    .filter((row) => !keep || keep.has(row.name));
  if (!rows.length) return <None>No replies yet.</None>;
  const agents = new Map<string, Sum>();
  const models = new Map<string, Sum>();
  let total: Sum | undefined;
  for (const row of rows) {
    agents.set(row.name, add(agents.get(row.name), row));
    models.set(row.model, add(models.get(row.model), row));
    total = add(total, row);
  }
  const spent = total!.cost > 0;
  return (
    <section className="live-usage">
      <dl className="live-totals">
        <div>
          <dt className="label">spend</dt>
          <dd>{dollars(total!.cost)}</dd>
        </div>
        <div>
          <dt className="label">tokens in</dt>
          <dd>{tokens(total!.input)}</dd>
        </div>
        <div>
          <dt className="label">cache</dt>
          <dd>{tokens(total!.cache)}</dd>
        </div>
        <div>
          <dt className="label">tokens out</dt>
          <dd>{tokens(total!.output)}</dd>
        </div>
        <div>
          <dt className="label">replies</dt>
          <dd>{total!.responses}</dd>
        </div>
      </dl>
      <p className="label">{spent ? "spend" : "tokens out"}</p>
      <Over
        state={state}
        rows={rows.map((row) => ({ name: row.name, at: row.at, value: spent ? row.cost : row.output }))}
        measure={spent ? dollars : tokens}
      />
      <SumRows label="agent" sums={agents} state={state} />
      <SumRows label="model" sums={models} />
    </section>
  );
}

function structuredNeeds(state: HostState) {
  return needsOf(state, []).filter((need) => "elicitation" in need || "consultation" in need);
}

function TaskDecisions({ state, task }: { state: HostState; task: number }) {
  const needs = structuredNeeds(state).filter((need) => need.task === task);
  if (!needs.length) return null;
  return (
    <button className="link asks-you" onClick={needs[0]!.act}>
      {plural(needs.length, "decision")} to you
    </button>
  );
}

function StructuredRequestRow({ state, need }: { state: HostState; need: Need }) {
  return (
    <li>
      <button className="live-request" data-to="human" title={need.what} onClick={need.act}>
        <span className="who">
          {need.who ? <Mark state={state} name={need.who} size="xs" /> : <HumanMark size="xs" />}
          <b>{need.who ?? `task ${need.task}`}</b>
          <span>asks</span>
          <b className="attn-fact">you</b>
          <span className="when">
            <When at={need.at} /> · {need.detail}
          </span>
        </span>
        <span className="line">{need.what}</span>
      </button>
    </li>
  );
}

function namedDecisions(state: HostState, dir: string, names: string[] | "all" | undefined) {
  const named = among(state, dir, names);
  const task = taskOf(state, dir)?.id;
  return structuredNeeds(state).filter(
    (need) => names === "all" || (need.who !== null && named(need.who)) || (!names && task === need.task),
  );
}

function TaskCard({ state, task }: { state: HostState; task: TaskInfo }) {
  const { live, open } = useView();
  const now = useNow();
  const views = useLive(() => live.read.instruments(task.id).catch(() => []), `views ${task.id}`);
  const choices = useLive(() => live.read.openChoices().catch(() => []), "choices");
  const asks = state.requests.filter((r) => forMe(r.responder_person_id) && r.task_id === task.id);
  const choose = choices?.filter((c) => c.task === task.id) ?? [];
  return (
    <article className="live-task" data-status={task.status}>
      <button className="live-task-h" onClick={() => open(`task:${task.id}`)}>
        <span className="facts">
          <span className="label">task {task.id}</span>
          <span className="status">{task.status}</span>
        </span>
        <span className="title">{task.title}</span>
      </button>
      <ul className="live-task-team">
        {task.participants.map((p) => {
          const t = state.trajectories.find((x) => x.name === p.name)!;
          const doing = activity(state, t, now);
          return (
            <li key={p.name} style={agentStyle(state, p.name)}>
              <Mark state={state} name={p.name} size="xs" ring={doing.ring} needs={doing.needs} />
              <b>{p.name}</b>
              <span>{doing.word}</span>
            </li>
          );
        })}
        {!task.participants.length && <li>no one</li>}
      </ul>
      <p className="live-task-f">
        {asks.length > 0 && (
          <button className="link asks-you" onClick={() => openNeeds(`request:${asks[0]!.id}`)}>
            {plural(asks.length, "request")} to you
          </button>
        )}
        <TaskDecisions state={state} task={task.id} />
        {choose.length > 0 && (
          <button
            className="link asks-you"
            onClick={() => openNeeds(`choice:${choose[0]!.path}@${choose[0]!.revision}`)}
          >
            {plural(choose.length, "choice")} open
          </button>
        )}
        {views?.map((v) => (
          <button key={v.path} className="link live-task-view" onClick={() => open(`view:${v.path}`)}>
            {viewTitle(v.path)}
          </button>
        ))}
      </p>
    </article>
  );
}

// The entry each agent came from: the spawn call in its starter's record, or the fork point in its parent's.
const CAME_FROM = `SELECT t.name, e.seq, e.id FROM trajectories t JOIN entries e ON e.trajectory_id = coalesce(t.parent_id, t.started_by)
  WHERE (t.parent_id IS NOT NULL AND e.seq = t.parent_seq) OR (t.parent_id IS NULL AND e.role = 'assistant' AND EXISTS (
    SELECT 1 FROM json_each(e.entry, '$.message.content') b WHERE json_extract(b.value, '$.type') = 'toolCall'
      AND json_extract(b.value, '$.name') = 'spawn' AND json_extract(b.value, '$.arguments.name') = t.name))`;
type CameFrom = Map<string, { seq: number; id: string }>;

// One row of the origin tree: the agent, then the edge it came by as a printed fact; the agents it started or forked
// hang under it on hairline elbows.
function Origin({ state, from: came, t }: { state: HostState; from: CameFrom; t: TrajectoryInfo }) {
  const { open } = useView();
  const now = useNow();
  const doing = activity(state, t, now);
  const by = t.parent ?? t.started_by;
  const at = came.get(t.name);
  const children = state.trajectories.filter((c) => c.parent === t.name || (!c.parent && c.started_by === t.name));
  return (
    <li style={agentStyle(state, t.name)} data-name={t.name}>
      <div className="origin">
        <button className="node" onClick={() => open(`agent:${t.name}`)}>
          <Mark state={state} name={t.name} size="sm" ring={doing.ring} needs={doing.needs} />
          <b>{t.name}</b>
          <span className={doing.needs && t.state !== "running" ? "attn-fact" : doing.failed ? "fail-fact" : ""}>
            {doing.word}
          </span>
        </button>
        <span className="came-by">
          {!by ? (
            lineage(state, t)
          ) : (
            <>
              {t.parent ? "forked from" : "started by"} {by}
              {at && (
                <>
                  {" at "}
                  <button className="link" onClick={() => open(`entry:${by}/${at.id}`)}>
                    #{at.seq}
                  </button>
                </>
              )}
            </>
          )}
        </span>
      </div>
      {children.length > 0 && (
        <ol>
          {children.map((child) => (
            <Origin key={child.name} state={state} from={came} t={child} />
          ))}
        </ol>
      )}
    </li>
  );
}

// Consecutive joins and leaves fold into one printed line; every other message keeps its row.
const MEMBERSHIP = /^\S+ (joined|left)\.$/;
type MessageRun = [TaskMessage, ...TaskMessage[]];
const membership = (m: TaskMessage) => m.kind === "notice" && MEMBERSHIP.test(m.body);

function Folded({ state, notices }: { state: HostState; notices: MessageRun }) {
  const part = (word: string) => {
    const list = notices.filter((m) => m.body.endsWith(`${word}.`));
    return (
      list.length > 0 && (
        <span className="who" title={list.map((m) => m.sender).join(", ")}>
          <b>{list.length}</b> {word}
          {list.map((m) => m.sender && <Mark key={m.id} state={state} name={m.sender} size="xs" />)}
        </span>
      )
    );
  };
  return (
    <p className="live-joins">
      <span className="ids">
        {notices.length > 1 ? `m${notices[0].id}–m${notices.at(-1)!.id}` : `m${notices[0].id}`}
      </span>
      {part("joined")}
      {part("left")}
    </p>
  );
}

function messageRuns(
  messages: TaskMessage[],
  props: { between?: string[] | undefined; from?: string | undefined; last?: number | undefined },
) {
  const set = props.between && new Set(props.between);
  const kept = messages.filter(
    (m) =>
      (!props.from || m.sender === props.from) &&
      (!set || (m.sender && set.has(m.sender) && m.audience.some((a) => a.name !== m.sender && set.has(a.name)))),
  );
  const shown = props.last ? kept.slice(-props.last) : kept;
  const runs: MessageRun[] = [];
  for (const m of shown) {
    const notice = membership(m);
    const run = runs.at(-1);
    if (run && notice === membership(run[0])) run.push(m);
    else runs.push([m]);
  }
  return runs;
}

type RosterRows = ReturnType<typeof roster>;
type AgentSelector = { names?: string[] | "all" | undefined; startedBy?: string | undefined };
function agentSelected(state: HostState, dir: string, props: AgentSelector) {
  const named = among(state, dir, props.names ?? (props.startedBy ? [] : undefined));
  return (t: TrajectoryInfo) => named(t.name) || (props.startedBy !== undefined && t.started_by === props.startedBy);
}

function usePlacement(props: { filter?: Standing | "all" | undefined; group?: string | undefined }, now: number) {
  const filter = props.filter === "all" ? undefined : props.filter;
  // Where an agent stands is fixed when the human arrives or changes the grouping or the filter, so a mark stays
  // where it is while its ring and word change; a group's head counts the agents in that state now.
  const placed = useRef({ key: "", at: new Map<string, Standing>() });
  if (placed.current.key !== `${props.group} ${filter}`)
    placed.current = { key: `${props.group} ${filter}`, at: new Map() };
  const at = placed.current.at;
  const placedAt = (state: HostState, t: TrajectoryInfo) =>
    at.get(t.name) ?? at.set(t.name, standing(state, t, now)).get(t.name)!;
  return { filter, placedAt };
}

function agentGroups(
  state: HostState,
  group: "state" | "origin" | "task" | undefined,
  list: RosterRows,
  mine: RosterRows,
  placedAt: (t: TrajectoryInfo) => Standing,
  now: number,
) {
  return group === "state"
    ? (Object.keys(STANDINGS) as Standing[]).map((s) => ({
        key: s,
        title: STANDINGS[s][0],
        list: list.filter(({ t }) => placedAt(t) === s),
        members: mine.filter(({ t }) => standing(state, t, now) === s),
      }))
    : group === "origin"
      ? [...new Set(list.map(({ t }) => (topOf(state, t) ?? t).name))].map((top) => ({
          key: top,
          title: (
            <>
              <Mark state={state} name={top} size="xs" />
              {top}
            </>
          ),
          list: list.filter(({ t }) => (topOf(state, t) ?? t).name === top),
          members: list.filter(({ t }) => (topOf(state, t) ?? t).name === top),
        }))
      : group === "task"
        ? [...new Set(list.map(({ t }) => focusOf(state, t.name)))].map((task) => ({
            key: String(task?.id ?? "none"),
            title: task ? `task ${task.id} · ${task.title}` : "on no task",
            list: list.filter(({ t }) => focusOf(state, t.name) === task),
            members: list.filter(({ t }) => focusOf(state, t.name) === task),
          }))
        : [{ key: "", title: "", list, members: list }];
}

export const live: Renderers<typeof schemas> = {
  Agent: ({ props }) => {
    const { live, open } = useView();
    const t = live.state?.trajectories.find((x) => x.name === props.name);
    if (!live.state) return reading;
    return t ? (
      <Desk state={live.state} t={t} tail={props.tail} press={(name) => open(`agent:${name}`)} />
    ) : (
      <None>No agent named {props.name}.</None>
    );
  },
  Agents: ({ props, bindings }) => {
    const { live, dir, open } = useView();
    const [selected, select] = useBoundProp<string | undefined>(props.selected, bindings?.selected);
    const now = useNow();
    const state = live.state;
    const { filter, placedAt: place } = usePlacement(props, now);
    if (!state) return reading;
    const placedAt = (t: TrajectoryInfo) => place(state, t);
    const includes = agentSelected(state, dir, props);
    const mine = roster(state).filter(({ t }) => includes(t));
    const list = mine.filter(({ t }) => !filter || placedAt(t) === filter);
    const groups = agentGroups(state, props.group, list, mine, placedAt, now);
    const press = bindings?.selected ? select : (name: string) => open(`agent:${name}`);
    const density = props.density ?? "rows";
    return (
      <div className="live-agents" data-density={density}>
        {missing(state, props.names).map((name) => (
          <None key={name}>No agent named {name}.</None>
        ))}
        {!list.length && (
          <None>
            {filter
              ? `No agent ${STANDINGS[filter][0]}.`
              : props.startedBy
                ? `${props.startedBy} has started no agents.`
                : "No agents."}
          </None>
        )}
        {groups.map(
          (group) =>
            group.list.length > 0 && (
              <section key={group.key} className="live-group" data-group={group.key || undefined}>
                {(props.group || density === "marks") && (
                  <Rollup
                    state={state}
                    title={group.title}
                    list={group.members}
                    now={now}
                    standings={props.group !== "state"}
                  />
                )}
                {density === "desks" ? (
                  <div className="live-desks">
                    {group.list.map(({ t }) => (
                      <Desk key={t.name} state={state} t={t} tail press={press} selected={selected} />
                    ))}
                  </div>
                ) : density === "marks" ? (
                  <Marks state={state} list={group.list} press={press} selected={selected} />
                ) : (
                  <Roster state={state} list={group.list} press={press} selected={selected} />
                )}
              </section>
            ),
        )}
      </div>
    );
  },
  Entry: ({ props }) => {
    const [, agent, id] = /^entry:([^/]+)\/(.+)$/.exec(props.ref)!;
    return (
      <Excerpt
        name={agent!}
        choose={(items) => {
          const found = items.filter((item) => item.entries.some((e) => e.entry.id === id));
          return found.length ? found : `No entry ${id} in ${agent}'s record.`;
        }}
      />
    );
  },
  Conversation: ({ props }) => (
    <Excerpt
      name={props.agent}
      choose={(items) => {
        const at = props.from ? items.findIndex((item) => item.entries.some((e) => e.entry.id === props.from)) : 0;
        if (at < 0) return `No entry ${props.from} in ${props.agent}'s record.`;
        const from = items.slice(at);
        return props.last ? from.slice(-props.last) : from;
      }}
    />
  ),
  Messages: ({ props }) => {
    const { live, dir } = useView();
    const task = live.state && taskOf(live.state, dir);
    const messages = useLive(
      task ? () => live.read.taskMessages(task.id).catch(() => []) : null,
      `messages ${task?.id}`,
    );
    const state = live.state;
    if (!state) return reading;
    if (!task) return <None>Not on a task.</None>;
    if (!messages) return reading;
    const runs = messageRuns(messages, props);
    if (!runs.length) return <None>No messages yet.</None>;
    return (
      <div className="live-thread">
        {runs.map((run) =>
          membership(run[0]) ? (
            <Folded key={run[0].id} state={state} notices={run} />
          ) : (
            <Thread key={run[0].id} messages={run} state={state} />
          ),
        )}
      </div>
    );
  },
  Requests: ({ props }) => {
    const { live, dir, open } = useView();
    const state = live.state;
    const found = useReadAt(() => live.read.sql(OPEN_REQUESTS), "requests", state && messaged(state));
    if (!state || !found) return reading;
    if ("error" in found) return <p className="view-error">Requests: {found.error}</p>;
    const named = among(state, dir, props.names);
    const asked = found.rows
      .map(([id, from, to, body, at, author, name, responder]) => ({
        asker: namedViewer()
          ? humanAuthor({ person_id: author as string | null, person_name: name as string | null })
          : "you",
        recipient: responder ? recipientLabel(personAddress(String(responder))) : namedViewer() ? "Anyone" : "you",
        mine: to === null && forMe(responder as string | null),
        id: Number(id),
        from: from as string | null,
        to: to as string | null,
        body: String(body),
        at: String(at),
      }))
      .filter(({ from, to }) => (from !== null && named(from)) || (to !== null && named(to)));
    const decisions = namedDecisions(state, dir, props.names);
    if (!asked.length && !decisions.length) return <None>No open requests.</None>;
    // The entry in which the asker sent it; the record of whom it reached when the human asked.
    async function sent(id: number, from: string | null, to: string) {
      if (from === null) return open(`agent:${to}`);
      const call = await live.read.sql(
        `SELECT k.call_entry_id FROM tool_calls k JOIN trajectories t ON t.id = k.trajectory_id WHERE t.name = ${quoted(from)} AND k.name = 'send' AND k.result LIKE '%Accepted message ${id} %' ORDER BY k.call_seq DESC LIMIT 1`,
      );
      const entry = "rows" in call ? call.rows[0]?.[0] : undefined;
      open(
        (typeof entry === "string" || typeof entry === "number") && entry ? `entry:${from}/${entry}` : `agent:${from}`,
      );
    }
    return (
      <ul className="live-requests">
        {decisions.map((need) => (
          <StructuredRequestRow key={need.key} state={state} need={need} />
        ))}
        {asked.map(({ id, from, to, body, at, asker, recipient, mine }) => (
          <li key={id}>
            <button
              className="live-request"
              data-to={to ?? "human"}
              title={body}
              onClick={() => (mine ? openNeeds(`request:${id}`) : sent(id, from, to ?? from!))}
            >
              <span className="who">
                {from ? <Mark state={state} name={from} size="xs" /> : <HumanMark size="xs" />}
                <b>{from ?? asker}</b>
                <span>asks</span>
                <b className={mine ? "attn-fact" : ""}>{to ?? recipient}</b>
                <span className="when">
                  <When at={at} /> · request {id}
                </span>
              </span>
              <span className="line">{body}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  },
  Commands: ({ props }) => {
    const { live, dir } = useView();
    const now = useNow();
    const state = live.state;
    if (!state) return reading;
    const named = among(state, dir, props.names);
    const list = state.commands.filter((c) => named(c.trajectory));
    return (
      <div className="live-commands">
        {list.map((c) => (
          <CommandRow key={c.id} state={state} c={c} now={now} />
        ))}
        {!list.length && <None>Nothing runs.</None>}
      </div>
    );
  },
  Terminal: ({ props }) => {
    const { live } = useView();
    if (!live.state) return reading;
    const t = live.state.terminals.find((x) => x.id === props.id || x.id.startsWith(props.id));
    return t ? <Screen key={t.id} id={t.id} /> : <None>No live terminal {props.id}.</None>;
  },
  Usage: ({ props }) => <UsageView names={props.names} />,
  Score: ({ props }) => {
    const { live, dir } = useView();
    const state = live.state;
    if (!state) return reading;
    const names = state.trajectories.filter(agentSelected(state, dir, props)).map((t) => t.name);
    return names.length ? <Score state={state} names={names} /> : <None>No agents.</None>;
  },
  Task: ({ props }) => {
    const { live, dir } = useView();
    if (!live.state) return reading;
    const task = props.id === undefined ? taskOf(live.state, dir) : live.state.tasks.find((t) => t.id === props.id);
    return task ? <TaskCard state={live.state} task={task} /> : <None>No task {props.id ?? "for this view"}.</None>;
  },
  Tasks: ({ props }) => {
    const { live, dir } = useView();
    const state = live.state;
    if (!state) return reading;
    const mine = taskOf(state, dir);
    const list = props.ids
      ? state.tasks.filter((t) => props.ids!.includes(t.id))
      : state.tasks.filter((t) => mine && t.parent_id === mine.id);
    return list.length ? (
      <div className="live-tasks">
        {list.map((task) => (
          <TaskCard key={task.id} state={state} task={task} />
        ))}
      </div>
    ) : (
      <None>{props.ids ? `No task ${props.ids.join(", ")}.` : "No tasks under this one."}</None>
    );
  },
  Lineage: ({ props }) => {
    const { live } = useView();
    const state = live.state;
    // Where an agent came from never changes, so the read waits for a new agent.
    const found = useReadAt(() => live.read.sql(CAME_FROM), "lineage", state?.trajectories.length);
    if (!state) return reading;
    const root = state.trajectories.find((t) => t.name === props.root);
    if (!root) return <None>No agent named {props.root}.</None>;
    const came: CameFrom = new Map(
      found && "rows" in found
        ? found.rows.map(([name, seq, id]) => [String(name), { seq: Number(seq), id: String(id) }])
        : [],
    );
    return (
      <ol className="live-lineage">
        <Origin state={state} from={came} t={root} />
      </ol>
    );
  },
};
