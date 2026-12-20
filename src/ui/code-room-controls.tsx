import { useId, useRef, useState } from "react";
import type { RoomAction, RoomEntry } from "../core/code-room.ts";
import type { NetworkDirectory, Peer } from "../core/network.ts";
import type { HostState } from "./api.ts";
import { ask } from "./controls.tsx";
import { primaryAgents } from "./facts.ts";
import { machineName } from "./remote-directory.tsx";
import "./code-room-controls.css";

type Props = {
  state: HostState;
  directory: NetworkDirectory;
  root: string;
  active: string | null;
  available: string[];
  rooms: RoomEntry[];
  current: RoomEntry | undefined;
  agents: { id: string; name: string }[];
  files: string[];
  join: (room: RoomEntry) => void;
  chat: (id: string) => void;
  act: (action: RoomAction) => Promise<void>;
};

const peerLabel = (peer: Peer) => `${machineName(peer)} · ${peer.owner} · ${peer.id}`;
const identity = ({ id, owner, host, user }: Peer): Peer => ({ id, owner, host, user });

function Choose({
  label,
  options,
  verb,
  empty,
  apply,
}: {
  label: string;
  options: { id: string; name: string }[];
  verb: string;
  empty: string;
  apply: (id: string) => Promise<void>;
}) {
  const [selection, select] = useState<{ id: string; name: string }>();
  const option = options.find((item) => item.id === selection?.id && item.name === selection.name);
  if (!options.length) return <p>{empty}</p>;
  return (
    <div>
      <div className="room-control-row">
        <select
          aria-label={label}
          value={option?.id ?? ""}
          onChange={(event) => select(options.find((item) => item.id === event.currentTarget.value))}
        >
          <option value="" disabled>
            {label}…
          </option>
          {options.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <button
          className="btn primary"
          disabled={!option}
          onClick={async () => {
            if (option) await apply(option.id);
            select(undefined);
          }}
        >
          {verb}
        </button>
      </div>
      {option && (
        <p className="room-control-detail">
          <bdi>{option.name}</bdi>
        </p>
      )}
    </div>
  );
}

function Invite({ directory, current, active, act, repository = false }: Props & { repository?: boolean }) {
  const peers = directory.peers.filter(
    (peer) =>
      directory.online &&
      peer.online &&
      peer.available !== false &&
      peer.id !== directory.self.id &&
      !current?.invited.some((p) => p.id === peer.id),
  );
  return (
    <Choose
      label="Peer to invite"
      verb={current ? "Invite" : "Start and invite"}
      empty={
        current
          ? "No other online machines to invite."
          : "No peers available. Connect another machine to the network to invite it."
      }
      options={peers.map((peer) => ({ id: peer.id, name: peerLabel(peer) }))}
      apply={async (id) => {
        const peer = identity(peers.find((item) => item.id === id)!);
        if (current) await act({ type: "invite", peer });
        else if (active) await act({ type: "create", path: active, peer, repository });
      }}
    />
  );
}

function End({ room, act }: { room: RoomEntry; act: Props["act"] }) {
  async function end() {
    if (
      await ask(
        `End ${room.title}?`,
        "Everyone will lose access. Unsaved drafts will be discarded. Files already saved to disk won’t change.",
        "End for everyone",
      )
    )
      await act({ type: "end", room });
  }
  return (
    <button className="btn small room-control-end" onClick={end}>
      End session
    </button>
  );
}

function Disclosure({ repository }: { repository: boolean }) {
  return (
    <p>
      {repository ? (
        <>
          Invited machines and their authorized agents can browse all regular Git-tracked paths under this root and edit
          shared drafts. Paths are fixed at session start. Files load on demand, including uncommitted changes on disk.
          Switching branches can share new contents at these paths. Only text files up to 128K UTF-16 units with
          consistent line endings can open.{" "}
        </>
      ) : (
        <>Invited machines and their authorized agents can read and edit all drafts you share now or later. </>
      )}
      Check for secrets. Revoking access won’t erase copies.
    </p>
  );
}

function Start(props: Props) {
  const [repository, share] = useState(false);
  return (
    <>
      <label className="room-control-row">
        Share
        <select
          aria-label="Session scope"
          value={repository ? "repository" : "files"}
          onChange={(e) => share(e.currentTarget.value === "repository")}
        >
          <option value="files">Selected files</option>
          <option value="repository">Entire repository</option>
        </select>
      </label>
      {repository && (
        <code>
          Root: <bdi>{props.root}</bdi>
        </code>
      )}
      <Disclosure repository={repository} />
      <Invite {...props} repository={repository} key={String(repository)} />
    </>
  );
}

function Lobby(props: Props) {
  const { active, available, rooms, directory, join, act } = props;
  return (
    <>
      {rooms.length > 0 && (
        <section>
          <h3>Invitations & hosted sessions</h3>
          <p>Joining shares your presence and edits with participants and their authorized agents.</p>
          {rooms.map((room) => {
            const local = room.host.id === directory.self.id;
            return (
              <div className="room-control-row" key={`${room.host.id}:${room.id}`} role="group" aria-label={room.title}>
                <div className="room-control-item">
                  <strong>
                    <bdi>{room.title}</bdi>
                    {room.repository && " · Entire repository"}
                  </strong>
                  <p className="room-control-detail">
                    {local ? ["You host", room.root].filter(Boolean).join(" · ") : peerLabel(room.host)}
                  </p>
                </div>
                <button className="btn small primary" onClick={() => join(room)}>
                  {local ? "Resume" : "Join"}
                </button>
                {local ? (
                  <End room={room} act={act} />
                ) : (
                  <button className="btn small" onClick={() => act({ type: "dismiss", room })}>
                    Dismiss
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}
      <section>
        <h3>Start a session</h3>
        {active && <code>{active}</code>}
        {active && available.includes(active) ? (
          <Start {...props} key={JSON.stringify([props.root, active])} />
        ) : (
          <p>
            {active
              ? "Choose a saved, conflict-free file with at most 128K UTF-16 units."
              : "Open a saved file to share it with a peer."}
          </p>
        )}
      </section>
    </>
  );
}

function HostTools(props: Props & { current: RoomEntry }) {
  const { current, act, available, files } = props;
  return (
    <>
      <section>
        <h3>Invited machines</h3>
        {current.repository && (
          <code>
            Root: <bdi>{current.root}</bdi>
          </code>
        )}
        <Disclosure repository={!!current.repository} />
        {current.invited.map((peer) => (
          <div key={peer.id} className="room-control-row" role="group" aria-label={machineName(peer)}>
            <div className="room-control-item">
              <bdi>{peerLabel(peer)}</bdi>
            </div>
            <button className="btn small" onClick={() => act({ type: "revoke", peer: identity(peer) })}>
              Revoke invite
            </button>
          </div>
        ))}
        <Invite {...props} />
      </section>
      {!current.repository && (
        <section>
          <h3>Shared files</h3>
          {files.map((path) => (
            <code key={path}>{path}</code>
          ))}
          <p>Every invited machine and its authorized agents can read and edit each file you add.</p>
          <Choose
            label="Saved file"
            verb="Add file"
            empty="No other saved tabs available."
            options={available.filter((path) => !files.includes(path)).map((path) => ({ id: path, name: path }))}
            apply={(path) => act({ type: "add", path })}
          />
        </section>
      )}
    </>
  );
}

function AgentAccess({ agents, state, act, chat, current }: Props) {
  const choices = primaryAgents(state).filter((agent) => !agents.some((item) => item.id === agent.id));
  return (
    <section>
      <h3>Your local agents</h3>
      <p>
        {current?.repository && "Granted agents can browse the entire shared repository. "}
        Agents can see participants and edit all current and future drafts, but can’t save through the session. Their
        names are visible in the session. Access ends after an hour, when you leave or when you remove it. Existing
        shell permissions don’t change.
      </p>
      {agents.map((agent) => (
        <div key={agent.id} className="room-control-row" role="group" aria-label={agent.name}>
          <strong className="room-control-item">
            <bdi>{agent.name}</bdi>
          </strong>
          <button className="btn small" onClick={() => chat(agent.id)}>
            Open chat
          </button>
          <button className="btn small" onClick={() => act({ type: "remove", agent: agent.id })}>
            Remove access
          </button>
        </div>
      ))}
      <Choose
        label="Local agent"
        verb="Grant access"
        options={choices}
        empty="No other local agents available."
        apply={(agent) => act({ type: "grant", agent })}
      />
      <p>
        Granting access doesn’t send a message. Open chat beside the editor and ask the agent to send{" "}
        <code>POST /api/ops/code_room</code> with <code>{"{}"}</code> to list its grants.
      </p>
    </section>
  );
}

function Manage(props: Props & { current: RoomEntry }) {
  const { current, directory, act } = props;
  const local = current.host.id === directory.self.id;
  return (
    <>
      <section className="room-control-row">
        <div className="room-control-item">
          <h3>
            <bdi>{current.title}</bdi>
            {current.repository && " · Entire repository"}
          </h3>
          <p className="room-control-detail">{local ? "You host" : `Hosted by ${peerLabel(current.host)}`}</p>
        </div>
        {local && <End room={current} act={act} />}
      </section>
      <AgentAccess {...props} />
      {local && <HostTools {...props} />}
    </>
  );
}

export function RoomControls(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, show] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  const { current, directory, rooms } = props;
  const invitations = rooms.filter((room) => room.host.id !== directory.self.id).length;
  function close() {
    dialog.current?.close();
  }
  async function act(action: RoomAction) {
    wait(true);
    fail("");
    try {
      await props.act(action);
      if (action.type === "create" || (action.type === "end" && current)) close();
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        className="btn small room-control-trigger"
        aria-label="Sessions"
        aria-description={current ? "Manage session" : `${invitations} invitations`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={current ? "Manage session" : `Code sessions · ${invitations} invitations`}
        onClick={() => {
          fail("");
          show(true);
          dialog.current?.showModal();
        }}
      >
        Sessions
        {!current && invitations > 0 && (
          <span className="count" aria-hidden="true">
            {invitations}
          </span>
        )}
      </button>
      <dialog
        className="room-controls"
        ref={dialog}
        aria-labelledby={title}
        onClose={() => show(false)}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id={title}>Code sessions</h2>
          <button className="btn small" onClick={close}>
            Close
          </button>
        </header>
        {open && (
          <>
            <div className="room-control-body">
              <fieldset disabled={pending}>
                {current ? (
                  <Manage
                    {...props}
                    key={current.id}
                    current={current}
                    act={act}
                    chat={(id) => {
                      close();
                      props.chat(id);
                    }}
                  />
                ) : (
                  <Lobby
                    {...props}
                    act={act}
                    join={(room) => {
                      close();
                      props.join(room);
                    }}
                  />
                )}
              </fieldset>
            </div>
            <footer>
              {error && <p role="alert">{error}</p>}
              <p role="status">
                {pending
                  ? "Updating session…"
                  : "Only the host can save to disk. Sessions expire after an hour of inactivity."}
              </p>
            </footer>
          </>
        )}
      </dialog>
    </>
  );
}
