// One field that reaches every place and every operation the human has. It only calls existing operations and
// routes; a control that lives elsewhere is opened in its place through the URL (?open=<popover id>).
import { Fragment, useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { HostState, Timeline } from "./api.ts";
import { openNeeds } from "./attention.ts";
import { activity, stops, stopsAll, type Ring } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { roster } from "./rail.tsx";
import { go, paths, setParam, type Place } from "./route.ts";
import { openCheckpoint, stopAll, toggleTheme } from "./shell.tsx";
import type { ChosenEntry } from "./trajectory.tsx";
import "./palette.css";

type Line = { id: string; group: "Go" | "Do"; label: string; hint?: string; op?: string; key?: string; mark?: string; ring?: Ring; needs?: boolean; stop?: boolean; run: () => void };

// Every typed character must appear in the label, in order.
export const matches = (label: string, query: string) => {
  let at = 0;
  const text = label.toLowerCase();
  for (const c of query.toLowerCase().replace(/\s/g, "")) if ((at = text.indexOf(c, at) + 1) === 0) return false;
  return true;
};

const RECENT = "apple-pi-recent";
const recent = (): Record<string, number> => JSON.parse(localStorage.getItem(RECENT) ?? "{}");

// Opens a popover form of the page, anchored to the control that normally opens it.
function openForm(id: string) {
  const form = document.getElementById(id);
  if (!form) return false;
  const source = document.querySelector(`[popovertarget="${id}"]`);
  (form as any).showPopover(source ? { source } : undefined);
  return true;
}

// The popover a URL names in ?open= opens once its place has drawn it; the parameter is then consumed.
function useOpenParam(where: string) {
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("open");
    if (!id) return;
    const consume = () => {
      if (!openForm(id)) return false;
      const url = new URL(location.href);
      url.searchParams.delete("open");
      history.replaceState(null, "", url.pathname + url.search);
      return true;
    };
    if (consume()) return;
    const watch = new MutationObserver(() => consume() && watch.disconnect());
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [where]);
}

// What the model saw at an entry and, when the entry follows a stack edit, the inferences before and after it.
function stackAt(read: Timeline, trajectory: string, id: string) {
  const owner = read.trajectories.find((t) => t.name === trajectory);
  const entry = read.entries.find((e) => e.trajectory_id === owner?.id && e.id === id);
  if (!owner || !entry) return {};
  const mine = read.inferences.filter((i) => i.trajectory_id === owner.id);
  const version = read.stack_versions.find((v) => v.id === entry.stack_version_id);
  const edited = version && (version.origin === "edit" || version.origin === "rollback") ? version : undefined;
  const after = edited && mine.find((i) => i.stack_version_id === edited.id);
  return {
    saw: mine.findLast((i) => Date.parse(i.created_at) <= Date.parse(entry.at)),
    after,
    before: after && mine.findLast((i) => i.id < after.id && i.stack_version_id !== edited!.id),
  };
}

