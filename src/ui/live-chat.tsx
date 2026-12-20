import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { liveSnapshot, type LiveRequest, type LiveSnapshot, type Sight } from "../core/collaboration.ts";
import { readable, type Peer } from "../core/network.ts";
import type { EditUpdate } from "../core/shared-edit.ts";
import { request } from "./api.ts";
import { useOrbitCenter } from "./orbit-room.tsx";
import { orbitPointer, showOrbitPeers } from "./nucleus/pointers.ts";
import { ChatSight } from "./chat-sight.tsx";
import { ask } from "./controls.tsx";
import { useDirectory } from "./remote-directory.tsx";
import { SharedEditor } from "./shared-editor.tsx";
import "./live-chat.css";

type Target = { orbit?: boolean; id: string; name: string; peer: Peer | null };
type Action = LiveRequest["action"];

function channel({ id, peer }: Target) {
  const tab = crypto.randomUUID();
  const destination = peer && { id: peer.id, owner: peer.owner, host: peer.host, user: peer.user };
  return async (action: Action) => {
    const response = await request(peer ? "/api/network/live" : "/api/network/live-local", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ peer: destination, body: { kind: "live", id, tab, action } }),
      keepalive: action.type === "leave",
      signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) throw new Error("Live chat unavailable.");
    if (action.type === "leave") return;
    return liveSnapshot.parse(await response.json());
  };
}

// Polls and immediate edits can cross in flight. Keep the latest server clock,
// retaining the bounded operation suffix for a textarea mid-composition.
function merge(before: LiveSnapshot | undefined, next: LiveSnapshot) {
  if (!before || before.generation !== next.generation || !before.draft || !next.draft) return next;
  const last = before.draft;
  const added = next.draft.revision - last.revision;
  if (added >= 0 && added <= next.draft.history.length) {
    const suffix = added ? next.draft.history.slice(-added) : [];
    next.draft.history = last.history.concat(suffix).slice(-96);
  }
  return next;
}
function watch(prev: LiveSnapshot, sight: Sight | null, orbit: string | null): Action {
  if (orbit)
    return {
      type: "watch",
      orbit: orbitPointer(orbit),
      sight: null,
      generation: prev.generation,
      revision: prev.draft?.revision ?? 0,
    };
  return { type: "watch", sight, generation: prev.generation, revision: prev.draft?.revision ?? 0 };
}
function useRoom(target: Target) {
  const [exchange] = useState(() => channel(target));
  const [snapshot, show] = useState<LiveSnapshot>();
  const [offline, fail] = useState(false);
  const latest = useRef<LiveSnapshot>(undefined);
  const sight = useRef<Sight | null>(null);
  const active = useRef(true);
  const center = useRef<string | null>(null);
  useLayoutEffect(() => {
    center.current = target.orbit ? target.id : null;
    if (!target.orbit) return;
    showOrbitPeers(target.id, offline ? [] : (snapshot?.peers ?? []));
    return () => showOrbitPeers(target.id, []);
  }, [target.id, target.orbit, snapshot, offline]);
  async function sync(action: Action) {
    const reply = await exchange(action);
    if (!reply || !active.current) throw new Error("Left live chat.");
    const before = latest.current;
    // A host restart or lease expiry creates a new key and resets the room
    // clock. Only a join may adopt it; ignore late replies for the old key.
    if (before && (reply.key === before.key ? reply.clock <= before.clock : action.type !== "join")) return before;
    latest.current = merge(before, reply);
    show(latest.current);
    fail(false);
    return latest.current;
  }
  useEffect(() => {
    let timer: number;
    let rejoin = false;
    async function tick() {
      const prev = latest.current;
      try {
        const result = await sync(prev && !rejoin ? watch(prev, sight.current, center.current) : { type: "join" });
        rejoin = false;
        if (active.current) timer = window.setTimeout(tick, result.peers.length ? 100 : 1400);
      } catch {
        if (!active.current) return;
        fail(true);
        // Presence can rejoin silently. Never replace an open editor on a
        // disconnect: users must be able to copy unsynced work first.
        rejoin = !latest.current?.draft;
        timer = window.setTimeout(tick, prev ? 2400 : 10000);
      }
    }
    function close() {
      active.current = false;
      clearTimeout(timer);
      void exchange({ type: "leave" }).catch(() => {});
    }
    void tick();
    addEventListener("pagehide", close);
    return () => {
      removeEventListener("pagehide", close);
      close();
    };
  }, [exchange]);
  return {
    snapshot,
    orbit: !!target.orbit,
    name: target.name,
    offline,
    sync,
    report: (value: Sight | null) => {
      sight.current = value;
    },
  };
}

