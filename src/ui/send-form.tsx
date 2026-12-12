import { personalKey } from "./identity.ts";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { withReferences } from "../references.ts";
import { operation, type HostState, type TrajectoryInfo } from "./api.ts";
import { busy } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { decodePreference, numberMap } from "./preferences.ts";
import { RefChip } from "./words.tsx";
import "./send-form.css";

const RECENT = "apple-pi-recent-reference-recipients";
const recent = () => decodePreference(localStorage.getItem(personalKey(RECENT)), numberMap, {});

// Exact names first, then prefix, substring and finally ordered characters (as in the command palette).
function fit(name: string, query: string) {
  const label = name.toLowerCase();
  if (label === query) return 0;
  if (label.startsWith(query)) return 1;
  if (label.includes(query)) return 2;
  let at = 0;
  for (const c of query.replace(/\s/g, "")) {
    at = label.indexOf(c, at) + 1;
    if (!at) return Infinity;
  }
  return 3;
}

const activityAt = (agent: TrajectoryInfo) => agent.last_entry_at ?? agent.created_at;

function ranked(agents: TrajectoryInfo[], text: string, used: Record<string, number>) {
  const query = text.trim().toLowerCase();
  return agents
    .map((agent) => ({ agent, fit: fit(agent.name, query) }))
    .filter((row) => Number.isFinite(row.fit))
    .sort(
      (a, b) =>
        a.fit - b.fit ||
        (used[b.agent.id] ?? 0) - (used[a.agent.id] ?? 0) ||
        activityAt(b.agent).localeCompare(activityAt(a.agent)) ||
        a.agent.name.localeCompare(b.agent.name),
    )
    .map(({ agent }) => agent);
}

export function SendForm({
  from,
  reference,
  state,
}: {
  from: string;
  reference: string | null;
  state?: HostState | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const messageInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(true);
  const [active, setActive] = useState<string | null>(null);
  const [used, setUsed] = useState(recent);
  const others = state?.trajectories.filter((t) => t.name !== from) ?? [];
  const rows = ranked(others, query, used);
  const highlighted = rows.find((agent) => agent.id === active) ?? rows[0];
  const recipient = others.find((agent) => agent.name === query);
  const optionId = (agent: TrajectoryInfo) => `${listId}-${agent.id}`;

  function choose(agent: TrajectoryInfo) {
    setQuery(agent.name);
    setExpanded(false);
    setActive(null);
    messageInput.current?.focus();
  }
  function move(direction: number) {
    setExpanded(true);
    if (!rows.length) return;
    const at = expanded && highlighted ? rows.indexOf(highlighted) : direction > 0 ? -1 : 0;
    const next = rows[(at + direction + rows.length) % rows.length]!;
    setActive(next.id);
    requestAnimationFrame(() => document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" }));
  }
  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        move(event.key === "ArrowDown" ? 1 : -1);
        return;
      case "Enter":
        event.preventDefault();
        if (highlighted) choose(highlighted);
        return;
      case "Escape":
        if (expanded) {
          event.preventDefault();
          event.stopPropagation();
          setExpanded(false);
        }
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!reference || !recipient || form.hasAttribute("aria-busy")) return;
    const words = messageInput.current?.value.trim() ?? "";
    const message = withReferences(words, [reference], true);
    if (!(await busy(form, operation("send", { to: [recipient.name], message })))) return;
    const next = { ...recent(), [recipient.id]: Date.now() };
    localStorage.setItem(personalKey(RECENT), JSON.stringify(next));
    setUsed(next);
    setQuery("");
    setActive(null);
    form.reset();
    ref.current?.hidePopover();
  }
  return (
    <div
      popover="auto"
      id="send-form"
      className="entry-form"
      ref={ref}
      onToggle={(e) => {
        setExpanded(true);
        if (e.newState !== "open") return;
        setUsed(recent());
        setActive(null);
        input.current?.focus();
        input.current?.select();
        list.current?.scrollTo(0, 0);
      }}
    >
      <form className="form send-ref" onSubmit={submit}>
        <span className="label">Send to an agent</span>
        {reference && <RefChip value={reference} />}
        <div className="recipient-picker">
          <input
            ref={input}
            name="to"
            role="combobox"
            aria-label="Send to"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-activedescendant={expanded && highlighted ? optionId(highlighted) : undefined}
            autoComplete="off"
            placeholder="Find an agent…"
            value={query}
            required
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(null);
              setExpanded(true);
              list.current?.scrollTo(0, 0);
            }}
            onFocus={() => setExpanded(true)}
            onClick={() => setExpanded(true)}
            onBlur={(e) => {
              // Keep the Send button in place if a fully typed name is submitted by clicking it.
              if (e.relatedTarget instanceof HTMLButtonElement && e.relatedTarget.type === "submit") return;
              setExpanded(false);
            }}
            onKeyDown={navigate}
          />
          <ul
            ref={list}
            id={listId}
            className="recipient-options"
            role="listbox"
            aria-label="Agents"
            hidden={!expanded}
          >
            {rows.length === 0 && (
              <li className="recipient-empty" role="presentation">
                No matching agents
              </li>
            )}
            {rows.map((agent) => (
              <li
                key={agent.id}
                id={optionId(agent)}
                role="option"
                aria-label={agent.name}
                aria-selected={agent === highlighted}
                onMouseMove={() => setActive(agent.id)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(agent)}
              >
                <Mark state={state} name={agent.name} size="xs" />
                <span className="recipient-name">{agent.name}</span>
                {agent.purpose && <span className="recipient-purpose">{agent.purpose}</span>}
              </li>
            ))}
          </ul>
        </div>
        <input ref={messageInput} name="message" className="words" placeholder="Message" aria-label="Message" />
        <div className="row">
          <button type="submit" className="btn primary" disabled={!recipient}>
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
