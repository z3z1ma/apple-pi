// The floor: one desk per trajectory in creation order. Host facts are printed on the desk's frame; the agent's
// latest sentence and its streaming text are drawn as claims.
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import type { BashDetails, HostState, TrajectoryInfo } from "./api.ts";
import { useContext } from "react";
import { activity, contextOf, dollars, elapsed, focusOf, Live, tokens, useNow } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { roster } from "./rail.tsx";
import { go, paths } from "./route.ts";
import { controlLabel } from "./terminal.tsx";
import "./floor.css";

export const lastSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).at(-1) ?? "";

export const streamingText = (event: AgentSessionEvent | null | undefined) =>
  event?.type === "message_update"
    ? ((event.message as any).content as any[])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n\n")
    : "";

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

// The tail of a stream: only the end is visible in a fixed frame, so new lines never move the frame.
function Tail({ text, error = false }: { text: string; error?: boolean }) {
  return <pre className={error ? "err" : ""}>{text.replace(/\n$/, "")}</pre>;
}

function LiveObject({ state, t, partial, now }: { state: HostState; t: TrajectoryInfo; partial?: AgentSessionEvent | null; now: number }) {
  const doing = activity(state, t, now);
  const streamed = streamingText(partial);
  const bash = partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  const terminal = state.terminals.find((term) => term.opened_by === t.name || term.controller === t.name);
  if (streamed)
    return (
      <div className="live-stream">
        <p className="prose">
          {streamed}
          <span className="caret" />
        </p>
      </div>
    );
  if (doing.foreground?.state === "running")
    return (
      <div className="live-cmd">
        <p className="line">
          <span className="dot run" />
          Running <code>{doing.foreground.command}</code> · {elapsed(doing.foreground.started_at ?? doing.foreground.queued_at, now)} · load {doing.foreground.load}
        </p>
        {bash && (
          <div className="rail-out tail">
            {bash.stdout && <Tail text={bash.stdout} />}
            {bash.stderr && <Tail text={bash.stderr} error />}
          </div>
        )}
      </div>
    );
  if (doing.foreground?.state === "queued")
    return (
      <p className="waits queued-fact">
        Waits for Bash budget: <code>{doing.foreground.command}</code> needs load {doing.foreground.load}; {Math.max(0, state.bash.total - state.bash.reserved)} of {state.bash.total} free,{" "}
        {state.bash.queued} queued.
      </p>
    );
  return (
    <>
      {doing.request && (
        <button className="asks claim" onClick={() => go(paths.trajectory(t.name))}>
          <span className="label">asks you · request {doing.request.id}</span>
          <span className="prose">{doing.request.body}</span>
        </button>
      )}
      {doing.watcher && (
        <p className="waits">
          Waits for a stdout line from command {doing.watcher.id}: <code>{doing.watcher.command}</code>
        </p>
      )}
      {terminal && (
        <button className="term-fact" onClick={() => go(paths.terminal(terminal.id))}>
          <span>
            terminal {terminal.id.slice(0, 8)} · {controlLabel(terminal)}
          </span>
          {terminal.private_requested && !terminal.private && <span className="private">asks you for a private step: {terminal.private_requested.reason}</span>}
        </button>
      )}
    </>
  );
}

function Desk({ state, t, partial, now }: { state: HostState; t: TrajectoryInfo; partial?: AgentSessionEvent | null; now: number }) {
  const doing = activity(state, t, now);
  const focus = focusOf(state, t.name);
  const context = t.inference ? contextOf(t.inference.readings) : null;
  const word = doing.ring === "inferring" ? "inferring" : doing.foreground?.state === "running" ? "bash" : doing.foreground ? "waiting" : t.state;
  const since = doing.inference ? elapsed(doing.inference.created_at, now) : doing.foreground ? elapsed(doing.foreground.started_at ?? doing.foreground.queued_at, now) : t.last_entry_at && t.state === "idle" ? `settled ${time(t.last_entry_at)}` : null;
  const said = t.last_text && lastSentence(t.last_text);
  const live = useContext(Live);
  return (
    <article className="desk" style={agentStyle(t.id)} data-name={t.name}>
      <button className="desk-h" onClick={() => go(paths.trajectory(t.name))}>
        <Mark state={state} name={t.name} size="lg" ring={doing.ring} needs={doing.needs} />
        <span className="titles">
          <span className="nm">
            {t.name}
            <span className="lin">{t.parent ? `⑂ ${t.parent} #${t.parent_seq}` : `started by ${t.started_by ?? "you"}`}</span>
          </span>
          <span className="fact-line">
            <b>{word}</b>
            {t.inference && <span>inference {t.inference.id}</span>}
            {since && <span>{since}</span>}
          </span>
        </span>
      </button>
      <p className="says">{said && <span className="prose">{said}</span>}</p>
      <div className="desk-b">
        <LiveObject state={state} t={t} partial={partial} now={now} />
      </div>
      <footer className="desk-f">
        <span className="focus" title={focus?.goal}>
          {focus ? (
            <>
              focus <b>{focus.goal}</b>
            </>
          ) : (
            "no focus task"
          )}
        </span>
        <span>
          {(t.model ?? state.model).split("/").pop()} · effort {t.effort ?? "default"}
        </span>
        {context && (
          <span className="ctx" title="The host's estimate of the context its last inference sent">
            ctx ≈ <span className="bar"><i style={{ width: `${Math.min(100, (context.used / context.window) * 100)}%` }} /></span>
            {tokens(context.used)} / {tokens(context.window)}
          </span>
        )}
        <span>{dollars(t.cost)}</span>
        <button className="btn small stop" disabled={!live} aria-label={`Stop ${t.name}`} title={`Stop ${t.name}'s run and commands`} onClick={() => api.stopTrajectory(t.name)}>
          Stop
        </button>
      </footer>
    </article>
  );
}

export function Floor({ state, partials }: { state: HostState; partials: Record<string, AgentSessionEvent | null> }) {
  const now = useNow();
  const order = roster(state.trajectories);
  return (
    <section className="floor-view">
      <header className="viewhead">
        <div className="titles">
          <h1>Floor</h1>
          <p className="fact-line">
            <span>
              <b>{state.trajectories.length}</b> trajectories
            </span>
            <span>
              <b>{state.trajectories.filter((t) => t.state === "running").length}</b> running
            </span>
            <span>
              <b>{state.tasks.filter((task) => task.status !== "closed").length}</b> open tasks
            </span>
            <span>
              <b>{state.commands.length}</b> commands
            </span>
          </p>
        </div>
      </header>
      <div className="narrow-roster">
        {order.map(({ t }) => {
          const doing = activity(state, t, now);
          return (
            <button key={t.name} onClick={() => go(paths.trajectory(t.name))}>
              <Mark state={state} name={t.name} ring={doing.ring} needs={doing.needs} />
              {t.name}
            </button>
          );
        })}
      </div>
      <div className="floor">
        {order.map(({ t }) => (
          <Desk key={t.name} state={state} t={t} partial={partials[t.name]} now={now} />
        ))}
      </div>
    </section>
  );
}
