import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clock, score } from "../api.ts";
import { Tool } from "./controls.tsx";
import type { Lens, Scene } from "./model.ts";
import { frames, replayScene, replaySpan, type Frame } from "./replay-data.ts";
import { Stage } from "./stage.tsx";
import "./replay.css";

type Snapshot = { scene: Scene; lens: Lens };
const inert = () => {};
function timestamp(frame: Frame, precise: boolean) {
  const iso = new Date(frame.at).toISOString();
  return clock(iso) + (precise ? iso.slice(19, 23) : "");
}

function Player({ scene, lens, film }: Snapshot & { film: Frame[] }) {
  const [index, seek] = useState(0);
  const [playing, play] = useState(false);
  const last = film.length - 1;
  const frame = film[index]!;
  const view = useMemo(() => replayScene(scene, frame), [scene, frame]);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(
      () => seek((i) => Math.min(i + 1, last)),
      Math.min(700, Math.max(100, 8000 / film.length)),
    );
    return () => window.clearInterval(timer);
  }, [playing, film, last]);
  useEffect(() => {
    if (index === last) play(false);
  }, [index, last]);
  function toggle() {
    if (index === last) seek(0);
    play(!playing);
  }
  const precise = film[last]!.at - film[0]!.at < 10000;
  const time = timestamp(frame, precise);
  return (
    <>
      <div className="nu-stage" inert>
        <Stage
          scene={view}
          lens={lens}
          paused={!playing}
          listening={false}
          labels
          selected={null}
          onSelect={inert}
          onFocus={inert}
          onHover={inert}
        />
      </div>
      <footer>
        <div className="nu-replay-info">
          <strong>
            {view.focus.name} · {view.focus.status}
          </strong>
          <span>
            {frame.activity.size} active / {view.agents.length}
          </span>
        </div>
        {last > 0 && (
          <div className="nu-transport">
            <Tool icon={playing ? "pause" : "play"} label={playing ? "Pause replay" : "Play replay"} action={toggle} />
            <input
              type="range"
              aria-label="Replay time"
              min={0}
              max={last}
              value={index}
              aria-valuetext={time}
              onChange={(e) => {
                play(false);
                seek(e.currentTarget.valueAsNumber);
              }}
            />
            <time>{time}</time>
          </div>
        )}
        <small>
          {timestamp(film[0]!, precise)} – {timestamp(film[last]!, precise)} · Sampled activity · Quiet gaps shortened
        </small>
      </footer>
    </>
  );
}

function History({ scene, lens }: Snapshot) {
  const [film, set] = useState<Frame[] | null>();
  useEffect(() => {
    let current = true;
    score(replaySpan(scene, Date.now()), 960, 1)
      .then((data) => {
        if (current) set(frames(scene, data));
      })
      .catch(() => {
        if (current) set(null);
      });
    return () => {
      current = false;
    };
  }, [scene]);
  if (film === undefined) return <p role="status">Loading the last hour…</p>;
  if (!film) return <p role="alert">Couldn’t load activity. Close and reopen replay to retry.</p>;
  if (!film.length) return <p>No recorded activity for these agents in the last hour.</p>;
  return <Player scene={scene} lens={lens} film={film} />;
}

export function Replay({ scene, lens, onClose }: Snapshot & { onClose: () => void }) {
  // Freeze the roster at open. Live updates must not restart or redirect playback.
  const [snapshot] = useState({ scene, lens });
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="nu-replay"
      aria-label="Historical replay"
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
    >
      <header>
        <strong>Historical replay</strong>
        <span>Reconstruction · Not live</span>
        <Tool icon="close" label="Close replay" action={() => dialog.current?.close()} />
      </header>
      <History {...snapshot} />
    </dialog>
  );
}
