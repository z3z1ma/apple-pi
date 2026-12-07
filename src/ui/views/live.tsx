import type { CSSProperties, ReactNode } from "react";
import type { live as schemas } from "../../instruments/components/live.ts";
import { clock, type BashDetails, type Command, type HostState, type TaskInfo, type Timeline, type TrajectoryInfo } from "../api.ts";
import { openNeeds } from "../attention.ts";
import { activity, age, contextOf, dollars, elapsed, origin, tokens, useNow } from "../facts.ts";
import { streamingText, Tail } from "../floor.tsx";
import { agentStyle, Mark } from "../marks.tsx";
import { roster } from "../rail.tsx";
import { go, paths } from "../route.ts";
import { Messages as Thread } from "../tasks.tsx";
import { terminalFacts, usePublicScreen } from "../terminal.tsx";
import { Author, itemsOf, ItemBody, kindOf, outcomeOf, setupEntry, type Context, type Outcome } from "../trajectory.tsx";
import { Words } from "../words.tsx";
import { useLive, useView } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

type Item = ReturnType<typeof itemsOf>[number];

const None = ({ children }: { children: ReactNode }) => <p className="live-none">{children}</p>;
const reading = <None>reading the workspace</None>;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const taskOf = (state: HostState, dir: string) => state.tasks.find((task) => task.dir === dir);
const team = (state: HostState, dir: string) => taskOf(state, dir)?.participants.map((p) => p.name) ?? [];
const inOrder = (state: HostState, keep: (t: TrajectoryInfo) => boolean) => roster(state.trajectories).map(({ t }) => t).filter(keep);
const missing = (state: HostState, names: string[] = []) => names.filter((name) => !state.trajectories.some((t) => t.name === name));

function StateWords({ state, t, now }: { state: HostState; t: TrajectoryInfo; now: number }) {
  const doing = activity(state, t, now);
  return (
    <span className="state">
      <b className={doing.needs && t.state !== "running" ? "attn-fact" : doing.failed ? "fail-fact" : ""}>{doing.word}</b>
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
        <span className="bar">{context && <i style={{ width: `${Math.min(100, (context.used / context.window) * 100)}%` }} />}</span>
        {context ? tokens(context.used) : "—"}
      </span>
      <span className="spend">{dollars(t.cost)}</span>
    </>
  );
}

const lineage = (state: HostState, t: TrajectoryInfo) => (t.parent ? `⑂ ${t.parent} #${t.parent_seq}` : origin(state, t));

function Desk({ state, t, tail }: { state: HostState; t: TrajectoryInfo; tail?: boolean }) {
  const { live, open } = useView();
  const now = useNow();
  const doing = activity(state, t, now);
  return (
    <article className={`live-desk${tail ? " tailed" : ""}`} style={agentStyle(state, t.name)} data-name={t.name}>
      <button className="live-desk-h" onClick={() => open(`agent:${t.name}`)}>
        <Mark state={state} name={t.name} ring={doing.ring} needs={doing.needs} />
        <span className="nm">
          {t.name}
          <span className="lin">{lineage(state, t)}</span>
        </span>
        <StateWords state={state} t={t} now={now} />
      </button>
      {tail && (
        <div className="live-desk-b">
          <Tail t={t} partial={live.partials[t.name]} running={doing.foreground?.state === "running"} />
        </div>
      )}
      <p className="live-desk-f">
        <Readings state={state} t={t} />
      </p>
    </article>
  );
}

function Roster({ state, list }: { state: HostState; list: TrajectoryInfo[] }) {
  const { open } = useView();
  const now = useNow();
  return (
    <div className="live-roster" role="list">
      {list.map((t) => {
        const doing = activity(state, t, now);
        return (
          <button key={t.name} role="listitem" className="live-row" style={agentStyle(state, t.name)} data-name={t.name} onClick={() => open(`agent:${t.name}`)}>
            <Mark state={state} name={t.name} size="sm" ring={doing.ring} needs={doing.needs} />
            <span className="nm">{t.name}</span>
            <StateWords state={state} t={t} now={now} />
            <Readings state={state} t={t} />
          </button>
        );
      })}
    </div>
  );
}

// An inherited entry belongs to the agent it was recorded in: up the fork chain while its seq is at or before the cut.
function ownerAt(state: HostState, name: string, seq: number) {
  let t = state.trajectories.find((x) => x.name === name);
  while (t?.parent && t.parent_seq !== null && seq <= t.parent_seq) t = state.trajectories.find((x) => x.name === t!.parent);
  return t?.name ?? name;
}

