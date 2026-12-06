// One field that reaches every place and every operation on what is selected. It only calls existing operations,
// and each line prints the operation it calls and its key.
import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { HostState } from "./api.ts";
import { Mark } from "./marks.tsx";
import { roster } from "./rail.tsx";
import { go, paths, type Place } from "./route.ts";
import type { ChosenEntry } from "./trajectory.tsx";
import "./palette.css";

type Line = { label: string; op?: string; key?: string; mark?: string; run: () => void };

// Every typed character must appear in the label, in order.
export const matches = (label: string, query: string) => {
  let at = 0;
  const text = label.toLowerCase();
  for (const c of query.toLowerCase().replace(/\s/g, "")) if ((at = text.indexOf(c, at) + 1) === 0) return false;
  return true;
};

// Opens a popover form of the page, anchored to the control that normally opens it.
function openForm(id: string) {
  const form = document.getElementById(id);
  const source = document.querySelector(`[popovertarget="${id}"]`);
  (form as any)?.showPopover(source ? { source } : undefined);
}

export function Palette({ state, place, chosen, open, onClose, write }: { state?: HostState; place: Place; chosen: ChosenEntry | null; open: boolean; onClose: () => void; write: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const current = place.view === "trajectory" ? place.name : null;
  const picked = chosen && chosen.trajectory === current ? chosen : null;

  useEffect(() => {
    if (open) {
      if (!dialog.current!.open) dialog.current!.showModal();
      return;
    }
    if (dialog.current!.open) dialog.current!.close();
    setQuery("");
    setActive(0);
  }, [open]);

  const order = state ? roster(state.trajectories).map(({ t }) => t) : [];
  const lines: Line[] = [
    { label: "Floor", run: () => go(paths.floor) },
    ...order.map((t) => ({ label: t.name, mark: t.name, run: () => go(paths.trajectory(t.name)) })),
    ...(state?.tasks.map((task) => ({ label: `Task ${task.id}: ${task.goal}`, run: () => go(paths.task(task.id)) })) ?? []),
    ...(state?.terminals.map((term) => ({ label: `Terminal ${term.id.slice(0, 8)}`, run: () => go(paths.terminal(term.id)) })) ?? []),
    { label: "Start a trajectory", op: "start", run: () => openForm("new-trajectory") },
    ...(picked
      ? [
          { label: `Fork ${picked.trajectory} from entry #${picked.seq}`, op: "fork", key: "f", run: () => openForm("fork-form") },
          { label: `Send entry #${picked.seq} to another trajectory`, op: "send", key: "s", run: () => openForm("send-form") },
        ]
      : []),
    ...(current ? [{ label: `Write to ${current}`, op: "send", key: "/", run: write }] : []),
    { label: "Create a task", op: "create_task", run: () => openForm("new-task") },
    { label: "Write a checkpoint", op: "checkpoint", run: () => document.querySelector<HTMLButtonElement>(".open-checkpoint")?.click() },
    ...order.map((t) => ({ label: `${t.name}: stop`, op: "stop", key: t.name === current ? "⌥." : undefined, mark: t.name, run: () => api.stopTrajectory(t.name) })),
    { label: "Stop all", op: "stop all", run: () => state?.trajectories.forEach((t) => api.stopTrajectory(t.name)) },
  ];
  const shown = lines.filter((line) => matches(line.label, query));
  const at = Math.min(active, shown.length - 1);

  function run(line: Line | undefined) {
    if (!line) return;
    onClose();
    requestAnimationFrame(line.run);
  }

  return (
    <dialog ref={dialog} className="palette" aria-label="Do anything" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <input
        className="palette-field"
        value={query}
        autoFocus
        placeholder="Go to a place or do something: start, fork, send, stop…"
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
      <ul id="palette-lines" role="listbox" className="palette-lines">
        {shown.length === 0 && <li className="empty">Nothing matches.</li>}
        {shown.map((line, i) => (
          <li key={`${line.label}${line.op}`} id={`palette-line-${i}`} role="option" aria-selected={i === at} className={line.op === "stop" || line.op === "stop all" ? "stopping" : ""} onMouseMove={() => setActive(i)} onClick={() => run(line)}>
            {line.mark ? <Mark state={state} name={line.mark} size="xs" /> : <span className="glyph">{line.op ? "▸" : "→"}</span>}
            <span className="what">{line.label}</span>
            {line.op && <span className="op">{line.op}</span>}
            {line.key && <span className="kbd">{line.key}</span>}
          </li>
        ))}
      </ul>
      <p className="palette-keys">
        <span className="kbd">↑</span>
        <span className="kbd">↓</span> choose · <span className="kbd">Enter</span> go or do · <span className="kbd">Esc</span> close
      </p>
    </dialog>
  );
}
