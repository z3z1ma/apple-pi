// The floor: one desk per trajectory in creation order. A live desk shows the work as it happens: the text as it
// streams, a command with its newest output. A waiting desk states what it waits for; a settled desk is short.
// Host facts are printed on the desk's frame; what the agent wrote is drawn.
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useContext } from "react";
import * as api from "./api.ts";
import type { BashDetails, HostState, TrajectoryInfo } from "./api.ts";
import { unread, useSeen } from "./attention.ts";
import { activity, contextOf, dollars, elapsed, focusOf, Live, tokens, useNow } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { roster } from "./rail.tsx";
import { go, paths } from "./route.ts";
import { terminalFacts } from "./terminal.tsx";
import { TimeBand } from "./timeline.tsx";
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

// One short printed word for what a trajectory is doing; the floor's head counts them.
function stateWord(doing: ReturnType<typeof activity>, t: TrajectoryInfo) {
  if (doing.foreground?.state === "queued") return "waits for Bash";
  if (doing.foreground) return "bash";
  if (doing.ring === "inferring") return "inferring";
  if (doing.needs) return "waits for you";
  if (doing.watcher) return "waits for a line";
  return t.state === "running" ? "running" : "settled";
}

// The work in progress, newest end at the bottom of a frame the desk's row gives it, so nothing moves as it grows.
function LiveWork({ state, t, partial, now }: { state: HostState; t: TrajectoryInfo; partial?: AgentSessionEvent | null; now: number }) {
  const doing = activity(state, t, now);
  const streamed = streamingText(partial);
  if (streamed)
    return (
      <div className="live-stream">
        <p className="prose">
          {streamed}
          <span className="caret" />
        </p>
      </div>
    );
  const command = doing.foreground?.state === "running" ? doing.foreground : undefined;
  const bash = partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  if (command)
    return (
      <div className="live-cmd">
        <p className="line">
          <span className="dot run" />
          <span className="verb">Running</span>
          <span>{elapsed(command.started_at ?? command.queued_at, now)}</span>
          <span>load {command.load}</span>
          <span>command {command.id}</span>
        </p>
        <code className="cmd">$ {command.command}</code>
        <pre className="tail">
          {bash?.stdout.replace(/\n$/, "")}
          {bash?.stderr && <span className="err">{bash.stderr.replace(/\n$/, "")}</span>}
        </pre>
      </div>
    );
  if (!doing.inference) return null;
  return (
    <p className="live-wait">
      <span className="dot run" />
      inference {doing.inference.id} sent {elapsed(doing.inference.created_at, now)} ago · nothing streamed yet
    </p>
  );
}

// What the desk waits for, stated from host records.
function Waiting({ state, t, now }: { state: HostState; t: TrajectoryInfo; now: number }) {
  const doing = activity(state, t, now);
  const terminal = state.terminals.find((term) => term.opened_by === t.name || term.controller === t.name);
  return (
    <>
      {doing.request && (
        <button className="asks" onClick={() => go(paths.trajectory(t.name))}>
          <span className="label">waits for you · request {doing.request.id}</span>
          <span className="prose">{doing.request.body}</span>
        </button>
      )}
      {doing.foreground?.state === "queued" && (
        <div className="waits queued-fact">
          <p>
            Waits for Bash budget: command {doing.foreground.id} needs load {doing.foreground.load}; {Math.max(0, state.bash.total - state.bash.reserved)} of {state.bash.total} free,{" "}
            {state.bash.queued} queued.
          </p>
          <code>$ {doing.foreground.command}</code>
        </div>
      )}
      {doing.watcher && (
        <div className="waits">
          <p>
            Waits for a stdout line of command {doing.watcher.id} · {elapsed(doing.watcher.started_at ?? doing.watcher.queued_at, now)}
          </p>
          <code>$ {doing.watcher.command}</code>
        </div>
      )}
      {terminal && (
        <div className={`term-fact${doing.step ? " needs" : ""}`}>
          <p>
            terminal {terminal.id.slice(0, 8)} · {terminal.cols}×{terminal.rows} · {terminalFacts(terminal)}
          </p>
          {doing.step && <p className="private">{doing.step.private_requested!.reason}</p>}
          <button className="btn small" onClick={() => go(paths.terminal(terminal.id))}>
            Open terminal {terminal.id.slice(0, 8)}
          </button>
        </div>
      )}
    </>
  );
}

