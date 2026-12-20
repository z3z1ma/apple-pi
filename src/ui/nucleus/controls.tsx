import { useRef, useState } from "react";
import type { Agent, Lens, Scene } from "./model.ts";
import { searchAgents } from "../agent-search.ts";
import { AgentName } from "../agent-picker.tsx";
import { Mark } from "../marks.tsx";
import type { HostState } from "../api.ts";
import { typing } from "../keys.tsx";

export function outside(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    typing(event.target) ||
    document.querySelector("dialog[open], :popover-open:not([role=tooltip])")
  );
}
const paths = {
  nucleus: "M12 2 21 7v10l-9 5-9-5V7z M3 7l9 4 9-4M12 11v11 M3 17l5-8 4-7 9 15z",
  orbit: "M14 12a2 2 0 1 0-4 0 2 2 0 1 0 4 0M21 6C17-1-3 13 3 18S25 12 21 6Z",
  gravity:
    "M14 12a2 2 0 1 0-4 0 2 2 0 1 0 4 0M5 6l5 5m4 1 5-2m-8 4-3 5M6 5a2 2 0 1 0-4 0 2 2 0 1 0 4 0m16 4a2 2 0 1 0-4 0 2 2 0 1 0 4 0M9 20a2 2 0 1 0-4 0 2 2 0 1 0 4 0",
  constellation:
    "M5 15 10 6l7 5 3-7M5 15l13 4-1-8M6 15a1.5 1.5 0 1 0-3 0 1.5 1.5 0 1 0 3 0M11 6a1 1 0 1 0-2 0 1 1 0 1 0 2 0M19 19a1 1 0 1 0-2 0 1 1 0 1 0 2 0",
  sound: "M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6M19 5q6 7 0 14",
  muted: "M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5",
  more: "M5 12h.5m6.25 0h.5m6.25 0h.5",
  group: "M12 3l4 4-4 4-4-4zM6 12l4 4-4 4-4-4zM18 12l4 4-4 4-4-4z",
  replay: "M3 4v6h6M3 10a9 9 0 1 1 1.8 7M12 7v5l4 3",
  pause: "M8 5v14M16 5v14",
  play: "M6 4 19 12 6 20Z",
  full: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  exit: "M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5",
  close: "M6 6l12 12M6 18 18 6",
  down: "M6 9l6 6 6-6",
  record: "M5 19 19 5H8M19 5v11",
  labels: "M3 4h10l9 9-9 9-10-10zM9 9a1 1 0 1 0-2 0 1 1 0 1 0 2 0",
  signal: "M2 12h5l3-8 4 16 3-8h5",
  search: "M16 16l5 5M18 10.5A7.5 7.5 0 1 0 3 10.5a7.5 7.5 0 0 0 15 0",
  inspect: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
  up: "M5 12l7-7 7 7M12 5v15",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Tool({
  label,
  icon,
  action,
  active,
  hint = label,
}: {
  label: string;
  icon: keyof typeof paths;
  action: () => void;
  active?: boolean;
  hint?: string;
}) {
  return (
    <button type="button" className="nu-tool" aria-label={label} aria-pressed={active} title={hint} onClick={action}>
      <Icon name={icon} />
    </button>
  );
}
const lenses: [Lens, string, string][] = [
  ["orbit", "Orbit", "See who’s involved in this agent’s work"],
  ["gravity", "Gravity", "See local orbits, shared tasks, waits and messages"],
  ["constellation", "Constellation", "Map this workspace alongside visible agents on the network"],
];
export function Lenses({ lens, change }: { lens: Lens; change: (lens: Lens) => void }) {
  return (
    <div className="nu-lenses" role="group" aria-label="Lens">
      {lenses.map(([key, label, description]) => (
        <button
          key={key}
          type="button"
          aria-label={label}
          aria-pressed={lens === key}
          title={`${label} · ${description}`}
          onClick={() => change(key)}
        >
          <Icon name={key} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export type Navigate = { center: (name: string) => void; inspect: (name: string | null) => void };
function results(scene: Scene, search: string) {
  const byId = new Map(scene.all.map((agent) => [agent.id, agent]));
  const candidates = scene.all.map(({ t, task, network }) =>
    network ? { ...t, name: network.name } : task ? { ...t, purpose: `${task.title} ${t.purpose ?? ""}` } : t,
  );
  return searchAgents(candidates, search).map(({ agent, positions }) => ({ ...byId.get(agent.id)!, positions }));
}
export function Finder({ scene, state, center, inspect }: { scene: Scene; state: HostState } & Navigate) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(false);
  const rows = shown ? results(scene, search) : [];
  const [active, setActive] = useState(0);
  const selected = Math.min(active, rows.length - 1);
  function choose(agent: Agent, action: (name: string) => void) {
    dialog.current?.close();
    action(agent.name);
  }
  return (
    <>
      <button
        className="nu-find"
        type="button"
        aria-label="Find agent"
        title={`Center: ${scene.focus.name} · Find an agent`}
        onClick={() => {
          setSearch("");
          setActive(0);
          setShown(true);
          dialog.current?.showModal();
        }}
      >
        <Icon name="nucleus" />
        <span>
          <span className="nu-viewing">Map · </span>
          {scene.focus.name}
        </span>
        <Icon name="down" />
      </button>
      <dialog
        className="nu-picker"
        aria-label="Choose an agent"
        ref={dialog}
        onClose={() => setShown(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div className="nu-query">
          <Icon name="search" />
          <input
            type="search"
            autoFocus
            placeholder="Find agent by name or task"
            aria-label="Find agent by name or task"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !rows[selected]) return;
              if (e.key === "Enter") choose(rows[selected], center);
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const next = (selected + (e.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length;
                setActive(next);
                dialog.current?.querySelectorAll(".nu-result")[next]?.scrollIntoView({ block: "nearest" });
              }
            }}
          />
          <Tool icon="close" label="Close finder" action={() => dialog.current?.close()} />
        </div>
        <div className="nu-results" key={search}>
          {rows.length === 0 && <p>No matching agents</p>}
          <p>Type a full name or its first 4 letters to find other agents.</p>
          {rows.map((a, i) => (
            <div className="nu-result" data-active={i === selected || undefined} key={a.id}>
              <button
                type="button"
                aria-label={`Center ${a.name}`}
                title={`Center ${a.name}`}
                onClick={() => choose(a, center)}
              >
                {a.network ? <Icon name="constellation" /> : <Mark state={state} name={a.name} size="xs" />}
                <span>
                  <strong>
                    <AgentName name={a.name} positions={a.positions} />
                  </strong>
                  <small>{a.task?.title || a.t.purpose || a.activity}</small>
                </span>
                <i className="nu-dot" data-status={a.status} />
              </button>
              <Tool icon="inspect" label={`Inspect ${a.name}`} action={() => choose(a, inspect)} />
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}
