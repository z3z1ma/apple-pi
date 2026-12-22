import { useContext } from "react";
import type { TrajectoryInfo } from "./api.ts";
import { Live } from "./facts.ts";

// The artwork is in the brand glyph's 20-unit coordinate space. Each scene travels
// just outside the original circle, without replacing or changing the resting mark.
function Chase() {
  return (
    <g fill="currentColor">
      {[0, 1, 2].map((pellet) => (
        <circle key={pellet} className="rim-pellet" cx="10" cy="-1" r="0.24" />
      ))}
      <path className="rim-chomp-open" d="M10 -1 11 -1.65A1.2 1.2 0 1 0 11 -.35Z" />
      <path className="rim-chomp-closed" d="M10 -1 11.2 -1.12A1.2 1.2 0 1 0 11.2 -.88Z" />
    </g>
  );
}

function Sail() {
  return (
    <g className="rim-boat" fill="currentColor">
      <path d="M8 -.15h4l-1 .85H9Z M9.9 -.45v-2.25L8.5 -.45Z M10.25 -.45v-1.9l1.5 1.9Z" />
      <path
        className="rim-wake"
        d="M5.8 .15q.6 -.4 1.2 0t1.2 0M6.7 .8q.6 -.4 1.2 0t1.2 0"
        fill="none"
        stroke="currentColor"
        strokeWidth=".21"
        strokeLinecap="round"
      />
    </g>
  );
}

function Satellite() {
  return (
    <g fill="currentColor">
      <rect x="9.3" y="-1.9" width="1.4" height="1.65" rx=".15" />
      <path d="M7.25 -1.3h2.05v.4H7.25ZM10.7 -1.3h2.05v.4H10.7Z" />
      {[7, 7.8, 11.45, 12.25].map((x) => (
        <rect key={x} x={x} y="-1.9" width=".65" height="1.55" rx=".08" />
      ))}
      <path d="M9.2 -2.4q.8 .85 1.6 0L10 -2.1Z" stroke="currentColor" strokeWidth=".15" />
      <g fill="none" stroke="currentColor" strokeWidth=".16" strokeLinecap="round">
        <path className="rim-signal" d="M9.65 -2.75q.35 -.35 .7 0" />
        <path className="rim-signal rim-signal-far" d="M9.3 -3.05q.7 -.7 1.4 0" />
      </g>
    </g>
  );
}

// A meteor with a fading dust train. Keep the original scene key.
function Meteor() {
  return (
    <g fill="currentColor">
      <path d="M11 -2.6 11.33 -1.43 12.5 -1.1 11.33 -.77 11 .4 10.67 -.77 9.5 -1.1 10.67 -1.43Z" />
      <path d="M9.6 -1.32Q6 -1.2 2 2Q6.3 -0.55 9.6 -.88Z" />
      {[0, 1, 2].map((i) => (
        <circle key={i} className="rim-dust" cx="9.5" cy="-1.05" r=".25" style={{ animationDelay: `${-i * 0.6}s` }} />
      ))}
    </g>
  );
}

function Pong() {
  return (
    <g fill="currentColor">
      {[-36, 36].map((angle) => (
        <rect key={angle} x="9.65" y="-2.25" width=".7" height="2.5" rx=".2" transform={`rotate(${angle} 10 10)`} />
      ))}
      <circle className="rim-pong-ball" cx="10" cy="-1" r=".48" />
    </g>
  );
}

function Plane() {
  return (
    <g fill="currentColor">
      <path d="M7.9 -2.4 12.3 -1.15 8.85 -.98Z M8.83 -.76 12.3 -1.15 9.3 .35 9.12 -.43Z" />
      <path
        className="rim-plane-trail"
        d="M7.7 -1.12A11.35 11.35 0 0 0 1.65 2.2"
        fill="none"
        stroke="currentColor"
        strokeWidth=".19"
        strokeLinecap="round"
      />
    </g>
  );
}

function Snake() {
  return (
    <g fill="currentColor">
      <circle className="rim-snake-food rim-pellet" cx="10" cy="-1" r=".24" />
      {Array.from({ length: 9 }, (_, i) => (
        <circle
          key={i}
          className={i >= 5 ? "rim-snake-tail" : undefined}
          cx="10"
          cy="-1"
          r={0.48 - i * 0.025}
          transform={`rotate(${-4 - i * 4.4} 10 10)`}
        />
      ))}
      <path
        fillRule="evenodd"
        d="M9.45 -1a.85 .63 0 1 1 1.7 0 .85 .63 0 1 1-1.7 0ZM10.62 -1.23a.12 .12 0 1 0 .24 0 .12 .12 0 1 0-.24 0ZM10.62 -.77a.12 .12 0 1 0 .24 0 .12 .12 0 1 0-.24 0Z"
      />
    </g>
  );
}

const scenes = [
  ["chase", Chase],
  ["sail", Sail],
  ["satellite", Satellite],
  ["train", Meteor],
  ["pong", Pong],
  ["plane", Plane],
  ["snake", Snake],
] as const;

export function InferenceRim({ info }: { info: TrajectoryInfo | undefined }) {
  const live = useContext(Live);
  if (!live || info?.state !== "running" || info.inference?.stop_reason !== null) return null;
  const [scene, Scene] = scenes[info.inference.id % scenes.length]!;
  return (
    <g key={info.inference.id} className="chat-rim" data-scene={scene}>
      <g className="rim-orbit">
        <Scene />
      </g>
    </g>
  );
}