function Desk({ state, t, partial, now, fresh }: { state: HostState; t: TrajectoryInfo; partial?: AgentSessionEvent | null; now: number; fresh: number }) {
  const doing = activity(state, t, now);
  const focus = focusOf(state, t.name);
  const context = t.inference ? contextOf(t.inference.readings) : null;
  const streamed = streamingText(partial);
  const live = Boolean(streamed) || doing.foreground?.state === "running" || doing.ring === "inferring";
  const word = stateWord(doing, t);
  const since = doing.inference ? elapsed(doing.inference.created_at, now) : t.last_entry_at && word === "settled" ? time(t.last_entry_at) : null;
  const said = !streamed && t.last_text ? lastSentence(t.last_text) : "";
  const reachable = useContext(Live);
  return (
    <article className="desk" style={agentStyle(t.id)} data-name={t.name} data-live={live} data-quiet={!live && !doing.needs && fresh === 0 && t.state !== "running"}>
      <button className="desk-h" onClick={() => go(paths.trajectory(t.name))}>
        <Mark state={state} name={t.name} size="lg" ring={doing.ring} needs={doing.needs} />
        <span className="titles">
          <span className="nm">
            {t.name}
            <span className="lin">{t.parent ? `⑂ ${t.parent} #${t.parent_seq}` : `started by ${t.started_by ?? "you"}`}</span>
          </span>
          <span className="fact-line">
            <b className={word === "waits for you" ? "attn-fact" : ""}>{word}</b>
            {t.inference && <span>inference {t.inference.id}</span>}
            {word !== "waits for you" && doing.request && <span className="attn-fact">asked you · request {doing.request.id}</span>}
            {since && <span>{since}</span>}
            {t.pending > 0 && <span>{t.pending} queued</span>}
          </span>
        </span>
        {fresh > 0 && <span className="fresh">{fresh} new</span>}
      </button>
      {said && (
        <p className="says">
          <span className="prose">{said}</span>
        </p>
      )}
      {live ? (
        <div className="desk-b">
          <LiveWork state={state} t={t} partial={partial} now={now} />
        </div>
      ) : (
        <div className="desk-w">
          <Waiting state={state} t={t} now={now} />
        </div>
      )}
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
        <button className="btn small stop" disabled={!reachable} aria-label={`Stop ${t.name}`} title={`Stop ${t.name}'s run and commands`} onClick={() => api.stopTrajectory(t.name)}>
          Stop
        </button>
      </footer>
    </article>
  );
}

export function Floor({ state, partials }: { state: HostState; partials: Record<string, AgentSessionEvent | null> }) {
  const now = useNow();
  const seen = useSeen();
  const order = roster(state.trajectories);
  const tally = new Map<string, number>();
  for (const { t } of order) {
    const word = stateWord(activity(state, t, now), t);
    tally.set(word, (tally.get(word) ?? 0) + 1);
  }
  return (
    <section className="floor-view">
      <header className="floor-head">
        <h1 className="label">Floor</h1>
        <p className="fact-line">
          {[...tally].map(([word, count]) => (
            <span key={word} className={word === "waits for you" ? "attn-fact" : ""}>
              <b>{count}</b> {word}
            </span>
          ))}
        </p>
      </header>
      <TimeBand state={state} size="medium" />
      <div className="narrow-roster">
        {order.map(({ t }) => {
          const doing = activity(state, t, now);
          const fresh = unread(seen, t);
          return (
            <button key={t.name} onClick={() => go(paths.trajectory(t.name))} data-fresh={fresh > 0}>
              <Mark state={state} name={t.name} ring={doing.ring} needs={doing.needs} />
              {t.name}
              {fresh > 0 && <span className="fresh">{fresh} new</span>}
            </button>
          );
        })}
      </div>
      <div className="floor">
        {order.map(({ t }) => (
          <Desk key={t.name} state={state} t={t} partial={partials[t.name]} now={now} fresh={unread(seen, t)} />
        ))}
      </div>
    </section>
  );
}