export function Palette({
  state,
  place,
  chosen,
  open,
  onClose,
  write,
  waiting,
}: {
  state?: HostState;
  place: Place;
  chosen: ChosenEntry | null;
  open: boolean;
  onClose: () => void;
  write: () => void;
  waiting: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [stack, setStack] = useState<ReturnType<typeof stackAt>>({});
  const current = place.view === "trajectory" ? place.name : null;
  const picked = chosen && chosen.trajectory === current ? chosen : null;
  useOpenParam(location.pathname + location.search);

  useEffect(() => {
    if (open) {
      if (!dialog.current!.open) dialog.current!.showModal();
      return;
    }
    if (dialog.current!.open) dialog.current!.close();
    setQuery("");
    setActive(0);
  }, [open]);

  useEffect(() => {
    setStack({});
    if (open && picked) api.timeline().then((read) => setStack(stackAt(read, picked.trajectory, picked.id)), () => {});
  }, [open, picked?.id]);

  const now = Date.now();
  const order = state ? roster(state.trajectories).map(({ t }) => t) : [];
  const doing = (name: string) => {
    const t = state!.trajectories.find((x) => x.name === name)!;
    return activity(state!, t, now);
  };
  const path = query.trim();
  const lines: Line[] = [
    ...(/^[~/.]/.test(path) ? [{ id: "file", group: "Go" as const, label: `Open file ${path}`, op: "file", run: () => setParam("panel", `file:${path}`) }] : []),
    { id: "floor", group: "Go", label: "Floor", run: () => go(paths.floor) },
    { id: "time", group: "Go", label: "Time", hint: "the whole session", run: () => go(paths.timeline()) },
    ...(waiting ? [{ id: "needs", group: "Go" as const, label: "Needs you", hint: `${waiting} waiting · oldest first`, key: "n", needs: true, run: () => openNeeds() }] : []),
    ...order.map((t) => {
      const { words, ring, needs } = doing(t.name);
      return { id: `go:${t.name}`, group: "Go" as const, label: t.name, hint: words, mark: t.name, ring, needs, run: () => go(paths.trajectory(t.name)) };
    }),
    ...(stack.saw ? [{ id: "saw", group: "Go" as const, label: `What it saw at #${picked!.seq}`, hint: `inference ${stack.saw.id}`, op: "stack", run: () => setParam("panel", `stack:${stack.saw!.id}`) }] : []),
    ...(state?.tasks.map((task) => ({ id: `task:${task.id}`, group: "Go" as const, label: `Task ${task.id}: ${task.goal}`, hint: task.status, run: () => go(paths.task(task.id)) })) ?? []),
    ...(state?.terminals.map((term) => ({ id: `term:${term.id}`, group: "Go" as const, label: `Terminal ${term.id.slice(0, 8)}`, hint: `opened by ${term.opened_by}`, run: () => go(paths.terminal(term.id)) })) ?? []),

    { id: "start", group: "Do", label: "Start an agent", op: "start", run: () => openForm("new-trajectory") },
    ...order.map((t) => ({
      id: `send:${t.name}`,
      group: "Do" as const,
      label: `Send to ${t.name}`,
      op: "send",
      key: t.name === current ? "/" : undefined,
      mark: t.name,
      run: () => (go(paths.trajectory(t.name)), requestAnimationFrame(write)),
    })),
    ...(picked
      ? [
          { id: "fork", group: "Do" as const, label: `Fork ${picked.trajectory} from #${picked.seq}`, op: "fork", key: "f", run: () => openForm("fork-form") },
          { id: "send-entry", group: "Do" as const, label: `Send #${picked.seq} to another agent`, op: "send", key: "s", run: () => openForm("send-form") },
        ]
      : []),
    ...(stack.before && stack.after
      ? [{ id: "compare", group: "Do" as const, label: `Compare the stack edit at #${picked!.seq}`, hint: `inference ${stack.before.id} → ${stack.after.id}`, op: "compare", run: () => setParam("panel", `compare:${stack.before!.id}:${stack.after!.id}`) }]
      : []),
    ...order.map((t) => ({ id: `model:${t.name}`, group: "Do" as const, label: `Model for ${t.name}`, hint: `${t.model} · effort ${t.effort}`, op: "model", mark: t.name, run: () => go(`${paths.trajectory(t.name)}?open=model-form`) })),
    ...order.map((t) => ({
      id: `stop:${t.name}`,
      group: "Do" as const,
      label: `Stop ${t.name}`,
      hint: stops(state!, t.name),
      op: "stop",
      key: t.name === current ? "⌥." : undefined,
      mark: t.name,
      stop: true,
      run: () => api.stopTrajectory(t.name),
    })),
    ...(state ? [{ id: "stop-all", group: "Do" as const, label: "Stop all", hint: stopsAll(state), op: "stop", stop: true, run: () => void stopAll(state) }] : []),
    { id: "task", group: "Do", label: "Create a task", op: "create_task", run: () => openForm("new-task") },
    { id: "checkpoint", group: "Do", label: "Write a checkpoint", op: "checkpoint", run: openCheckpoint },
    { id: "theme", group: "Do", label: "Light or dark theme", op: "theme", run: toggleTheme },
  ];
  const used = recent();
  const shown = lines
    .filter((line) => matches(line.label, query))
    .map((line, i) => ({ line, i }))
    .sort((a, b) => (a.line.group === b.line.group ? (used[b.line.id] ?? 0) - (used[a.line.id] ?? 0) || a.i - b.i : a.line.group === "Go" ? -1 : 1))
    .map(({ line }) => line);
  const at = Math.min(active, shown.length - 1);

  function run(line: Line | undefined) {
    if (!line) return;
    localStorage.setItem(RECENT, JSON.stringify({ ...recent(), [line.id]: Date.now() }));
    onClose();
    requestAnimationFrame(line.run);
  }

  return (
    <dialog ref={dialog} className="palette" aria-label="Go to or do anything" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <div className="palette-head">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5 14 14" />
        </svg>
        <input
          className="palette-field"
          value={query}
          autoFocus
          placeholder="Go to an agent, task, terminal or file; start, send, fork, stop…"
          aria-label="Go to or do"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-lines"
          aria-activedescendant={shown.length ? `palette-line-${at}` : undefined}
          onChange={(e) => (setQuery(e.target.value), setActive(0))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((at + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(shown[at]);
            }
          }}
        />
        <span className="kbd">Esc</span>
      </div>
      <ul id="palette-lines" role="listbox" className="palette-lines">
        {shown.length === 0 && <li className="empty">Nothing matches. A path that starts with / opens as a file.</li>}
        {shown.map((line, i) => (
          <Fragment key={line.id}>
            {line.group !== shown[i - 1]?.group && (
              <li role="presentation" className="label group-h">
                {line.group === "Go" ? "Go to" : "Do"}
              </li>
            )}
            <li id={`palette-line-${i}`} role="option" aria-selected={i === at} data-line={line.id} className={line.stop ? "stopping" : ""} onMouseMove={() => setActive(i)} onClick={() => run(line)}>
              {line.mark ? <Mark state={state} name={line.mark} size="xs" ring={line.ring} needs={line.needs} /> : <span className={`glyph${line.needs ? " needs" : ""}`} />}
              <span className="what">{line.label}</span>
              {line.hint && <span className={`hint${line.needs ? " attn-fact" : ""}`}>{line.hint}</span>}
              {line.op && <span className="op">{line.op}</span>}
              {line.key && <span className="kbd">{line.key}</span>}
            </li>
          </Fragment>
        ))}
      </ul>
      <p className="palette-keys">
        <span className="kbd">↑</span>
        <span className="kbd">↓</span> choose · <span className="kbd">Enter</span> go or do · recent first
      </p>
    </dialog>
  );
}