type Room = ReturnType<typeof useRoom>;
function Draft({
  room,
  snapshot,
  name,
  refresh,
}: {
  room: Room;
  snapshot: LiveSnapshot;
  name: string;
  refresh?: () => void;
}) {
  const { generation, draft, key, peers } = snapshot;
  const [dirty, mark] = useState(false);
  const [sending, wait] = useState(false);
  const [status, notice] = useState("");
  async function edit(update: EditUpdate) {
    if (update.change) notice("");
    const reply = await room.sync({ type: "edit", generation, update });
    if (!reply.draft || reply.generation !== generation) throw new Error("Draft changed.");
    return reply.draft;
  }
  async function send() {
    if (!draft) return;
    wait(true);
    try {
      const { revision, text } = draft;
      if (!(await ask(`Send shared message to ${name}?`, text, "Send shared message"))) return;
      await room.sync({ type: "send", generation, revision, text });
      notice("Shared message sent.");
      refresh?.();
    } catch {
      notice("Send not confirmed. Check the conversation and review any changes before retrying.");
    } finally {
      wait(false);
    }
  }
  if (!draft) return null;
  const disabled = dirty || sending || room.offline || !draft.text.trim();
  return (
    <>
      <SharedEditor
        generation={generation}
        client={key}
        snapshot={draft}
        peers={Object.fromEntries(peers.map((p) => [p.key, p]))}
        update={edit}
        onDirty={mark}
        readOnly={room.offline || sending}
      />
      <div className="live-chat-row">
        <span role="status">
          {room.offline
            ? "Offline. Copy any text you want to keep before disconnecting."
            : status || (dirty ? "Syncing edits…" : "Sent as a collaborator, not an owner instruction.")}
        </span>
        <button type="button" className="btn primary" disabled={disabled} onClick={() => void send()}>
          Send to {name}
        </button>
      </div>
    </>
  );
}

