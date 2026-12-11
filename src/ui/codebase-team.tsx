import { Fragment, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { activity, Live, primaryAgents } from "./facts.ts";
import { Mark } from "./marks.tsx";
import "./codebase-team.css";

type TeamProps = { state: HostState; selected: string; onSelect: (id: string) => void };
const PAGE_SIZE = 24;
const MAX_VISIBLE = 5;

type Presence = Pick<ReturnType<typeof activity>, "word" | "ring" | "needs"> & {
  agent: TrajectoryInfo;
  working: boolean;
};

function teamPresence(state: HostState): Presence[] {
  const now = Date.now();
  return primaryAgents(state).map((agent) => {
    const { word, ring, needs } = activity(state, agent, now);
    return { agent, word, ring, needs, working: agent.state === "running" && ring !== "waiting" };
  });
}

const active = ({ working, needs }: Presence) => working || needs;

// Keep slots predictable as names, activity, and the editor's split width change.
function useRosterWidth() {
  const line = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = line.current!;
    const measure = () => setWidth(element.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  return [line, width] as const;
}

function visibleAgents(agents: Presence[], current: Presence | undefined, width: number) {
  const slots = (available: number) => Math.max(1, Math.min(MAX_VISIBLE, Math.floor(available / 152)));
  if (agents.length <= slots(width)) return agents;
  const visible = agents.slice(0, slots(width - 76)); // Leave room for the folded count.
  if (current && !visible.includes(current)) visible[visible.length - 1] = current;
  return visible;
}

type RosterProps = TeamProps & { live: boolean };
function Member({ state, entry, selected, live, onSelect }: RosterProps & { entry: Presence }) {
  const { agent, word, ring, needs } = entry;
  return (
    <button
      type="button"
      className="codebase-team-member"
      aria-current={selected === agent.id || undefined}
      aria-label={`Open ${agent.name} beside editor`}
      aria-description={`${live ? "" : "Last known: "}${word}`}
      title={`${agent.name} · ${live ? word : `last known: ${word}`}`}
      onClick={() => onSelect(agent.id)}
    >
      <Mark
        state={state}
        name={agent.name}
        id={agent.id}
        size="xs"
        ring={!live && ring === "inferring" ? null : ring}
        needs={needs}
      />
      <span className="codebase-team-member-text">
        <span className="codebase-team-name">{agent.name}</span>
        <span className="codebase-team-word">{word}</span>
      </span>
    </button>
  );
}

function TeamResults({ entries, ...member }: RosterProps & { entries: Presence[] }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const matches = useMemo(() => {
    const search = query.trim().toLowerCase();
    const found = search ? entries.filter(({ agent }) => agent.name.toLowerCase().includes(search)) : entries;
    return member.live ? [...found.filter(active), ...found.filter((entry) => !active(entry))] : found;
  }, [entries, member.live, query]);
  const lastPage = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const from = currentPage * PAGE_SIZE;
  const results = matches.slice(from, from + PAGE_SIZE);
  const hasActive = member.live && matches.some(active);
  const list = useRef<HTMLDivElement>(null);
  const changePage = (next: number) => {
    setPage(next);
    if (list.current) list.current.scrollTop = 0;
  };
  return (
    <>
      <input
        className="codebase-team-search"
        type="text"
        role="searchbox"
        autoComplete="off"
        placeholder="Find an agent…"
        aria-label="Find an agent"
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          changePage(0);
        }}
      />
      <div className="codebase-team-results" ref={list}>
        {results.map((entry, i) => (
          <Fragment key={entry.agent.id}>
            {hasActive && (i === 0 || (!active(entry) && active(results[i - 1]!))) && (
              <h3 className="label codebase-team-group">{active(entry) ? "Working or needs you" : "Other agents"}</h3>
            )}
            <Member {...member} entry={entry} />
          </Fragment>
        ))}
        {!results.length && <p className="fact-line codebase-team-empty">No matching agents</p>}
      </div>
      <div className="codebase-team-pages fact-line">
        <span role="status">
          {matches.length ? `${from + 1}–${from + results.length} of ${matches.length}` : "0 matches"}
        </span>
        {lastPage > 0 && (
          <>
            <button
              type="button"
              className="link"
              disabled={currentPage === 0}
              onClick={() => changePage(currentPage - 1)}
            >
              Previous
            </button>
            <button
              type="button"
              className="link"
              disabled={currentPage === lastPage}
              onClick={() => changePage(currentPage + 1)}
            >
              Next
            </button>
          </>
        )}
      </div>
    </>
  );
}

