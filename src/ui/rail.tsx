// The left rail: what waits for the human, the roster of trajectories, tasks, and the machine's commands and
// terminals. Order is creation order, forks under their parent; nothing re-sorts on activity.
import { useContext, useState, type FormEvent } from "react";
import * as api from "./api.ts";
import type { HostState, TaskInfo, TrajectoryInfo } from "./api.ts";
import { clock } from "./api.ts";
import { unread, useNotifyPermission, useSeen, type Need } from "./attention.ts";
import { activity, age, busy, dollars, elapsed, Live, useNow } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { go, paths, type Place } from "./route.ts";
import { openTerminal, terminalFacts } from "./terminal.tsx";
import "./rail.css";

// Each trajectory followed by its forks, in creation order.
export function roster(all: TrajectoryInfo[], parent: string | null = null, depth = 0): { t: TrajectoryInfo; depth: number }[] {
  return all.filter((t) => t.parent === parent).flatMap((t) => [{ t, depth }, ...roster(all, t.name, depth + 1)]);
}

function taskTree(tasks: TaskInfo[], parent: number | null = null, depth = 0): { task: TaskInfo; depth: number }[] {
  return tasks.filter((t) => t.parent_id === parent).flatMap((task) => [{ task, depth }, ...taskTree(tasks, task.id, depth + 1)]);
}