type Props = Target & { refresh?: () => void };
type Act = (action: Action) => void;
function Invitations({ snapshot, act }: { snapshot: LiveSnapshot; act: Act }) {
  if (snapshot.draft) return null;
  return snapshot.invitations.map(({ generation, by }) => (
    <div className="live-chat-row" key={generation}>
      <span>
        <bdi>{snapshot.peers.find((p) => p.key === by)?.name}</bdi> invited you to write a shared prompt. Your own draft
        stays private.
      </span>
      <button type="button" className="btn small" onClick={() => act({ type: "respond", generation, accept: false })}>
        Decline
      </button>
      <button
        type="button"
        className="btn small primary"
        onClick={() => act({ type: "respond", generation, accept: true })}
      >
        Join prompt
      </button>
    </div>
  ));
}
function Invite({ snapshot, act }: { snapshot: LiveSnapshot; act: Act }) {
  if (!snapshot.canInvite) return null;
  const available = snapshot.peers.filter(
    (p) => p.writable && !snapshot.invited.includes(p.key) && !snapshot.editing.includes(p.key),
  );
  if (!available.length) return null;
  return (
    <select
      className="live-invite"
      aria-label="Invite to co-write"
      value=""
      title="Invite someone to a separate shared prompt. Your own draft stays private."
      onChange={(event) => act({ type: "invite", generation: snapshot.generation, key: event.target.value })}
    >
      <option value="" disabled>
        Invite to co-write
      </option>
      {available.map((p) => (
        <option key={p.key} value={p.key}>
          {p.name}
          {available.some((other) => other !== p && other.name === p.name) && ` · ${p.key.slice(0, 4)}`}
        </option>
      ))}
    </select>
  );
}
function Participants({ snapshot, act }: { snapshot: LiveSnapshot; act: Act }) {
  const names = (keys: string[]) =>
    snapshot.peers
      .filter((p) => keys.includes(p.key))
      .map((p) => p.name)
      .join(", ");
  async function stop() {
    if (
      !snapshot.editing.length &&
      snapshot.draft?.text &&
      !(await ask(
        "Leave shared prompt?",
        "This will clear the shared prompt. Your own draft stays in this tab.",
        "Leave and clear",
      ))
    )
      return;
    act({ type: "stop", generation: snapshot.generation });
  }
  return (
    <div className="live-chat-row">
      <span>
        <strong>Shared prompt</strong> · You{snapshot.editing.length > 0 && ` + ${names(snapshot.editing)}`}
        {snapshot.invited.length > 0 && ` · Invited ${names(snapshot.invited)}`}
      </span>
      <button type="button" className="btn small" onClick={() => void stop()}>
        Leave prompt
      </button>
    </div>
  );
}
function activePeers({ offline, snapshot }: Room) {
  return offline ? [] : (snapshot?.peers ?? []);
}
function LiveIndicator({ room }: { room: Room }) {
  const { offline } = room;
  return (
    <strong
      className="live-state"
      data-offline={offline}
      title={
        room.orbit
          ? "Readers of this agent can see your name, pointer and focus in this Orbit. Private agents stay hidden."
          : "Readers here can see your name, pointer, focus and visible messages. Your own composer stays private."
      }
    >
      {offline ? "Presence unavailable" : room.orbit ? `Live · ${room.name}` : "Live"}
    </strong>
  );
}
function Presence({
  room,
  act,
  personal,
  prefer,
  pause,
}: {
  room: Room;
  act: Act;
  personal: boolean;
  prefer: (value: boolean) => void;
  pause: () => void;
}) {
  const { offline, snapshot } = room;
  const editing = !!snapshot?.draft;
  return (
    <div className="live-chat-row">
      <LiveIndicator room={room} />
      <ChatSight key={String(room.orbit)} orbit={room.orbit} peers={activePeers(room)} report={room.report} />
      {!offline && snapshot && <Invite snapshot={snapshot} act={act} />}
      {editing && (
        <button type="button" className="btn small" onClick={() => prefer(!personal)}>
          {personal ? "Shared prompt" : "My message"}
        </button>
      )}
      {(!editing || offline) && (
        <button type="button" className="link" onClick={pause}>
          {offline ? "Disconnect" : "Pause presence"}
        </button>
      )}
    </div>
  );
}
function Session({ target, pause }: { target: Props; pause: () => void }) {
  const room = useRoom(target);
  const { snapshot } = room;
  const [personal, prefer] = useState(false);
  const [problem, warn] = useState("");
  const editing = !!snapshot?.draft;
  function act(action: Action) {
    warn("");
    void room.sync(action).then(
      () => prefer(false),
      () => warn("Prompt unavailable. Check who is here and try again."),
    );
  }
  return (
    <section className="live-chat" data-editing={editing && !personal} aria-label="Live chat">
      <Presence room={room} act={act} personal={personal} prefer={prefer} pause={pause} />
      {problem && (
        <div className="live-chat-row" role="alert">
          {problem}
        </div>
      )}
      {snapshot && (
        <>
          <Invitations snapshot={snapshot} act={act} />
          {editing && (
            <div hidden={personal}>
              <Participants snapshot={snapshot} act={act} />
              <Draft
                room={room}
                snapshot={snapshot}
                name={target.name}
                {...(target.refresh ? { refresh: target.refresh } : {})}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
export function LiveChat(target: Props) {
  const pref = `apple-pi:presence-paused:${target.peer?.id ?? "own"}:${target.id}`;
  const [paused, set] = useState(() => sessionStorage.getItem(pref) === "yes");
  function toggle() {
    if (paused) sessionStorage.removeItem(pref);
    else sessionStorage.setItem(pref, "yes");
    set(!paused);
  }
  return paused ? (
    <div className="live-chat live-chat-row">
      <button type="button" className="link" onClick={toggle}>
        Resume presence
      </button>
      <span>Pointer, focus and reading position hidden.</span>
    </div>
  ) : (
    <Session target={target} pause={toggle} />
  );
}
export function OwnerLiveChat({ name, orbit }: { name: string | null; orbit: boolean }) {
  const center = useOrbitCenter();
  // Keep the existing editor mounted through the layout pass in which
  // the Orbit stage registers. Never join a room off a stale chat name.
  const previous = useRef<string | null>(null);
  useLayoutEffect(() => {
    previous.current = orbit ? null : name;
  }, [orbit, name]);
  const { data, error } = useDirectory();
  const agent = data?.agents.find((item) =>
    orbit ? (center ? item.id === center : item.name === previous.current) : item.name === name,
  );
  if (error || !data || !agent) return null;
  const rules = data.sharing?.rules.filter((r) => r.agent === agent.id) ?? [];
  if (!readable(agent.visibility) && !rules.some((r) => readable(r.visibility))) return null;
  return (
    <LiveChat
      key={JSON.stringify([data.self, agent.id, agent.visibility, rules])}
      id={agent.id}
      name={agent.name}
      orbit={orbit}
      peer={null}
    />
  );
}
