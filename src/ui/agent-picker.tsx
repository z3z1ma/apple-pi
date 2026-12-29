import {
  Fragment,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { searchAgents, searchRoster } from "./agent-search.ts";
import { activity, Live } from "./facts.ts";
import { HumanMark, Mark } from "./marks.tsx";
import { useViewRoot } from "./view-root.ts";
import "./agent-picker.css";

type Person = { id: string; label: string };
type Props = {
  state: HostState | undefined;
  label: string;
  placeholder?: string;
  title?: string;
  selected: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  agents?: TrajectoryInfo[];
  people?: Person[];
  icon?: ReactNode;
  onNew?: () => void;
  clearLabel?: string;
  roster?: boolean;
  describeAgent?: (id: string) => string;
  footer?: (close: () => void) => ReactNode;
};

type Row = Person & { group: string; match?: ReturnType<typeof searchAgents>[number] };
export function AgentName({ name, positions }: { name: string; positions: Set<number> }) {
  if (!positions.size) return name;
  return Array.from(name, (char, i) =>
    positions.has(i) ? (
      <mark className="agent-match" key={i}>
        {char}
      </mark>
    ) : (
      char
    ),
  );
}

const matchKinds = ["Exact name", "Prefix", "In name", "Fuzzy name", "Purpose"];

function relevance(match: NonNullable<Row["match"]>) {
  return [matchKinds[match.kind], match.group, match.local && "This folder"].filter(Boolean).join(" · ");
}

function purposeExcerpt(text: string, query: string) {
  const start = text.toLowerCase().indexOf(query.toLowerCase());
  if (start < 0) return text;
  const end = start + query.length;
  const before = Array.from(text.slice(0, start));
  return (
    <>
      {before.length > 10 && "…"}
      {before.slice(-10).join("")}
      <mark className="agent-match">{text.slice(start, end)}</mark>
      {text.slice(end, end + 160)}
    </>
  );
}

function agentDescription(match: NonNullable<Row["match"]>, query: string) {
  const { agent } = match;
  const origin = agent.parent || agent.started_by;
  const detail = (agent.purpose || agent.last_text || agent.cwd).slice(0, 240);
  return (
    <small title={detail}>
      {query && match.kind === 4 && agent.purpose ? (
        purposeExcerpt(agent.purpose, query)
      ) : (
        <>
          {origin && `↳ ${origin} · `}
          {detail}
        </>
      )}
    </small>
  );
}

export function AgentDetails({
  state,
  match,
  query = "",
  note,
}: {
  state: HostState;
  match: NonNullable<Row["match"]>;
  query?: string;
  note?: string | undefined;
}) {
  const live = useContext(Live);
  const { agent, positions } = match;
  const { word, ring, needs } = activity(state, agent, Date.now());
  return (
    <>
      <Mark state={state} name={agent.name} id={agent.id} size="sm" ring={live ? ring : null} needs={live && needs} />
      <span className="agent-picker-copy">
        <span>
          <b title={agent.name}>
            <AgentName name={agent.name} positions={positions} />
          </b>
          <small>{live ? word : "offline"}</small>
        </span>
        {query && <small className="agent-relevance">{relevance(match)}</small>}
        {note && <small className="agent-picker-note">{note}</small>}
        {agentDescription(match, query)}
      </span>
    </>
  );
}

function options(props: Props, query: string, root: string): Row[] {
  const people = (props.people ?? []).filter((p) => p.label.toLowerCase().includes(query.trim().toLowerCase()));
  const pool = props.agents ?? props.state?.trajectories ?? [];
  const agents = props.roster ? searchRoster(pool, query) : searchAgents(pool, query, root);
  const rows: Row[] = agents.map((match) => ({
    id: match.agent.id,
    label: match.agent.name,
    group: query.trim() ? "Agents" : match.group,
    match,
  }));
  const persons = people.map((p) => ({ ...p, group: "People" }));
  return query.trim() && agents[0]?.kind === 0 ? [...rows, ...persons] : [...persons, ...rows];
}

function useActiveRow(rows: Row[]) {
  // Pin even the implicit first choice by identity. Live updates may reorder
  // results, but only editing the query should auto-select another recipient.
  const [active, setActive] = useState<string | null | undefined>(undefined);
  if (active === undefined) setActive(rows[0]?.id ?? null);
  const index = rows.findIndex((row) => row.id === active);
  if (active != null && index < 0) setActive(null);
  return { index, setActive };
}

function isPickerKey(event: KeyboardEvent<HTMLInputElement>) {
  return !event.nativeEvent.isComposing && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey;
}

function nextRowIndex(key: string, index: number, step: number, length: number) {
  if (index < 0) return key === "End" || key === "ArrowUp" || key === "PageUp" ? length - 1 : 0;
  return Math.min(length - 1, Math.max(0, index + step));
}

export function AgentPickerResults(props: Props) {
  const root = useViewRoot();
  const [query, setQuery] = useState("");
  const pressed = useRef<string | null>(null);
  const [limit, setLimit] = useState(40);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(
    () => options(props, query, root),
    [props.agents, props.roster, props.people, props.state?.trajectories, query, root],
  );
  const { index, setActive } = useActiveRow(rows);
  const optionId = (row: Row) => `${id}-${encodeURIComponent(row.id)}`;
  const current = rows[index];
  const note = props.describeAgent ?? (() => "");
  const shown = Math.max(index + 1, limit);
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current?.id, index]);
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (!isPickerKey(event)) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 6, PageUp: -6, Home: -rows.length, End: rows.length }[
      event.key
    ];
    if (step === undefined && event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    if (!rows.length || props.disabled) return;
    if (step === undefined) {
      if (current && !event.repeat) props.onSelect(current.id);
      return;
    }
    setActive(rows[nextRowIndex(event.key, index, step, rows.length)]!.id);
  }
  return (
    <>
      <div className="agent-picker-query">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="4.5" />
          <path d="m10 10 4 4" />
        </svg>
        <input
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={id}
          aria-activedescendant={current ? optionId(current) : undefined}
          autoComplete="off"
          spellCheck={false}
          aria-label="Find an agent"
          placeholder={props.people ? "Find a person or agent…" : "Search name or purpose…"}
          value={query}
          onKeyDown={keys}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(undefined);
            pressed.current = null;
            setLimit(40);
            list.current?.scrollTo(0, 0);
          }}
        />
        <small role="status">{rows.length}</small>
      </div>
      {props.onNew && (
        <button type="button" className="agent-picker-new" onClick={props.onNew}>
          <span aria-hidden="true">＋</span> New agent
        </button>
      )}
      <div
        className="agent-picker-list"
        id={id}
        ref={list}
        role="listbox"
        aria-label={props.label}
        onScroll={(event) => {
          const node = event.currentTarget;
          if (node.scrollHeight - node.scrollTop - node.clientHeight < 150 && shown < rows.length) setLimit(shown + 40);
        }}
      >
        {rows.slice(0, shown).map((row, i) => (
          <Fragment key={row.id}>
            {rows[i - 1]?.group !== row.group && (
              <div role="presentation" className="label">
                {row.group}
              </div>
            )}
            <div
              id={optionId(row)}
              aria-posinset={i + 1}
              aria-setsize={rows.length}
              role="option"
              aria-label={row.label}
              aria-description={[query.trim() && row.match ? relevance(row.match) : row.group, note(row.id)]
                .filter(Boolean)
                .join(" · ")}
              aria-selected={row === current}
              aria-current={row.id === props.selected || undefined}
              onPointerDown={() => {
                pressed.current = row.id;
              }}
              onPointerCancel={() => {
                pressed.current = null;
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                const down = pressed.current;
                pressed.current = null;
                // Touch capture can deliver the click to a row that moved away.
                // Assistive activation has no pointer coordinates or click count.
                if (
                  event.detail &&
                  (down !== row.id ||
                    !event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY)))
                )
                  return;
                if (!props.disabled) props.onSelect(row.id);
              }}
            >
              {props.state && row.match ? (
                <AgentDetails state={props.state} match={row.match} query={query.trim()} note={note(row.id)} />
              ) : (
                <>
                  <HumanMark size="sm" />
                  <b title={row.label}>{row.label}</b>
                </>
              )}
              {row.id === props.selected && <span aria-hidden="true">✓</span>}
            </div>
          </Fragment>
        ))}
        {!rows.length && (
          <p role="presentation">{query ? "No matches" : props.roster ? "No agents yet" : "No conversations yet"}</p>
        )}
      </div>
      <PickerFoot {...props} />
    </>
  );
}

