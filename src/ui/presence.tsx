import { namedViewer } from "./identity.ts";
import { useEffect, useRef, useState } from "react";
import type { Anchor, Heartbeat, Viewer } from "../core/presence.ts";
import { request, type HostState } from "./api.ts";
import { codePointer, showPointers } from "./presence-cursor.ts";
import { go, paths, place } from "./route.ts";
import "./presence.css";

function here(state: HostState): Anchor {
  const at = place();
  if (at.view === "trajectory") {
    const agent = state.trajectories.find((t) => t.name === at.name || (t.sideThread && t.id === at.name));
    if (agent) return { kind: "agent", id: agent.id };
  }
  if (at.view === "task" && state.tasks.some((t) => t.id === at.id)) return { kind: "task", id: at.id };
  if (state.team && at.view === "team" && at.id && /^[a-f\d-]{36}$/i.test(at.id)) return { kind: "team", id: at.id };
  if (at.view === "codebase") return codePointer();
  return null;
}

function destination(state: HostState, anchor: Anchor) {
  if (!anchor) return { path: null, label: "No shared location" };
  if (anchor.kind === "agent") {
    const agent = state.trajectories.find((t) => t.id === anchor.id);
    if (agent) return { path: paths.trajectory(agent.sideThread ? agent.id : agent.name), label: agent.name };
  }
  if (anchor.kind === "task" && state.tasks.some((t) => t.id === anchor.id)) {
    return { path: paths.task(anchor.id), label: `Task ${anchor.id}` };
  }
  if (state.team && anchor.kind === "team") return { path: paths.team(anchor.id), label: `Shared task ${anchor.id}` };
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
      timer = window.setTimeout(tick, others ? 600 : 2200);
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
  return namedViewer() ? <LivePeople {...props} /> : null;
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
        {sharing ? "●" : "○"} {peers?.length ?? "–"}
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
        <p>
          Everyone on this host can see your name and current agent or task. Only owners see pointers on matching saved
          files. Split panes stay private. Following pauses location sharing.
        </p>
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
                <button
                  className="btn small"
                  onClick={() => {
                    panel.current?.hidePopover();
                    follow(viewer);
                  }}
                >
                  Follow
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
