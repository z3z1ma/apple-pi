import type { RoomAction, RoomEntry } from "../core/code-room.ts";
import type { NetworkDirectory } from "../core/network.ts";
import { networkPeer } from "./network-scope.ts";
import { ask } from "./controls.tsx";
import { type AgentSession, SessionAgents } from "./code-room-loop.tsx";
import { AddFile } from "./code-room-add.tsx";
import { Start, Machine, HostAccess } from "./code-room-share.tsx";
import { RoomDialog } from "./room-dialog.tsx";

type Props = {
  directory: NetworkDirectory;
  root: string;
  active: string | null;
  available: string[];
  rooms: RoomEntry[];
  current: RoomEntry | undefined;
  agents: { id: string; name: string }[];
  files: string[];
  sessionPath?: string | undefined;
  sessionPeers?: string[];
  selection: AgentSession["selection"];
  close?: () => void;
  join: (room: RoomEntry) => void;
  act: (action: RoomAction) => Promise<void>;
};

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
          <p>
            Joining shares your presence and edits with participants and their authorized agents. Switching tabs keeps
            you connected until you choose Leave session or close this page.
          </p>
        </section>
      )}
      {!networkPeer && <Start {...props} key={JSON.stringify([props.root, active])} />}
    </>
  );
}

function SharedFiles({ act, available, files, local, current }: Props & { local: boolean }) {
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
      {local && current?.root && !networkPeer && (
        <AddFile key={current.root} root={current.root} available={available} files={files} act={act} />
      )}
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
      {networkPeer ? (
        <section>
          <p>To grant agent access, join the session from your local workspace.</p>
        </section>
      ) : (
        <SessionAgents {...props} />
      )}
    </>
  );
}

export function RoomControls(props: Props) {
  const { current, rooms } = props;
  return (
    <RoomDialog
      label="Sessions"
      description={current ? "Manage session" : `Code sessions · ${rooms.length} available`}
      heading="Code sessions"
      trigger={
        <>
          <span>Sessions</span>
          {!current && rooms.length > 0 && (
            <span className="count" aria-hidden="true">
              {rooms.length}
            </span>
          )}
        </>
      }
      current={current?.id}
      act={props.act}
      footer="Only the host can save a synced draft to disk. Sessions expire after an hour of inactivity."
    >
      {(act, close) =>
        current ? (
          <Manage {...props} key={current.id} close={close} current={current} act={act} />
        ) : (
          <Lobby
            {...props}
            act={act}
            join={(room) => {
              close();
              props.join(room);
            }}
          />
        )
      }
    </RoomDialog>
  );
}