function TeamOverflow({
  entries,
  hidden,
  ...member
}: RosterProps & {
  entries: Presence[];
  hidden: number;
}) {
  const id = useId();
  const layer = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="codebase-team-more"
        popoverTarget={id}
        aria-label={`Browse agents (${hidden} more)`}
      >
        +{hidden}
      </button>
      <div
        ref={layer}
        className="codebase-team-overflow"
        id={id}
        popover="auto"
        role="region"
        aria-label="Codebase team roster"
        onBeforeToggle={(event) => setOpen(event.newState === "open")}
      >
        {open && (
          <TeamResults
            {...member}
            entries={entries}
            onSelect={(agent) => {
              layer.current?.hidePopover();
              member.onSelect(agent);
            }}
          />
        )}
      </div>
    </>
  );
}

function LastSaid({ text }: { text: string }) {
  // This is the last recorded assistant text, not evidence of a reply to the current file or message.
  const sample = text.slice(0, 240).replace(/\s+/g, " ").trim();
  if (!sample) return null;
  const excerpt = `${sample}${text.length > 240 ? "…" : ""}`;
  return (
    <p className="codebase-team-excerpt">
      <span className="label">Last said</span>
      <span title={excerpt}>{excerpt}</span>
    </p>
  );
}

function TeamHeading({ entries, live }: { entries: Presence[]; live: boolean }) {
  const working = entries.filter((entry) => entry.working).length;
  const needs = entries.filter((entry) => entry.needs).length;
  return (
    <div className="codebase-team-heading">
      <h2 className="label">Team</h2>
      {!live ? (
        <span title="Host disconnected; agent states are last known">Offline</span>
      ) : (
        entries.length > 0 && (
          <>
            <span>{working} working</span>
            {needs > 0 && (
              <span className="codebase-team-needs">
                {needs} {needs === 1 ? "needs" : "need"} you
              </span>
            )}
          </>
        )
      )}
    </div>
  );
}

export function CodebaseTeam({ state, selected, onSelect }: TeamProps) {
  const live = useContext(Live);
  const entries = useMemo(() => teamPresence(state), [state]);
  const current = entries.find(({ agent }) => agent.id === selected);
  const [line, width] = useRosterWidth();
  const visible = visibleAgents(entries, current, width);
  const hidden = entries.length - visible.length;
  const member = { state, selected, onSelect, live };
  return (
    <section className="codebase-team" aria-label="Codebase team">
      <div className="codebase-team-line">
        <TeamHeading entries={entries} live={live} />
        <div className="codebase-team-roster" ref={line}>
          {visible.map((entry) => (
            <div className="codebase-team-slot" key={entry.agent.id} data-current={entry === current || undefined}>
              <Member {...member} entry={entry} />
              {entry === current && (
                <button
                  type="button"
                  className="codebase-team-clear"
                  aria-label="Clear agent beside editor"
                  title="Clear agent beside editor"
                  onClick={() => onSelect("")}
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {hidden > 0 && <TeamOverflow {...member} entries={entries} hidden={hidden} />}
          {!entries.length && <p className="fact-line">No agents</p>}
        </div>
      </div>
      {current?.agent.last_text && <LastSaid text={current.agent.last_text} />}
    </section>
  );
}
