// The floor: one desk per trajectory in creation order, in a grid that fills the view. A desk is a fixed frame: its
// newest text sits at the bottom and is clipped from the top, so its controls never move as the work changes.
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useContext } from "react";
import * as api from "./api.ts";
import type { BashDetails, HostState, TrajectoryInfo } from "./api.ts";
import { openNeeds, unread, useSeen, type Need } from "./attention.ts";
import { activity, contextOf, dollars, elapsed, focusOf, Live, origin, stops, tokens, useNow } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { roster } from "./rail.tsx";
import { go, paths } from "./route.ts";
import { terminalFacts } from "./terminal.tsx";
import "./floor.css";

export const streamingText = (event: AgentSessionEvent | null | undefined) =>
  event?.type === "message_update"
    ? ((event.message as any).content as any[])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n\n")
    : "";

// While text streams, its last word may be half written; it appears once it is whole.
const wholeWords = (text: string) => text.replace(/\S+$/, "").trimEnd();

// The desk's frame for the newest text: output while a command runs, else the reply as it streams, else the last reply.
function Tail({ t, partial, running }: { t: TrajectoryInfo; partial?: AgentSessionEvent | null; running: boolean }) {
  const bash = partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  const streamed = streamingText(partial);
  if (running && bash)
    return (
      <div className="tail out">
        <div className="clip">
          <pre>
            {bash.stdout.replace(/\n$/, "")}
            {bash.stderr && <span className="err">{bash.stderr.replace(/\n$/, "")}</span>}
          </pre>
        </div>
      </div>
    );
  if (streamed)
    return (
      <div className="tail words">
        <div className="clip">
          <p>
            {wholeWords(streamed)}
            <span className="caret" />
          </p>
        </div>
      </div>
    );
  return t.last_text ? (
    <div className="tail words said">
      <div className="clip">
        <p>{t.last_text.trim()}</p>
      </div>
    </div>
  ) : null;
}

// What the desk is doing or waits for now, stated from host records, under the text.
function Now({ state, t, now, needs }: { state: HostState; t: TrajectoryInfo; now: number; needs: Need[] }) {
  const doing = activity(state, t, now);
  const terminal = state.terminals.find((term) => term.opened_by === t.name || term.controller === t.name);
  const command = doing.foreground;
  const asks = needs.find((need) => need.kind === "Answer" && need.who === t.name);
  return (
    <div className="now">
      {command?.state === "running" && (
        <div className="cmd">
          <p className="line">
            <span className="dot run" />
            <b>running</b>
            <span>{elapsed(command.started_at ?? command.queued_at, now)}</span>
            <span>load {command.load}</span>
            <span>command {command.id}</span>
          </p>
          <code>$ {command.command}</code>
        </div>
      )}
      {command?.state === "queued" && (
        <div className="cmd queued-fact">
          <p className="line">
            <b>waits for Bash</b>
            <span>
              needs load {command.load} · {Math.max(0, state.bash.total - state.bash.reserved)} of {state.bash.total} free · {state.bash.queued} queued
            </span>
          </p>
          <code>$ {command.command}</code>
        </div>
      )}
      {doing.watcher && (
        <div className="cmd">
          <p className="line">
            <b>waits for a stdout line</b>
            <span>command {doing.watcher.id}</span>
            <span>{elapsed(doing.watcher.started_at ?? doing.watcher.queued_at, now)}</span>
          </p>
          <code>$ {doing.watcher.command}</code>
        </div>
      )}
      {doing.failed && <p className="failed fail-fact">{doing.detail}</p>}
      {t.pending > 0 && (
        <p className="pending">
          {t.pending} message{t.pending > 1 ? "s" : ""} queued · {t.state === "running" ? "arrives at the next inference boundary" : "wakes it now"}
        </p>
      )}
      {asks && (
        <button className="asks" onClick={() => openNeeds(asks.key)}>
          <span className="label">asks you · request {doing.request?.id}</span>
          <span className="q">{asks.what}</span>
          <span className="go">
            Answer
          </span>
        </button>
      )}
      {terminal && (
        <div className={`term-fact${doing.step ? " needs" : ""}`}>
          <p>
            terminal {terminal.id.slice(0, 8)} · {terminal.cols}×{terminal.rows} · {terminalFacts(terminal)}
          </p>
          {doing.step && <p className="private">{doing.step.private_requested!.reason}</p>}
          <button className="btn small" onClick={() => (doing.step ? openNeeds(`private:${terminal.id}`) : go(paths.terminal(terminal.id)))}>
            {doing.step ? "Take the private step" : `Open terminal ${terminal.id.slice(0, 8)}`}
          </button>
        </div>
      )}
    </div>
  );
}

function FirstRun({ t }: { t: TrajectoryInfo }) {
  return (
    <div className="first-run">
      <p className="lead">
        Write to {t.name} below to begin.
      </p>
      <p className="more">Its replies, commands and their output appear on this desk as it works.</p>
      <p className="more">
        <button className="plus" popoverTarget="new-trajectory" aria-label="Start another agent">
          +
        </button>
        starts another agent.
      </p>
    </div>
  );
}

