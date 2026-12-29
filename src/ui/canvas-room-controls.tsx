import { useState } from "react";
import type { Box } from "../core/canvas.ts";
import type { CanvasMember, CanvasRoomAction, CanvasRoomEntry } from "../core/canvas-room.ts";
import type { NetworkDirectory } from "../core/network.ts";
import { Machine, ManageAudience, StartAudience } from "./code-room-share.tsx";
import { ask } from "./controls.tsx";
import { networkPeer } from "./network-scope.ts";
import { useDirectory } from "./remote-directory.tsx";
import { RoomDialog } from "./room-dialog.tsx";
import "./canvas-room-controls.css";

type Act = (action: CanvasRoomAction) => Promise<void>;
type Lobby = { act: Act; join: (room: CanvasRoomEntry) => void };
type Share = {
  canvas: string;
  revision: number;
  title: string;
  current?: CanvasRoomEntry | undefined;
  act: Act;
  members?: CanvasMember[] | undefined;
  jump?: ((view: Box) => void) | undefined;
  leave?: (() => void) | undefined;
};

function End({ room, act }: { room: CanvasRoomEntry; act: Act }) {
  async function end() {
    if (
      await ask(
        `End ${room.title}?`,
        "Everyone will lose session access. Saved changes stay on the canvas.",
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

function Offer({ room, local, act, join }: Lobby & { room: CanvasRoomEntry; local: boolean }) {
  return (
    <div className="cv-offer" role="group" aria-label={room.title}>
      <div className="room-control-item">
        <strong>
          <bdi>{room.title}</bdi>
        </strong>
        <p>
          {local && "You host · "}
          {room.open ? "Open to network" : "Invite only"}
        </p>
        {!local && <Machine peer={room.host} />}
      </div>
      <div className="room-actions">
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
        <button className="btn" onClick={() => join(room)}>
          {local ? "Resume" : "Join"}
        </button>
      </div>
    </div>
  );
}

export function CanvasRooms({ act, join }: Lobby) {
  const { data, error } = useDirectory();
  const [pending, wait] = useState(false);
  const [failure, fail] = useState("");
  const [expanded, expand] = useState(false);
  const rooms = data?.canvasRooms;
  if (!data || !rooms?.length) return null;
  async function run(action: CanvasRoomAction) {
    wait(true);
    fail("");
    try {
      await act(action);
    } catch (reason) {
      fail(String(reason));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="cv-rooms" aria-label="Canvas sessions">
      <header>
        <h2>
          Sessions <span className="count">{rooms.length}</span>
        </h2>{" "}
        {rooms.length > 3 && (
          <button className="link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? "Show fewer sessions" : `Show all ${rooms.length} sessions`}
          </button>
        )}
      </header>
      <p>Joining shares your cursor, selection and view. Edits save to the host’s canvas.</p>
      {error && <p role="alert">Can’t refresh sessions. {error}</p>}
      <fieldset disabled={pending}>
        {(expanded ? rooms : rooms.slice(0, 3)).map((room) => (
          <Offer
            key={`${room.host.id}:${room.id}`}
            room={room}
            local={data.self.id === room.host.id}
            act={run}
            join={join}
          />
        ))}
      </fieldset>
      {failure && <p role="alert">{failure}</p>}
    </section>
  );
}

function Disclosure() {
  return (
    <p>
      Participants can <strong>read and edit the entire canvas</strong>. Changes save automatically. Everyone can see
      each other’s cursor, selection and view. Participants can send snapshots to their own agents. Revoking access
      won’t erase copies.
    </p>
  );
}

function Start({ canvas, title, directory, revision, act }: Share & { directory: NetworkDirectory }) {
  // An agent can change the board behind the dialog while the host chooses an audience.
  const [reviewed] = useState(revision);
  if (reviewed !== revision)
    return (
      <section>
        <p role="alert">The canvas changed. Close this dialog and review the latest version before sharing.</p>
      </section>
    );
  return (
    <section>
      <h3>
        <bdi>{title}</bdi>
      </h3>
      <Disclosure />
      <StartAudience
        directory={directory}
        scope="Entire canvas"
        start={(open, peers) => act({ type: "create", canvas, peers, open })}
      />
    </section>
  );
}

function Participants({ members, jump, close }: Pick<Share, "members" | "jump"> & { close: () => void }) {
  if (!members) return null;
  return (
    <section>
      <h3>
        Here with you <span className="count">{members.length}</span>
      </h3>
      {!members.length && <p>No one else is here yet.</p>}
      {!!members.length && (
        <div className="cv-participants">
          {members.map(({ key, name, peer, color, presence }) => (
            <div className="room-control-row" key={key}>
              <i style={{ backgroundColor: color }} />
              <div className="room-control-item">
                <bdi>{name}</bdi>{" "}
                <code>
                  <bdi>{peer}</bdi>
                </code>
              </div>
              {presence && jump && (
                <button
                  className="btn small"
                  aria-label={`Go to ${name}’s view`}
                  onClick={() => {
                    close();
                    jump({ ...presence.view });
                  }}
                >
                  Go to view
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Manage({
  title,
  current,
  act,
  directory,
  leave,
  members,
  jump,
  close,
}: Share & { current: CanvasRoomEntry; directory: NetworkDirectory; close: () => void }) {
  const local = current.host.id === directory.self.id && !networkPeer;
  // A guest keeps the original ticket while the host can change the audience.
  const offer = directory.canvasRooms?.find(
    (room) => room.access === current.access && room.host.id === current.host.id && room.id === current.id,
  );
  return (
    <>
      <section className="room-control-row">
        <div className="room-control-item">
          <h3>
            <bdi>{title}</bdi>
          </h3>
          {local ? (
            <p>You host</p>
          ) : (
            <>
              <p>{offer && (offer.open ? "Open to network · " : "Invite only · ")}Hosted by</p>
              <Machine peer={current.host} />
            </>
          )}
        </div>
        {local ? (
          <End room={current} act={act} />
        ) : (
          leave && (
            <button
              className="btn"
              onClick={() => {
                close();
                leave();
              }}
            >
              Leave session
            </button>
          )
        )}
      </section>
      <Participants members={members} jump={jump} close={close} />
      {local && (
        <ManageAudience
          directory={directory}
          act={act}
          current={current}
          access="They can read and edit this canvas. Changes save automatically."
          revocation="Revoking an invite cuts off the machine immediately. Its edits stay on the canvas."
          scope="Entire canvas"
          disclosure={<Disclosure />}
        />
      )}
    </>
  );
}

export function CanvasShare(props: Share) {
  const { data, error } = useDirectory();
  if (!data) return null;
  if (!props.current && (networkPeer || !data.online || error)) return null;
  return <ShareDialog {...props} directory={data} />;
}

function ShareDialog(props: Share & { directory: NetworkDirectory }) {
  const { current, directory } = props;
  const heading = current ? "Canvas session" : "Share canvas";
  const count = props.members?.length;
  return (
    <RoomDialog
      label={heading}
      heading={heading}
      className="cv-session"
      description={current ? "Manage canvas session" : "Start a collaborative session"}
      act={props.act}
      current={current?.id}
      trigger={
        <>
          <span>{current ? "Session" : "Share"}</span>
          {current && !!count && <span className="count">{count}</span>}
        </>
      }
      footer="Sessions expire after an hour of inactivity."
    >
      {(act, close) =>
        current ? (
          <Manage {...props} current={current} directory={directory} act={act} close={close} />
        ) : (
          <Start {...props} directory={directory} act={act} />
        )
      }
    </RoomDialog>
  );
}
