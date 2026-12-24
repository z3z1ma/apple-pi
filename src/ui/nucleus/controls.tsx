import { useRef, useState } from "react";
import type { Agent, Lens, Scene } from "./model.ts";
import { searchRoster } from "../agent-search.ts";
import { AgentName } from "../agent-picker.tsx";
import { Mark } from "../marks.tsx";
import type { HostState } from "../api.ts";
import { typing } from "../keys.tsx";

// Start uncluttered on phones. Rotation and resizing must not undo an explicit toggle.
export const initialLabels = () => !matchMedia("(width < 480px), (pointer: coarse)").matches;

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
  previous: "M15 6l-6 6 6 6",
  next: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  record: "M5 19 19 5H8M19 5v11",
  labels: "M3 4h10l9 9-9 9-10-10zM9 9a1 1 0 1 0-2 0 1 1 0 1 0 2 0",
  signal: "M2 12h5l3-8 4 16 3-8h5",
  search: "M16 16l5 5M18 10.5A7.5 7.5 0 1 0 3 10.5a7.5 7.5 0 0 0 15 0",
  chat: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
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

export type Navigate = { center: (name: string) => void; chat: (name: string | null) => void };

function results(scene: Scene, search: string) {
  const candidates = scene.all.map(({ t, task, network }) =>
    network
      ? { ...t, name: network.name, purpose: network.label }
      : task
        ? { ...t, purpose: `${task.title} ${t.purpose ?? ""}` }
        : t,
  );
  const rows = searchRoster(candidates, search).map(({ agent, positions }) => ({ id: agent.id, positions }));
  if (!search.trim()) {
    const visible = new Set(scene.agents.map((a) => a.id));
    const rank = new Map(scene.all.map((a) => [a.id, browseRank(a, scene.focus, visible)]));
    rows.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  }
  return rows;
}
function browseRank(a: Agent, focus: Agent, visible: Set<string>) {
  if (a.id === focus.id) return 0;
  if (a.status === "needs") return 1;
  if (a.onLeave) return 5;
  if (a.t.state === "running") return 2;
  return visible.has(a.id) ? 3 : 4;
}
function status(a: Agent) {
  if (a.onLeave) return "On leave";
  if (a.status === "needs") return "Needs you";
  if (a.status === "tool") return "Tool";
  if (a.status === "thinking") return "Thinking";
  return a.activity.split(" · ")[0];
}
function detail(a: Agent, query: string) {
  if (a.network) return a.network.label;
  const task = a.task?.title;
  if (a.t.purpose?.toLowerCase().includes(query) && !task?.toLowerCase().includes(query)) return a.t.purpose;
  return task || a.t.purpose || (a.parent ? `Started by ${a.parent}` : a.t.cwd);
}

type FinderProps = { scene: Scene; state: HostState } & Navigate;
function Roster({ scene, state, center, chat, close }: FinderProps & { close: () => void }) {
  // Freeze rank per query, not the agents. Keep status live, drop retired IDs,
  // and never send Enter to a replacement when the selected agent disappears.
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState(() => results(scene, ""));
  const [active, setActive] = useState(matches[0]?.id);
  const list = useRef<HTMLDivElement>(null);
  const byId = new Map(scene.all.map((a) => [a.id, a]));
  const rows = matches.filter((row) => byId.has(row.id));
  const selected = active ? byId.get(active) : undefined;
  const query = search.trim().toLowerCase();
  function choose(agent: Agent, recenter = false) {
    close();
    if (recenter) center(agent.name);
    else chat(agent.name);
  }
  function step(delta: number) {
    if (!rows.length) return;
    const index = rows.findIndex((row) => row.id === active);
    const next = index < 0 ? 0 : (index + delta + rows.length) % rows.length;
    setActive(rows[next]!.id);
    list.current?.children[next]?.scrollIntoView({ block: "nearest" });
  }
  return (
    <>
      <div className="nu-query">
        <Icon name="search" />
        <input
          type="search"
          autoFocus
          placeholder="Find by name or task"
          aria-label="Find agent by name or task"
          value={search}
          onChange={(e) => {
            const next = results(scene, e.target.value);
            setSearch(e.target.value);
            setMatches(next);
            setActive(next[0]?.id);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              // A native search submission can activate the opener after close().
              e.preventDefault();
              if (selected && !e.repeat) choose(selected, e.shiftKey);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              step(e.key === "ArrowUp" ? -1 : 1);
            }
          }}
        />
        <button type="button" className="nu-close-finder" aria-label="Close finder" onClick={close}>
          Close
        </button>
      </div>
      <div className="nu-roster-head">
        <span role="status">
          {rows.length} {rows.length === 1 ? "agent" : "agents"}
          {!query && ` · ${scene.agents.length} on map`}
          <span className="nu-announcement">{selected ? `, ${selected.name}, ${status(selected)}` : ""}</span>
        </span>
        <span>↵ Chat</span>
        <span>⇧↵ Center</span>
      </div>
      <div className="nu-results" key={search} ref={list}>
        {!rows.length && <p>No matching agents</p>}
        {rows.map(({ id, positions }) => {
          const a = byId.get(id)!;
          const note = detail(a, query);
          return (
            <div className="nu-result" data-active={id === active || undefined} key={id}>
              <button
                type="button"
                aria-label={`Chat with ${a.name}`}
                aria-description={`${note} · ${status(a)}`}
                title={`Chat with ${a.name}\n${note} · ${a.activity}`}
                onClick={() => choose(a)}
              >
                {a.network ? <Icon name="constellation" /> : <Mark state={state} name={a.name} size="sm" />}
                <span className="nu-result-name">
                  <strong>
                    <AgentName name={a.network?.name ?? a.name} positions={positions} />
                  </strong>
                  <small>{note}</small>
                </span>
                <small className="nu-result-state">
                  <i className="nu-dot" data-status={a.status} />
                  {status(a)}
                </small>
              </button>
              <Tool icon="orbit" label={`Center ${a.name}`} action={() => choose(a, true)} />
            </div>
          );
        })}
      </div>
    </>
  );
}
export function Finder(props: FinderProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  const focus = props.scene.focus.name;
  return (
    <>
      <button
        className="nu-find"
        type="button"
        aria-label="Find agent"
        aria-haspopup="dialog"
        title={`Center: ${focus} · Find an agent`}
        onClick={() => {
          setShown(true);
          dialog.current?.showModal();
        }}
      >
        <Icon name="nucleus" />
        <span>
          <span className="nu-viewing">Nucleus · </span>
          {focus}
        </span>
        <Icon name="search" />
      </button>
      <dialog
        className="nu-picker nu-roster"
        aria-label="Choose an agent"
        ref={dialog}
        onClose={() => setShown(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        {shown && (
          <Roster
            {...props}
            close={() => dialog.current?.close()}
            center={(name) => {
              dialog.current
                ?.closest(".nucleus")
                ?.querySelector<HTMLCanvasElement>(".nu-stage canvas")
                ?.focus({ preventScroll: true });
              props.center(name);
            }}
          />
        )}
      </dialog>
    </>
  );
}
