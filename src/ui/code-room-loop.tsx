import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RoomAction, RoomEntry } from "../core/code-room.ts";
import type { NetworkDirectory } from "../core/network.ts";
import { showRefusal, type HostState } from "./api.ts";
import { searchRoster } from "./agent-search.ts";
import { roomAudiences, roomPrompt, prepareRoomDraft } from "./code-room-handoff.ts";
import { useDirectory } from "./remote-directory.tsx";
import { codebaseAgent, openSplit, paths } from "./route.ts";
import { composerAnchor, useComposerAnchor } from "./composer-anchor.tsx";
import { revealCodebaseComposer } from "./codebase-compose-events.ts";

type Props = {
  state: HostState;
  directory: NetworkDirectory;
  current: RoomEntry;
  root: string;
  agents: { id: string; name: string }[];
  sessionPath?: string | undefined;
  sessionPeers?: string[];
  close?: () => void;
  chat: (id: string) => void;
  act: (action: RoomAction, success?: () => void) => Promise<void>;
};

function AccessList({ agents, chat, act, directory }: Props) {
  if (!agents.length) return null;
  const audience = roomAudiences(directory);
  return (
    <div className="room-access-list">
      <h3>
        With access <span className="count">{agents.length}</span>
      </h3>
      {agents.map((agent) => (
        <div key={agent.id} className="room-control-row" role="group" aria-label={agent.name}>
          <div className="room-control-item">
            <strong>
              <bdi>{agent.name}</bdi>
            </strong>
            <p>{audience(agent.id).label}</p>
          </div>
          <div className="room-actions">
            <button className="btn small" onClick={() => chat(agent.id)}>
              Open chat
            </button>
            <button className="btn small" onClick={() => act({ type: "remove", agent: agent.id })}>
              Remove access
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function agentChoices({ state, directory }: Props, query: string) {
  const paired = codebaseAgent();
  const audienceFor = roomAudiences(directory);
  const options = searchRoster(state.trajectories, query).map(({ agent }) => {
    const audience = audienceFor(agent.id);
    return {
      ...audience,
      id: agent.id,
      name: agent.name,
      held: agent.held,
      paired: agent.id === paired,
      key: JSON.stringify([agent.id, agent.name, audience.policy]),
    };
  });
  return query.trim()
    ? options
    : options.sort((a, b) => Number(b.paired) - Number(a.paired) || Number(b.publicChat) - Number(a.publicChat));
}

type Choice = ReturnType<typeof agentChoices>[number];
function Candidates({ choices, selected, pick }: { choices: Choice[]; selected: string; pick: (key: string) => void }) {
  return (
    <div className="room-machine-list" role="group" aria-label="Local agents">
      {choices.slice(0, 40).map((item) => (
        <label key={item.id}>
          <input
            type="radio"
            name="room-agent"
            checked={selected === item.key}
            disabled={item.held || !item.known}
            onChange={() => pick(item.key)}
          />
          <strong className="room-control-item">
            <bdi>{item.name}</bdi>
          </strong>
          <span className="room-agent-visibility">
            {item.held ? "On hold · " : item.paired ? "Beside editor · " : ""}
            {item.label}
          </span>
        </label>
      ))}
      {!choices.length && <p>No matching local agents.</p>}
      {choices.length > 40 && <p>Showing 40 of {choices.length}. Search to narrow the list.</p>}
    </div>
  );
}

function useReview(path: string) {
  const [review, set] = useState<{ path: string; text: string }>();
  useEffect(() => {
    let active = true;
    void roomPrompt(path).then(
      (text) => {
        if (active) set({ path, text });
      },
      () => {
        if (active) set({ path, text: "" });
      },
    );
    return () => {
      active = false;
    };
  }, [path]);
  return review?.path === path ? review.text : undefined;
}

function openDraft({ root, chat }: Props, id: string, text: string) {
  if (composerAnchor()) throw new Error("Unanchor the composer to draft a message. Access is already granted.");
  const prepared = prepareRoomDraft(root, id, text);
  chat(id);
  requestAnimationFrame(() => {
    if (codebaseAgent() !== id || composerAnchor()) return;
    revealCodebaseComposer(true);
    if (!prepared) showRefusal("Your existing Codebase draft was kept. Park it or finish it before drafting a review.");
  });
}

function Actions({ props, agent, review }: { props: Props; agent: Choice; review: string | undefined }) {
  const anchor = useComposerAnchor();
  const { error } = useDirectory();
  const granted = props.agents.some((item) => item.id === agent.id);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const grant = { type: "grant", agent: agent.id } as const;
  if (error && !granted)
    return <p role="alert">Can’t verify chat access. Wait for the network directory to reconnect.</p>;
  function start() {
    if (!review || anchor) return;
    function open() {
      if (active.current) openDraft(props, agent.id, review!);
    }
    if (granted) open();
    else void props.act(grant, open);
  }
  return (
    <>
      <div className="room-disclosure">
        <strong>
          <bdi>{agent.name}</bdi> · {agent.label}
        </strong>
        <p>
          Readers can see files in tool results. Anyone who can message this agent may direct its work. Chat access
          stays the same; individual rules can override the network default.
        </p>
      </div>
      {anchor && (
        <p>
          Unanchor the composer from <bdi>{anchor.name}</bdi> to draft a review.
        </p>
      )}
      {review === "" && <p role="alert">Could not prepare a review. You can still grant access and open chat.</p>}
      <div className="room-commit">
        {!granted && (
          <button className="btn small" onClick={() => props.act(grant)}>
            Grant access only
          </button>
        )}
        <button
          key={granted ? "draft" : "grant"}
          className="btn primary"
          disabled={!review || !!anchor}
          onClick={start}
        >
          {granted ? "Draft review request" : "Grant & draft review"}
        </button>
      </div>
    </>
  );
}

// Discover chats from the authenticated directory, never a route embedded
// in a message. A writable conversation is not evidence of a draft grant.
function SharedChats({ directory, current, sessionPeers, close }: Props) {
  const [query, filter] = useState("");
  const machines = new Set([current.host.id, ...(sessionPeers ?? [])]);
  const hosts = directory.peers.filter(
    (p) => machines.has(p.id) && p.owner !== directory.self.owner && p.online && p.available !== false,
  );
  const choices = hosts.flatMap((p) =>
    p.agents
      .filter((a) => a.visibility === "write")
      .map((a) => ({ address: `${p.id}/${a.id}`, name: a.name, owner: p.owner, peer: p.id })),
  );
  if (!directory.online || !choices.length) return null;
  const results = choices.filter((c) =>
    `${c.name} ${c.owner} ${c.peer}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <details className="room-shared-chats">
      <summary>Shared agent chats · {choices.length}</summary>
      <p>
        Read and write as yourself on a participant’s machine. Opening a chat doesn’t share files. Only the agent’s
        owner can grant access to this session.
      </p>
      {choices.length > 6 && (
        <input
          type="search"
          aria-label="Find shared agent chat"
          placeholder="Find agent or machine…"
          value={query}
          onChange={(e) => filter(e.currentTarget.value)}
        />
      )}
      {!results.length && <p>No matching chats.</p>}
      {results.slice(0, 30).map((c) => (
        <div className="room-control-row" key={c.address}>
          <div className="room-control-item">
            <strong>
              <bdi>{c.name}</bdi>
            </strong>
            <p>
              <bdi>{c.owner}</bdi> · <bdi>{c.peer}</bdi>
            </p>
          </div>
          <button
            className="btn small"
            onClick={() => {
              close?.();
              openSplit(paths.remote(c.address));
            }}
          >
            Open in split
          </button>
        </div>
      ))}
      {results.length > 30 && <p>Showing 30. Search to narrow the list.</p>}
    </details>
  );
}
export function AgentAccess(props: Props) {
  const [query, filter] = useState("");
  const options = agentChoices(props, query);
  const [selected, pick] = useState(() => options.find((item) => item.paired)?.key ?? "");
  const agent = options.find((item) => item.key === selected && !item.held && item.known);
  const path = props.sessionPath ?? "";
  const review = useReview(path);
  return (
    <section>
      <AccessList {...props} />
      <SharedChats {...props} />
      <h3>Local agents</h3>
      <input
        type="text"
        aria-label="Find a local agent"
        placeholder="Search local agents…"
        value={query}
        onChange={(event) => {
          filter(event.currentTarget.value);
          pick("");
        }}
      />
      <Candidates choices={options} selected={selected} pick={pick} />
      <p>
        The agent can see participants
        {props.current.repository && ", browse the entire repository"} and read and edit all current and future drafts.
        Participants see its name. Only the host can save here. Shell permissions don’t change.{" "}
        <strong>Access ends after an hour or sooner if you leave or remove it.</strong>
      </p>
      <div className="room-disclosure">
        <strong>{path ? "Request a review of" : "Ask which file to review"}</strong>
        {path && (
          <code>
            <bdi>{path}</bdi>
          </code>
        )}
        <p>Review the message beside the editor before sending. Your existing draft won’t be replaced.</p>
        {review && (
          <details>
            <summary>Preview message</summary>
            {path && (
              <p>The draft uses a fingerprint to identify the file without copying its name into your instructions.</p>
            )}
            <p className="room-message-preview">{review}</p>
          </details>
        )}
      </div>
      {agent && (
        <Actions key={JSON.stringify([props.root, agent.key, path])} props={props} agent={agent} review={review} />
      )}
    </section>
  );
}