function Desk({ state, t, partial, now, fresh, needs }: { state: HostState; t: TrajectoryInfo; partial?: AgentSessionEvent | null; now: number; fresh: number; needs: Need[] }) {
  const doing = activity(state, t, now);
  const focus = focusOf(state, t.name);
  const context = t.inference ? contextOf(t.inference.readings) : null;
  const running = doing.foreground?.state === "running";
  const live = Boolean(streamingText(partial)) || running || doing.ring === "inferring";
  const reachable = useContext(Live);
  const empty = t.last_seq === null && !partial;
  return (
    <article
      className="desk"
      style={agentStyle(state, t.name)}
      data-name={t.name}
      data-live={live}
      data-quiet={!live && !doing.needs && fresh === 0 && t.state !== "running"}
    >
      <button className="desk-h" onClick={() => go(paths.trajectory(t.name))}>
        <Mark state={state} name={t.name} size="lg" ring={doing.ring} needs={doing.needs} />
        <span className="titles">
          <span className="nm">
            {t.name}
            <span className="lin">{t.parent ? `⑂ ${t.parent} #${t.parent_seq}` : origin(state, t)}</span>
          </span>
          <span className="state">
            <b className={doing.needs && t.state !== "running" ? "attn-fact" : doing.failed ? "fail-fact" : ""}>{doing.word}</b>
            {doing.detail && !doing.failed && <span>{doing.detail}</span>}
            {t.state === "running" && doing.request && <span className="attn-fact">asked you · request {doing.request.id}</span>}
          </span>
        </span>
        {fresh > 0 && <span className="fresh">{fresh} new</span>}
      </button>
      <div className="desk-b">
        {empty ? <FirstRun t={t} /> : <Tail t={t} partial={partial} running={running} />}
        <Now state={state} t={t} now={now} needs={needs} />
      </div>
      <footer className="desk-f">
        <span className="facts">
          {focus && (
            <span className="focus" title={focus.goal}>
              focus <b>{focus.goal}</b>
            </span>
          )}
          <span className="model">
            {(t.model ?? state.model).split("/").pop()} · effort {t.effort ?? "default"}
          </span>
          {context && (
            <span className="ctx" title="The host's estimate of the context its last inference sent">
              ctx ≈{" "}
              <span className="bar">
                <i style={{ width: `${Math.min(100, (context.used / context.window) * 100)}%` }} />
              </span>
              {tokens(context.used)} / {tokens(context.window)}
            </span>
          )}
          <span>{dollars(t.cost)}</span>
        </span>
        <span className="stop-says" aria-hidden="true">
          {stops(state, t.name)}
        </span>
        <button className="btn small stop" disabled={!reachable} aria-label={`Stop ${t.name}`} aria-description={stops(state, t.name)} onClick={() => api.stopTrajectory(t.name)}>
          Stop
        </button>
      </footer>
    </article>
  );
}

// What changed since the human last looked, each clause naming what it counts.
function Since({ state, needs, fresh, now }: { state: HostState; needs: Need[]; fresh: Map<string, number>; now: number }) {
  const changed = state.trajectories.filter((t) => (fresh.get(t.name) ?? 0) > 0);
  const finished = changed.filter((t) => activity(state, t, now).word === "settled");
  const failed = changed.filter((t) => activity(state, t, now).failed);
  const asking = needs.filter((need) => need.who && (fresh.get(need.who) ?? 0) > 0);
  const clauses = [
    { verb: "finished", items: finished.map((t) => ({ key: t.name, name: t.name, open: () => go(paths.trajectory(t.name)) })) },
    { verb: "failed", items: failed.map((t) => ({ key: t.name, name: t.name, open: () => go(paths.trajectory(t.name)) })) },
    { verb: asking.length > 1 ? "ask you" : "asks you", items: asking.map((need) => ({ key: need.key, name: need.who!, open: need.act })) },
  ].filter((clause) => clause.items.length);
  if (!clauses.length) return null;
  return (
    <p className="since fact-line">
      <span className="label">since you looked</span>
      {clauses.map((clause) => (
        <span key={clause.verb} className={`clause ${clause.verb.replace(/ /g, "-")}`}>
          <b>{clause.items.length}</b> {clause.verb}
          {clause.items.map((item) => (
            <button key={item.key} className="link" onClick={item.open}>
              <Mark state={state} name={item.name} size="xs" />
              {item.name}
            </button>
          ))}
        </span>
      ))}
    </p>
  );
}

const columns = (count: number) => (count <= 1 ? 1 : count === 2 || count === 4 ? 2 : 3);

export function Floor({ state, partials, needs }: { state: HostState; partials: Record<string, AgentSessionEvent | null>; needs: Need[] }) {
  const now = useNow();
  const seen = useSeen();
  const order = roster(state.trajectories);
  const fresh = new Map(order.map(({ t }) => [t.name, unread(seen, t)]));
  const tally = new Map<string, number>();
  for (const { t } of order) {
    const word = activity(state, t, now).word;
    tally.set(word, (tally.get(word) ?? 0) + 1);
  }
  return (
    <section className="floor-view">
      <header className="floor-head">
        <h1 className="label">Floor</h1>
        <p className="fact-line">
          {[...tally].map(([word, count]) => (
            <span key={word} className={word === "waits for you" ? "attn-fact" : word === "failed" ? "fail-fact" : ""}>
              <b>{count}</b> {word}
            </span>
          ))}
        </p>
        <Since state={state} needs={needs} fresh={fresh} now={now} />
      </header>
      <div className="narrow-roster">
        {order.map(({ t }) => {
          const doing = activity(state, t, now);
          return (
            <button key={t.name} onClick={() => go(paths.trajectory(t.name))} data-fresh={fresh.get(t.name)! > 0}>
              <Mark state={state} name={t.name} ring={doing.ring} needs={doing.needs} />
              {t.name}
              {fresh.get(t.name)! > 0 && <span className="fresh">{fresh.get(t.name)} new</span>}
            </button>
          );
        })}
      </div>
      <div className="floor" data-cols={columns(order.length)}>
        {order.map(({ t }) => (
          <Desk key={t.name} state={state} t={t} partial={partials[t.name]} now={now} fresh={fresh.get(t.name)!} needs={needs} />
        ))}
      </div>
    </section>
  );
}