const field = (form: HTMLFormElement, name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;

function NotifyControl() {
  const { supported, permission, ask } = useNotifyPermission();
  if (!supported) return null;
  if (permission === "granted") return <span className="notify">notifies when hidden</span>;
  if (permission === "denied") return <span className="notify">notifications blocked</span>;
  return (
    <button className="notify-ask" onClick={ask} title="Show a notification for a new item while this page is not visible">
      Notify me
    </button>
  );
}

export function NeedsYou({ state, needs }: { state: HostState; needs: Need[] }) {
  const now = useNow();
  return (
    <section className="needs" aria-label="Needs you">
      <h2 className="label sec-h">
        Needs you{" "}
        <span className="count">
          {needs.length}
          {needs.length > 0 && ` · oldest ${age(needs[0].at, now)}`}
        </span>
        <NotifyControl />
      </h2>
      {needs.length === 0 && <p className="empty">Nothing waits for you.</p>}
      {needs.length > 0 && (
        <p className="walk">
          <span className="kbd">n</span> opens the oldest; answering moves to the next
        </p>
      )}
      {needs.map((need) => (
        <button key={need.key} className="need" data-kind={need.kind} onClick={need.act}>
          <span className="kind label">{need.kind}</span>
          <span className="age" title={need.at}>
            {age(need.at, now)}
          </span>
          <span className="what">{need.what}</span>
          <span className="who">
            {need.who && <Mark state={state} name={need.who} size="xs" />}
            {need.detail}
          </span>
        </button>
      ))}
    </section>
  );
}

// One state line for a task: its status, who has it in focus, and what it waits for from the human.
function taskLine(task: TaskInfo, needs: Need[]) {
  const focused = task.participants.filter((p) => p.focused).map((p) => p.name);
  const waits = needs.filter((need) => need.task === task.id);
  return [
    focused.length ? `focus ${focused.join(", ")}` : task.participants.length ? `${task.participants.length} joined, none in focus` : "nobody joined",
    waits.length ? `waits for you: ${waits.map((need) => need.kind.toLowerCase()).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// The host takes any name; the form asks for one word, since a name is how agents and the human address a trajectory.
function nameProblem(state: HostState | undefined, name: string) {
  if (!name) return "";
  if (/\s/.test(name)) return "A name is one word, without spaces.";
  if (name.toLowerCase() === "human") return "The name human is reserved for the human.";
  if (state?.trajectories.some((t) => t.name === name)) return `A trajectory named ${name} already exists.`;
  return "";
}

export function Rail({ state, place, needs }: { state?: HostState; place: Place; needs: Need[] }) {
  const now = useNow();
  const seen = useSeen();
  const lost = !useContext(Live);
  const [name, setName] = useState("");
  const problem = nameProblem(state, name.trim());

  async function startTrajectory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = field(form, "name").trim();
    if (problem) return;
    if (!(await busy(form, api.operation("start", { name, message: field(form, "message") })))) return;
    form.reset();
    setName("");
    (form.closest("[popover]") as HTMLElement).hidePopover();
    go(paths.trajectory(name));
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const parent = field(form, "parent");
    const result = await busy(form, api.operation("create_task", {
      goal: field(form, "goal"),
      path: field(form, "path") || undefined,
      parent: parent ? Number(parent) : undefined,
    }));
    if (!result) return;
    form.reset();
    (form.closest("[popover]") as HTMLElement).hidePopover();
    go(paths.task(result.id as number));
  }

  async function newTerminal() {
    const id = await openTerminal();
    if (id) go(paths.terminal(id));
  }

  return (
    <nav className="rail" aria-label="Places">
      <div className="rail-scroll">
        {state && <NeedsYou state={state} needs={needs} />}

        <section className="roster">
          <h2 className="label sec-h">
            Trajectories <span className="count">{state?.trajectories.length ?? ""}</span>
            <button className="add" popoverTarget="new-trajectory" aria-label="Start a trajectory" title="Start a trajectory">
              +
            </button>
          </h2>
          <div popover="auto" id="new-trajectory">
            <form className="form new-trajectory" onSubmit={startTrajectory}>
              <span className="label">Start a trajectory</span>
              <input ref={(input) => input?.setAttribute("autofocus", "")} name="name" placeholder="Name, one word" required value={name} onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(problem)} aria-describedby="name-problem" autoComplete="off" spellCheck={false} />
              {problem && (
                <p id="name-problem" className="refused">
                  {problem}
                </p>
              )}
              <input name="message" className="words" placeholder="First message (optional)" />
              <div className="row">
                <button className="btn primary" disabled={Boolean(problem)}>
                  Start
                </button>
              </div>
            </form>
          </div>
          {state &&
            roster(state.trajectories).map(({ t, depth }) => {
              const doing = activity(state, t, now);
              const fresh = unread(seen, t);
              return (
                <button
                  key={t.name}
                  className="row trajectory"
                  data-fresh={fresh > 0}
                  style={{ marginLeft: depth * 16 }}
                  data-name={t.name}
                  data-state={t.state}
                  data-waiting={doing.ring === "waiting" && t.state === "running"}
                  data-interrupted={t.interrupted}
                  data-pending={t.pending}
                  data-fork={Boolean(t.parent)}
                  aria-current={place.view === "trajectory" && place.name === t.name}
                  onClick={() => go(paths.trajectory(t.name))}
                >
                  <Mark state={state} name={t.name} ring={doing.ring} needs={doing.needs} />
                  <span className="who">
                    <span className="nm">
                      {t.name}
                      {t.parent && (
                        <span className="from">
                          ⑂ {t.parent} #{t.parent_seq}
                        </span>
                      )}
                    </span>
                    <span className={`doing${doing.needs && t.state !== "running" ? " attn-fact" : ""}`}>
                      {doing.words}
                      {t.pending > 0 && ` · ${t.pending} queued`}
                    </span>
                  </span>
                  <span className="side">
                    {fresh > 0 && <span className="fresh">{fresh} new</span>}
                    <span className="cost">{dollars(t.cost)}</span>
                  </span>
                </button>
              );
            })}
        </section>

        <section className="tasks">
          <h2 className="label sec-h">
            Tasks <span className="count">{state?.tasks.length ?? ""}</span>
            <button className="add" popoverTarget="new-task" aria-label="Create a task" title="Create a task">
              +
            </button>
          </h2>
          <div popover="auto" id="new-task">
            <form className="form create-task" onSubmit={createTask}>
              <span className="label">Create a task</span>
              <input name="goal" className="words" placeholder="Goal" required />
              <input name="path" placeholder="Directory (optional)" />
              <input name="parent" placeholder="Part of task (id, optional)" />
              <div className="row">
                <button className="btn primary">Create task</button>
              </div>
            </form>
          </div>
          {state && state.tasks.length === 0 && <p className="empty">Goals that trajectories work on together.</p>}
          {state &&
            taskTree(state.tasks).map(({ task, depth }) => (
              <button
                key={task.id}
                className="row task"
                data-id={task.id}
                data-status={task.status}
                style={{ marginLeft: depth * 16 }}
                aria-current={place.view === "task" && place.id === task.id}
                onClick={() => go(paths.task(task.id))}
              >
                <span className="t">
                  <span className="id">{task.id}</span> {task.goal}
                </span>
                <span className={`status ${task.status}`}>{task.status}</span>
                <span className={`state-line${needs.some((need) => need.task === task.id) ? " attn-fact" : ""}`}>
                  <span className="on">
                    {task.participants.map((p) => (
                      <Mark key={p.name} state={state} name={p.name} size="xs" />
                    ))}
                  </span>
                  {taskLine(task, needs)}
                </span>
              </button>
            ))}
        </section>

        <section className="machine" aria-label="Machine">
          <h2 className="label sec-h">
            Machine <span className="count">{state?.host.hostname}</span>
            <button className="add" aria-label="Open terminal" title="Open terminal" onClick={newTerminal}>
              +
            </button>
          </h2>
          {state && state.commands.length === 0 && state.terminals.length === 0 && <p className="empty">{lost ? "None when the host was last seen." : "No commands or terminals."}</p>}
          {state?.commands.map((c) => (
            <div key={c.id} className="proc command" data-state={c.state}>
              <span className={`g ${c.state === "queued" ? "queue" : c.steer_lines ? "watch" : "run"}`} />
              <code className="c">{c.command}</code>
              <span className="x">load {c.load}</span>
              <span className="m">
                <Mark state={state} name={c.trajectory} size="xs" />
                <button className="link" onClick={() => go(paths.trajectory(c.trajectory))}>
                  {c.trajectory}
                </button>
                <span>
                  command {c.id} ·{" "}
                  {c.state === "queued"
                    ? `queued since ${clock(c.queued_at)}`
                    : `${c.steer_lines ? "watcher, a stdout line wakes it" : c.background ? "background" : "running"} · ${elapsed(c.started_at ?? c.queued_at, now)}`}
                </span>
              </span>
              <button className="btn small cancel" disabled={!state} aria-label={`Cancel command ${c.id}`} onClick={() => api.cancelCommand(c.id)}>
                Cancel
              </button>
            </div>
          ))}
          {state?.terminals.map((t) => (
            <button key={t.id} className="proc terminal" aria-current={place.view === "terminal" && place.id === t.id} onClick={() => go(paths.terminal(t.id))}>
              <span className={`g pty${t.private ? " private" : ""}`} />
              <code className="c">terminal {t.id.slice(0, 8)}</code>
              <span className="x">
                {t.cols}×{t.rows}
              </span>
              <span className={`m${t.private_requested && !t.private ? " attn-fact" : ""}`}>
                {state?.trajectories.some((x) => x.name === t.opened_by) && <Mark state={state} name={t.opened_by} size="xs" />}
                <span>
                  opened by {t.opened_by} · {terminalFacts(t)}
                </span>
              </span>
            </button>
          ))}
        </section>
      </div>
      <p className="keys">
        <span className="kbd">⌥↑</span>
        <span className="kbd">⌥↓</span> switch · <span className="kbd">/</span> write · <span className="kbd">⌥.</span> stop · <span className="kbd">⌘K</span> do anything
      </p>
    </nav>
  );
}