function PickerFoot(props: Props) {
  if (props.roster && !(props.clearLabel && props.selected)) return null;
  return (
    <div className="agent-picker-foot">
      {!props.roster && "Find other agents by full name or a 4-character prefix."}
      {props.clearLabel && props.selected && (
        <button type="button" className="link" onClick={() => props.onSelect("")}>
          {props.clearLabel}
        </button>
      )}
    </div>
  );
}
function selection(props: Props) {
  const { state, selected, placeholder } = props;
  const agent = (props.agents ?? state?.trajectories)?.find((a) => a.id === selected);
  const person = props.people?.find((p) => p.id === selected);
  const title = agent?.name ?? person?.label ?? placeholder ?? "Choose an agent…";
  return { agent, person, title };
}

export function AgentPicker(props: Props) {
  const { state, label, disabled, onNew } = props;
  const id = useId();
  const layer = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { agent, person, title } = selection(props);
  const close = () => layer.current?.hidePopover();
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="btn small agent-picker-trigger"
        disabled={disabled}
        popoverTarget={id}
        aria-label={label}
        aria-description={title}
        aria-expanded={open}
        title={props.title ?? `${label} · ${title}`}
      >
        {props.icon}
        {agent && <Mark state={state} name={agent.name} id={agent.id} size="xs" />}
        {person && <HumanMark size="xs" />}
        <span className="agent-picker-label">{title}</span>
        <span aria-hidden="true">▾</span>
      </button>
      <div
        ref={layer}
        className="agent-picker"
        id={id}
        popover="auto"
        role="region"
        aria-label={label}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          close();
          trigger.current?.focus({ preventScroll: true });
        }}
        onBeforeToggle={(event) => setOpen(event.newState === "open")}
        onToggle={(event) => {
          if (event.newState === "open") layer.current?.querySelector("input")?.focus({ preventScroll: true });
        }}
      >
        {open && props.footer?.(close)}
        {open && (
          <AgentPickerResults
            {...props}
            onSelect={(id) => {
              close();
              props.onSelect(id);
            }}
            {...(onNew && {
              onNew: () => {
                close();
                onNew();
              },
            })}
          />
        )}
      </div>
    </>
  );
}
