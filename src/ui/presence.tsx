import { namedViewer } from "./identity.ts";
import { useEffect, useRef, useState } from "react";
import type { Anchor, Heartbeat, Viewer } from "../core/presence.ts";
import { request, type HostState } from "./api.ts";
import { codePointer, showPointers } from "./presence-cursor.ts";
import { networkSplit } from "./pane.ts";
import { nucleusPointer, showNucleusPointers } from "./nucleus/pointers.ts";
import { go, paths, place } from "./route.ts";
import "./presence.css";

function here(state: HostState): Anchor {
  const at = place();
  if (at.view === "nucleus") return nucleusPointer();
  if (!namedViewer()) return null;
  if (at.view === "trajectory") {
    const agent = state.trajectories.find((t) => t.name === at.name || (t.sideThread && t.id === at.name));
    if (agent) return { kind: "agent", id: agent.id };
  }
  if (at.view === "task" && state.tasks.some((t) => t.id === at.id)) return { kind: "task", id: at.id };
  if (at.view === "codebase") return codePointer();
  return null;
}

function destination(state: HostState, anchor: Anchor) {
  if (!anchor) return { path: null, label: "No shared location" };
  if (anchor.kind === "nucleus") {
    const agent = state.trajectories.find((t) => t.id === anchor.id);
    if (agent) return { path: paths.nucleus(agent.id), label: `Nucleus · ${agent.name}` };
  }
  if (anchor.kind === "agent") {
    const agent = state.trajectories.find((t) => t.id === anchor.id);
    if (agent) return { path: paths.trajectory(agent.sideThread ? agent.id : agent.name), label: agent.name };
  }
  if (anchor.kind === "task" && state.tasks.some((t) => t.id === anchor.id)) {
    return { path: paths.task(anchor.id), label: `Task ${anchor.id}` };
  }
  return { path: null, label: anchor.kind === "code" ? "Codebase" : "Unavailable" };
}

async function refresh(body: Heartbeat, keepalive = false): Promise<Viewer[]> {
  const response = await request("/api/presence", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    keepalive,
    signal: AbortSignal.timeout(3500),
  });
  if (!response.ok) throw new Error("Presence offline");
  return response.json();
}

function usePresence(state: HostState, connected: boolean) {
  const [tab] = useState(() => crypto.randomUUID());
  const [sharing, share] = useState(false);
  const [peers, display] = useState<Viewer[] | null>([]);
  const [following, setFollowing] = useState<Viewer | null>(null);
  const leader = useRef<Viewer | null>(null);
  const latest = useRef(state);
  latest.current = state;
  const sequence = useRef(0);
  const follow = (viewer: Viewer | null) => {
    leader.current = viewer;
    setFollowing(viewer);
  };
  useEffect(() => {
    let moving = false;
    function interrupt() {
      if (!moving && leader.current) follow(null);
    }
    function track(others: Viewer[] | null) {
      display(others);
      showPointers(others ?? []);
      showNucleusPointers(others ?? []);
      if (!leader.current) return;
      const target = others?.find((peer) => peer.key === leader.current?.key);
      // The leader can cross the Floor, task index or private surfaces between shared records.
      if (target && (!target.anchor || target.anchor.kind === "code")) return;
      const path = target && destination(latest.current, target.anchor).path;
      if (!path) return interrupt();
      moving = true;
      try {
        go(path);
      } finally {
        moving = false;
      }
    }
    let timer: number;
    let closed = false;
    const beat = (visible: boolean): Heartbeat => ({
      tab,
      sequence: ++sequence.current,
      sharing: visible,
      anchor: visible && !leader.current ? here(latest.current) : null,
    });
    async function tick() {
      const others = await refresh(beat(sharing)).catch(() => null);
      if (closed) return;
      track(others);
      const pointing = sharing || others?.some((peer) => peer.anchor?.kind === "nucleus");
      const delay = pointing && place().view === "nucleus" ? 200 : 600;
      timer = window.setTimeout(tick, others ? delay : 2200);
    }
    const leave = () => {
      if (sharing) void refresh(beat(false), true).catch(() => {});
    };
    if (connected) void tick();
    else track(null);
    addEventListener("pagehide", leave);
    addEventListener("popstate", interrupt);
    addEventListener("route", interrupt);
    addEventListener("beforeinput", interrupt, true);
    return () => {
      closed = true;
      clearTimeout(timer);
      showPointers([]);
      showNucleusPointers([]);
      removeEventListener("pagehide", leave);
      removeEventListener("popstate", interrupt);
      removeEventListener("route", interrupt);
      removeEventListener("beforeinput", interrupt, true);
      leave();
    };
  }, [connected, sharing, tab]);
  return { sharing, share, peers, following, follow };
}

type Props = { state: HostState; connected: boolean };
export function Presence(props: Props) {
  const ownerStage = props.state.network && !networkSplit && place().view === "nucleus";
  return namedViewer() || ownerStage ? <LivePeople {...props} /> : null;
}

function audience() {
  return namedViewer()
    ? "Everyone on this host can see your name, current agent or task and Nucleus pointer. Only owners see pointers on matching saved files."
    : "Other owner tabs viewing this machine’s Nucleus can see your focus and pointer. Sharing stops when you leave Nucleus. The Live bar for a shared Orbit controls network presence separately.";
}

function PeerList({
  state,
  peers,
  onFollow,
}: {
  state: HostState;
  peers: Viewer[] | null;
  onFollow: (viewer: Viewer) => void;
}) {
  return (
    <>
      {!peers?.length && <p>{peers ? "No other tabs sharing on this host." : "Presence unavailable."}</p>}
      {peers?.map((viewer) => {
        const { label, path } = destination(state, viewer.anchor);
        return (
          <div className="live-person" key={viewer.key}>
            <div>
              <strong>{viewer.name}</strong> · {viewer.person} · tab {viewer.key.slice(0, 4)}
              <br />
              {label}
            </div>
            {path && (
              <button className="btn small" onClick={() => onFollow(viewer)}>
                Follow
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

function LivePeople({ state, connected }: Props) {
  const { sharing, share, peers, following, follow } = usePresence(state, connected);
  const panel = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        className="cell presence-toggle"
        aria-label="Live collaborators"
        popoverTarget="live-people"
        title={sharing ? "Sharing this tab" : "Not sharing this tab"}
      >
        <svg
          viewBox="0 0 16 16"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          aria-hidden="true"
        >
          <circle cx="6" cy="5" r="2.75" />
          <path d="M1 14v-1a5 4 0 0 1 10 0v1M10 2.5a2.5 2.5 0 1 1 0 5M11 9q4 0 4 5" />
        </svg>
        <span className="presence-label">Live collaborators</span>
        <span className="share-label">
          {following ? `Following ${following.name}` : sharing ? "Sharing" : "Not sharing"}
        </span>
        {!!peers?.length && peers.length}
        {sharing && <i className="sharing-mark" />}
      </button>
      {following && (
        <button className="btn small leave-follow" onClick={() => follow(null)}>
          Stop following {following.name}
        </button>
      )}
      <div id="live-people" popover="auto" ref={panel}>
        <h2>Live collaborators</h2>
        <label>
          <input type="checkbox" checked={sharing} onChange={(e) => share(e.target.checked)} /> Share this tab
        </label>
        <p>{audience()} Split panes stay private. Following pauses location sharing.</p>
        <PeerList
          state={state}
          peers={peers}
          onFollow={(viewer) => {
            panel.current?.hidePopover();
            follow(viewer);
          }}
        />
      </div>
    </>
  );
}