// Part of an agent's record, drawn by the record's own pieces; streaming text follows when the part reaches the end.
function Excerpt({ name, choose }: { name: string; choose: (items: Item[]) => Item[] | string }) {
  const { live } = useView();
  const state = live.state;
  const known = Boolean(state?.trajectories.some((t) => t.name === name));
  const entries = useLive(known ? () => live.read.entries(name).catch(() => []) : null, name);
  const records = useLive(known ? () => live.read.commands(name).catch(() => []) : null, name);
  if (!state) return reading;
  if (!known) return <None>No agent named {name}.</None>;
  if (!entries) return reading;
  const items = itemsOf(entries.filter(({ entry }) => !setupEntry(entry)));
  const outcomes = new Map<string, Outcome>();
  for (const item of items) for (const stored of item.entries.slice(1)) if (stored.entry.type === "message") outcomes.set((stored.entry.message as any).toolCallId, outcomeOf(stored));
  const ctx: Context = { name, state, records: records ?? [], outcomes, partial: live.partials[name] ?? null, scripts: () => null, selecting: { selection: null, select() {} } };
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
              <span>{clock(first.entry.timestamp)}</span>
              {kindOf(item, ctx.records).split(" · ").map((part) => (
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
      {!shown.length && !streaming && <None>{name} has no entries yet.</None>}
    </div>
  );
}

function CommandRow({ state, c, now }: { state: HostState; c: Command; now: number }) {
  const { live, open } = useView();
  const partial = live.partials[c.trajectory];
  const output = !c.background && c.state === "running" && partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  async function press() {
    const found = await live.read.sql(`SELECT k.call_entry_id FROM commands c JOIN tool_calls k ON k.trajectory_id = c.trajectory_id AND k.call_id = c.call_id WHERE c.id = ${Number(c.id)}`);
    const entry = "rows" in found ? found.rows[0]?.[0] : undefined;
    open(entry ? `entry:${c.trajectory}/${entry}` : `agent:${c.trajectory}`);
  }
  return (
    <article className="live-command" data-state={c.state} style={agentStyle(state, c.trajectory)}>
      <button className="live-command-h" onClick={press}>
        <span className={`dot${c.state === "running" ? " run" : ""}`} />
        <Mark state={state} name={c.trajectory} size="xs" />
        <b>{c.trajectory}</b>
        <span className="word">{c.state === "queued" ? "waits for Bash" : c.background ? "runs in the background" : "running"}</span>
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

function Screen({ id }: { id: string }) {
  const { live } = useView();
  const info = live.state?.terminals.find((t) => t.id === id);
  const screen = usePublicScreen(id);
  return (
    <figure className="live-terminal" data-private={info?.private || undefined}>
      <figcaption>
        <span className="label">terminal</span>
        <b>{id.slice(0, 8)}</b>
        <span>
          {screen.cols}×{screen.rows}
        </span>
        <span className="facts">{info ? terminalFacts(info) : "not live"}</span>
        <button className="btn small" onClick={() => go(paths.terminal(id))}>
          Open terminal page
        </button>
      </figcaption>
      <div className="live-screen-frame">
        <pre className="live-screen" style={{ "--cols": screen.cols, "--rows": screen.rows } as CSSProperties}>
          {screen.lines.join("\n")}
        </pre>
        {info?.private && <p className="live-private">Private input in the human's view. This screen stays as it was when the step began; nothing typed or shown since reaches it.</p>}
      </div>
    </figure>
  );
}

const USAGE = `SELECT t.name, json_extract(e.entry, '$.timestamp') AS at, json_extract(e.entry, '$.message.model') AS model,
  coalesce(json_extract(e.entry, '$.message.usage.input'), 0) AS input,
  coalesce(json_extract(e.entry, '$.message.usage.cacheRead'), 0) + coalesce(json_extract(e.entry, '$.message.usage.cacheWrite'), 0) AS cache,
  coalesce(json_extract(e.entry, '$.message.usage.output'), 0) AS output, coalesce(json_extract(e.entry, '$.message.usage.cost.total'), 0) AS cost
  FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE e.role = 'assistant' ORDER BY at`;

type Sum = { input: number; cache: number; output: number; cost: number; responses: number };
const add = (sum: Sum | undefined, row: Omit<Sum, "responses">): Sum => ({
  input: (sum?.input ?? 0) + row.input,
  cache: (sum?.cache ?? 0) + row.cache,
  output: (sum?.output ?? 0) + row.output,
  cost: (sum?.cost ?? 0) + row.cost,
  responses: (sum?.responses ?? 0) + 1,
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
function Over({ state, rows, measure }: { state: HostState; rows: { name: string; at: number; value: number }[]; measure: (n: number) => string }) {
  const start = rows[0].at;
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
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-label={`running totals per agent, up to ${measure(top)}`}>
        {[...lines].map(([name, points]) => (
          <polyline
            key={name}
            style={agentStyle(state, name)}
            points={[...points.slice(1), `100,${totals.get(name)}`]
              .map((p) => p.split(",").map(Number))
              .map(([x, y]) => `${x},${40 - (y / top) * 38}`)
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

function UsageView({ names }: { names?: string[] }) {
  const { live } = useView();
  const result = useLive(() => live.read.sql(USAGE), "usage");
  const state = live.state;
  if (!state || !result) return reading;
  if ("error" in result) return <p className="view-error">Usage: {result.error}</p>;
  const keep = names && new Set(names);
  const rows = result.rows
    .map(([name, at, model, input, cache, output, cost]) => ({ name: String(name), at: Date.parse(String(at)), model: String(model), input: Number(input), cache: Number(cache), output: Number(output), cost: Number(cost) }))
    .filter((row) => !keep || keep.has(row.name));
  if (!rows.length) return <None>No replies recorded yet.</None>;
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
      <p className="label">{spent ? "spend" : "tokens out"} over the session</p>
      <Over state={state} rows={rows.map((row) => ({ name: row.name, at: row.at, value: spent ? row.cost : row.output }))} measure={spent ? dollars : tokens} />
      <SumRows label="agent" sums={agents} state={state} />
      <SumRows label="model" sums={models} />
    </section>
  );
}

function TaskCard({ state, task }: { state: HostState; task: TaskInfo }) {
  const { live, open } = useView();
  const now = useNow();
  const views = useLive(() => live.read.instruments(task.id).catch(() => []), `views ${task.id}`);
  const choices = useLive(() => live.read.openChoices().catch(() => []), "choices");
  const asks = state.requests.filter((r) => r.task_id === task.id);
  const choose = choices?.filter((c) => c.task === task.id) ?? [];
  return (
    <article className="live-task" data-status={task.status}>
      <button className="live-task-h" onClick={() => open(`task:${task.id}`)}>
        <span className="facts">
          <span className="label">task {task.id}</span>
          <span className="status">{task.status}</span>
        </span>
        <span className="goal">{task.goal}</span>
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
        {!task.participants.length && <li>no one is on it</li>}
      </ul>
      <p className="live-task-f">
        {asks.length > 0 && (
          <button className="link asks-you" onClick={() => openNeeds(`request:${asks[0].id}`)}>
            {plural(asks.length, "request")} to you
          </button>
        )}
        {choose.length > 0 && (
          <button className="link asks-you" onClick={() => openNeeds(`choice:${choose[0].path}@${choose[0].revision}`)}>
            {plural(choose.length, "choice")} open
          </button>
        )}
        {views?.map((v) => (
          <button key={v.path} className="link" onClick={() => open(`view:${v.path}`)}>
            {v.name}
          </button>
        ))}
      </p>
    </article>
  );
}

// One agent in the origin tree, the edge it came by, and the agents it started or forked under it.
function Origin({ state, read, t, root }: { state: HostState; read: Timeline | null; t: TrajectoryInfo; root?: boolean }) {
  const { open } = useView();
  const now = useNow();
  const doing = activity(state, t, now);
  const from = t.parent ?? t.started_by;
  const seq = t.parent ? t.parent_seq : (read?.trajectories.find((x) => x.name === t.name)?.start_seq ?? null);
  const fromId = read?.trajectories.find((x) => x.name === from)?.id;
  const entry = seq !== null ? read?.entries.find((e) => e.trajectory_id === fromId && e.seq === seq)?.id : undefined;
  const children = state.trajectories.filter((c) => c.parent === t.name || (!c.parent && c.started_by === t.name));
  return (
    <li style={agentStyle(state, t.name)} data-name={t.name}>
      <div className="origin">
        <button className="node" onClick={() => open(`agent:${t.name}`)}>
          <Mark state={state} name={t.name} size="sm" ring={doing.ring} needs={doing.needs} />
          <b>{t.name}</b>
          <span>{doing.word}</span>
        </button>
        <span className="came-by">
          {root || !from ? (
            lineage(state, t)
          ) : (
            <>
              {t.parent ? "forked from" : "started by"} {from}
              {seq !== null && " at "}
              {seq !== null &&
                (entry ? (
                  <button className="link" onClick={() => open(`entry:${from}/${entry}`)}>
                    #{seq}
                  </button>
                ) : (
                  `#${seq}`
                ))}
            </>
          )}
        </span>
      </div>
      {children.length > 0 && (
        <ol>
          {children.map((child) => (
            <Origin key={child.name} state={state} read={read} t={child} />
          ))}
        </ol>
      )}
    </li>
  );
}

export const live: Renderers<typeof schemas> = {
  Agent: ({ props }) => {
    const { live } = useView();
    const t = live.state?.trajectories.find((x) => x.name === props.name);
    if (!live.state) return reading;
    return t ? <Desk state={live.state} t={t} tail={props.tail} /> : <None>No agent named {props.name}.</None>;
  },
  Agents: ({ props }) => {
    const { live, dir } = useView();
    const state = live.state;
    if (!state) return reading;
    const names = new Set(props.names ?? (props.startedBy ? [] : team(state, dir)));
    const list = inOrder(state, (t) => names.has(t.name) || (props.startedBy !== undefined && t.started_by === props.startedBy));
    return (
      <div className="live-agents">
        {missing(state, props.names).map((name) => (
          <None key={name}>No agent named {name}.</None>
        ))}
        {!list.length && <None>{props.startedBy ? `${props.startedBy} has started no agents.` : "No agents."}</None>}
        {props.desks ? (
          <div className="live-desks">
            {list.map((t) => (
              <Desk key={t.name} state={state} t={t} tail />
            ))}
          </div>
        ) : (
          list.length > 0 && <Roster state={state} list={list} />
        )}
      </div>
    );
  },
  Entry: ({ props }) => {
    const [, agent, id] = /^entry:([^/]+)\/(.+)$/.exec(props.ref)!;
    return (
      <Excerpt
        name={agent}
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
    const messages = useLive(task ? () => live.read.taskMessages(task.id).catch(() => []) : null, `messages ${task?.id}`);
    if (!live.state) return reading;
    if (!task) return <None>This view is not on a task.</None>;
    if (!messages) return reading;
    const set = props.between && new Set(props.between);
    const shown = set ? messages.filter((m) => m.sender && set.has(m.sender) && m.audience.some((a) => a.name !== m.sender && set.has(a.name))) : messages;
    if (!shown.length) return <None>{set ? `No messages between ${props.between!.join(", ")} on this task yet.` : "No messages on this task yet."}</None>;
    return (
      <div className="live-thread">
        <Thread messages={shown} state={live.state} />
      </div>
    );
  },
  Requests: ({ props }) => {
    const { live, dir, open } = useView();
    const now = useNow();
    const read = useLive(() => live.read.timeline().catch(() => null), "timeline");
    const state = live.state;
    if (!state || !read) return reading;
    const name = new Map(read.trajectories.map((t) => [t.id, t.name]));
    const set = new Set(props.names ?? team(state, dir));
    const asked = read.messages
      .filter((m) => m.is_request && !m.answered_at)
      .map((m) => ({ m, from: m.sender_id ? name.get(m.sender_id)! : null, to: m.responder_id ? name.get(m.responder_id)! : null }))
      .filter(({ from, to }) => (from !== null && set.has(from)) || (to !== null && set.has(to)));
    if (!asked.length) return <None>No open requests.</None>;
    return (
      <ul className="live-requests">
        {asked.map(({ m, from, to }) => (
          <li key={m.id}>
            <button className="live-request" data-to={to ?? "human"} onClick={() => (to === null ? openNeeds(`request:${m.id}`) : open(`agent:${from ?? to}`))}>
              <span className="who">
                {from ? <Mark state={state} name={from} size="xs" /> : <span className="you-mark" aria-hidden="true" />}
                <b>{from ?? "you"}</b>
                <span>asks</span>
                <b className={to === null ? "attn-fact" : ""}>{to ?? "you"}</b>
                <span>
                  {age(m.created_at, now)} · request {m.id}
                </span>
              </span>
              <span className="line">{m.line}</span>
              <span className="where">{to === null ? "answer in Needs You" : `open ${from ?? to}'s record`}</span>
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
    const names = props.names ?? team(state, dir);
    const list = state.commands.filter((c) => names.includes(c.trajectory));
    return (
      <div className="live-commands">
        {list.map((c) => (
          <CommandRow key={c.id} state={state} c={c} now={now} />
        ))}
        <p className="live-none">{list.length ? "Stop is on each agent's desk and record." : `Nothing runs for ${names.join(", ") || "this task"}.`}</p>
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
    const list = props.ids ? state.tasks.filter((t) => props.ids!.includes(t.id)) : state.tasks.filter((t) => mine && t.parent_id === mine.id);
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
    const read = useLive(() => live.read.timeline().catch(() => null), "timeline");
    const state = live.state;
    if (!state) return reading;
    const root = state.trajectories.find((t) => t.name === props.root);
    if (!root) return <None>No agent named {props.root}.</None>;
    return (
      <ol className="live-lineage">
        <Origin state={state} read={read ?? null} t={root} root />
      </ol>
    );
  },
};
