import { searchAgents } from "./agent-search.ts";
import { AgentDetails } from "./agent-picker.tsx";
import { useViewRoot } from "./view-root.ts";
import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { withReferences } from "../references.ts";
import { operation, type HostState, type TrajectoryInfo } from "./api.ts";
import { busy } from "./facts.ts";
import { RefChip } from "./words.tsx";
import "./send-form.css";

function useRecipients(
  state: HostState | undefined,
  from: string,
  open: boolean,
  query: string,
  active: string | null,
) {
  const root = useViewRoot();
  const rows = useMemo(
    () => (open ? searchAgents(state?.trajectories ?? [], query, root).filter(({ agent }) => agent.name !== from) : []),
    [open, state?.trajectories, query, root, from],
  );
  const highlighted = rows.find(({ agent }) => agent.id === active) ?? rows[0];
  const recipient = rows.find(({ agent }) => agent.name === query)?.agent;
  return { rows, highlighted, recipient };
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
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [active, setActive] = useState<string | null>(null);
  const { rows, highlighted, recipient } = useRecipients(state, from, open, query, active);
  const optionId = (agent: TrajectoryInfo) => `${listId}-${agent.id}`;

  function choose(agent: TrajectoryInfo) {
    setQuery(agent.name);
    setExpanded(false);
    setActive(null);
    messageInput.current?.focus({ preventScroll: true });
  }
  function move(direction: number) {
    setExpanded(true);
    if (!rows.length) return;
    const at = expanded && highlighted ? rows.indexOf(highlighted) : direction > 0 ? -1 : 0;
    const next = rows[(at + direction + rows.length) % rows.length]!.agent;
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
        if (highlighted) choose(highlighted.agent);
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
        setOpen(e.newState === "open");
        setExpanded(true);
        if (e.newState !== "open") return;
        setActive(null);
        input.current?.focus({ preventScroll: true });
        input.current?.select();
        list.current?.scrollTo(0, 0);
      }}
    >
      <form className="form send-ref" onSubmit={submit}>
        <h2>Send to an agent</h2>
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
            aria-activedescendant={expanded && highlighted ? optionId(highlighted.agent) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search name or purpose…"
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
              // Keep the action row under the pointer until the click lands.
              if (e.relatedTarget instanceof HTMLButtonElement && e.relatedTarget.form === e.currentTarget.form) return;
              setExpanded(false);
            }}
            onKeyDown={navigate}
          />
          <ul
            ref={list}
            id={listId}
            className="recipient-options agent-picker-list"
            role="listbox"
            aria-label="Agents"
            hidden={!expanded}
          >
            {rows.length === 0 && (
              <li className="recipient-empty" role="presentation">
                No matching agents
              </li>
            )}
            {state &&
              rows.map((match) => {
                const { agent, group } = match;
                return (
                  <li
                    key={agent.id}
                    id={optionId(agent)}
                    role="option"
                    aria-label={agent.name}
                    aria-description={group}
                    aria-selected={agent === highlighted?.agent}
                    onMouseMove={() => setActive(agent.id)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(agent)}
                  >
                    <AgentDetails state={state} match={match} />
                  </li>
                );
              })}
          </ul>
        </div>
        <input
          ref={messageInput}
          name="message"
          className="words"
          placeholder="Add a note (optional)"
          aria-label="Message"
          onKeyDown={(e) => {
            // Holding Enter to choose an agent must not send the entry too.
            if (e.key === "Enter" && e.repeat) e.preventDefault();
          }}
        />
        <div className="row">
          <button type="button" className="btn" popoverTarget="send-form" popoverTargetAction="hide">
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!recipient || !reference}>
            {recipient ? `Send to ${recipient.name}` : "Send"}
          </button>
        </div>
      </form>
    </div>
  );
}
