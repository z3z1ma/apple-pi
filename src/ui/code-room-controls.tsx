import { CodeIcon } from "./codebase-tools.tsx";
import { useId, useRef, useState } from "react";
import type { RoomAction, RoomEntry } from "../core/code-room.ts";
import type { NetworkDirectory } from "../core/network.ts";
import type { HostState } from "./api.ts";
import { networkPeer } from "./network-scope.ts";
import { ask } from "./controls.tsx";
import { primaryAgents } from "./facts.ts";
import { Start, Machine, HostAccess } from "./code-room-share.tsx";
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

function RemoteLobby({ directory }: Pick<Props, "directory">) {
  const source = directory.codeRoomSource;
  return (
    <section>
      <h3>
        Join as <bdi>{directory.self.id}</bdi>
      </h3>
      {source ? (
        <p>
          Only sessions hosted by <bdi>{source}</bdi> appear here. In that workspace, open Codebase → Sessions and
          invite this machine or open a session to the network.
        </p>
      ) : (
        <p>
          Update Apple Pi on <bdi>{directory.self.id}</bdi> to join sessions from this workspace.
        </p>
      )}
    </section>
  );
}

function Lobby(props: Props) {
  const { active, rooms, directory, join, act } = props;
  return (
    <>
      {networkPeer && <RemoteLobby directory={directory} />}
      {rooms.length > 0 && (
        <section>
          <h3>
            Available sessions <span className="count">{rooms.length}</span>
          </h3>
          <div className="room-offers">
            {rooms.map((room) => {
              const local = room.host.id === directory.self.id;
              return (
                <div
                  className="room-control-row"
                  key={`${room.host.id}:${room.id}`}
                  role="group"
                  aria-label={room.title}
                >
                  <div className="room-control-item">
                    <strong>
                      <bdi>{room.title}</bdi>
                    </strong>
                    <p>
                      {local ? "You host · " : ""}
                      {room.open ? "Open to network" : "Invite only"} ·{" "}
                      {room.repository ? "Entire repository" : "Shared files"}
                    </p>
                    {local ? (
                      <code>
                        <bdi>{room.root}</bdi>
                      </code>
                    ) : (
                      <Machine peer={room.host} />
                    )}
                  </div>
                  <div className="room-actions">
                    <button className="btn primary" onClick={() => join(room)}>
                      {local ? "Resume" : "Join"}
                    </button>
                    {local ? (
                      <End room={room} act={act} />
                    ) : (
                      !networkPeer &&
                      !room.open && (
                        <button className="btn small" onClick={() => act({ type: "dismiss", room })}>
                          Dismiss
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p>Joining shares your presence and edits with participants and their authorized agents.</p>
        </section>
      )}
      {!networkPeer && <Start {...props} key={JSON.stringify([props.root, active])} />}
    </>
  );
}

function SharedFiles({ act, available, files, local }: Props & { local: boolean }) {
  return (
    <section>
      <h3>
        Shared files <span className="count">{files.length}</span>
      </h3>
      <div className="room-scope">
        {!files.length && <p>No shared files loaded.</p>}
        {files.map((path) => (
          <code key={path}>
            <bdi>{path}</bdi>
          </code>
        ))}
      </div>
      {local && (
        <>
          <p>Every participant and their authorized agents can read and edit each file you add.</p>
          <Choose
            label="Saved file"
            verb="Add file"
            empty="No other saved tabs available."
            options={available.filter((path) => !files.includes(path)).map((path) => ({ id: path, name: path }))}
            apply={(path) => act({ type: "add", path })}
          />
        </>
      )}
    </section>
  );
}

function AgentAccess({ agents, state, act, chat, current }: Props) {
  const choices = primaryAgents(state).filter((agent) => !agents.some((item) => item.id === agent.id));
  return (
    <section>
      <h3>
        Your local agents <span className="count">{agents.length}</span>
      </h3>
      <p>
        Agents can see participants{current?.repository && ", browse the entire repository"} and edit all current and
        future drafts. Participants see agent names. Agents can’t save through the session. Shell permissions don’t
        change.
      </p>
      <p>
        <strong>Access lasts up to one hour.</strong> It ends sooner if you leave or remove access. Granting access
        doesn’t send a message.
      </p>
      {agents.length > 0 && (
        <div className="room-access-list">
          {agents.map((agent) => (
            <div key={agent.id} className="room-control-row" role="group" aria-label={agent.name}>
              <strong className="room-control-item">
                <bdi>{agent.name}</bdi>
              </strong>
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
      )}
      <Choose
        label="Local agent"
        verb="Grant access"
        options={choices}
        empty="No other local agents available."
        apply={(agent) => act({ type: "grant", agent })}
      />
      <details>
        <summary>How to start working with an agent</summary>
        <p>
          Open chat beside the editor and ask the agent to send <code>POST /api/ops/code_room</code> with{" "}
          <code>{"{}"}</code> to list its grants.
        </p>
      </details>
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
          </h3>
          {local ? (
            <>
              <p>You host · {current.repository ? "Entire repository" : "Shared files"}</p>
              <code>
                <bdi>{current.root}</bdi>
              </code>
            </>
          ) : (
            <>
              <p>
                {current.repository ? "Entire repository" : "Shared files"} ·{" "}
                {current.open ? "Open to network" : "Invite only"} · Hosted by
              </p>
              <Machine peer={current.host} />
            </>
          )}
        </div>
        {local && <End room={current} act={act} />}
        <p className="room-follow">
          Select a participant in the editor to follow their cursor. Select them again to stop.
        </p>
      </section>
      {!current.repository && <SharedFiles {...props} local={local} />}
      {local && <HostAccess {...props} />}
      {!networkPeer && <AgentAccess {...props} />}
    </>
  );
}

const actionNotices: Partial<Record<RoomAction["type"], string>> = {
  grant: "Access granted. Open chat to ask the agent to join.",
  remove: "Agent access removed.",
  revoke: "Machine invite revoked.",
  invite: "Invitations sent.",
  add: "File shared with the session.",
};

export function RoomControls(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, show] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const { current, rooms } = props;
  const availableCount = rooms.length;
  function close() {
    dialog.current?.close();
  }
  async function act(action: RoomAction) {
    wait(true);
    notify("");
    fail("");
    try {
      await props.act(action);
      const message = actionNotices[action.type];
      if (message) notify(message);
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
        aria-description={current ? "Manage session" : `${availableCount} available sessions`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={current ? "Manage session" : `Code sessions · ${availableCount} available`}
        onClick={() => {
          fail("");
          notify("");
          show(true);
          dialog.current?.showModal();
        }}
      >
        <CodeIcon name="sessions" />
        <span>Sessions</span>
        {!current && availableCount > 0 && (
          <span className="count" aria-hidden="true">
            {availableCount}
          </span>
        )}
      </button>
      <dialog
        className="room-controls room-sessions"
        ref={dialog}
        aria-labelledby={title}
        onClose={() => show(false)}
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id={title}>Code sessions</h2>
          <button className="btn small" disabled={pending} onClick={close}>
            Close
          </button>
        </header>
        {open && (
          <>
            <div className="room-control-body" key={current?.id}>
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
              <p role="status">{pending ? "Updating session…" : notice}</p>
              <p>Only the host can save a synced draft to disk. Sessions expire after an hour of inactivity.</p>
            </footer>
          </>
        )}
      </dialog>
    </>
  );
}
