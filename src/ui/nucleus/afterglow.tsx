import { thumbGaze } from "./thumb.ts";
import { identity } from "./identity.ts";
import { memo, useLayoutEffect, useRef } from "react";
import { useChatBackground } from "../preferences.ts";
import { useTheme } from "../views/host.tsx";
import { activity, indexOf, contextOf } from "../facts.ts";
import type { HostState, TrajectoryInfo } from "../api.ts";
import { acquireCore, releaseCore } from "./depth.ts";
import { canStream, phaseOf, mood, heat, type Status } from "./model.ts";
import { chart, space } from "./stage-ink.ts";
import { field, type Point } from "./orbital.ts";
import { paths, sky } from "./stage-sky.ts";
import "./afterglow.css";

type Subject = { creation?: number | undefined; id: string; mood: Status; info?: TrajectoryInfo };
type Light = { mood: Status; context: number; day: boolean };

// Paint the distant plane once per resize, using the map’s actual star field
// and orbit ticks. Its drift is independent of the foreground gaze springs.
function Horizon({ day }: { day: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    const ink = day ? chart : space;
    const resize = new ResizeObserver(() => {
      const w = node.clientWidth,
        h = node.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(1, Math.sqrt(1_500_000 / (w * h)));
      node.width = Math.round(w * scale);
      node.height = Math.round(h * scale);
      const ctx = node.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);
      const f = field(w, h, 0, "orbit");
      // On paper, keep the orbital engraving but omit the map's tiny hour
      // labels, grid and scattered dust behind the text.
      if (!day) sky(ctx, f, 0, { x: 0, y: 0 }, 0, f, ink);
      paths(ctx, f, 0, 1, ink);
    });
    resize.observe(node);
    return () => resize.disconnect();
  }, [day]);
  return <canvas className="chat-horizon" ref={ref} />;
}

// A small, transparent optical layer. There is no second interactive map,
// roster query, presence broadcast, or hit testing behind the transcript.
function illuminate(canvas: HTMLCanvasElement, id: string, creation: number | undefined, read: () => Light) {
  const pen = canvas.getContext("2d");
  if (!pen) return;
  const core = acquireCore(id);
  const subject = identity(id, creation);
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const thumb = thumbGaze(canvas, canvas.closest(".conversation"), motion);
  let cursor: Point | null = null;
  let glancing = 0;
  const horizon = canvas.parentElement!.querySelector<HTMLElement>(".chat-horizon")!;
  let visible = false,
    frame = 0,
    last = 0,
    next = 0;
  function schedule() {
    if (visible && !frame && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function gaze(now: number) {
    const touch = thumb.read(now, canvas.width);
    next = now + (touch || now < glancing ? 30 : 48);
    return touch ?? cursor;
  }
  let settling = 0;
  function draw(now: number) {
    frame = 0;
    if (!visible || document.hidden) return;
    const reduced = motion.matches;
    const { day, mood, context } = read();
    if (mood !== "held") settling = 0;
    const asleep = settling >= 1.5;
    const still = reduced || asleep;
    if (!still) schedule();
    if (!still && now < next) return;
    const dt = Math.min(0.06, (now - last) / 1000);
    last = now;
    if (mood === "held") settling += dt;
    const center = canvas.width / 2;
    const radius = center / 2.2;
    pen!.clearRect(0, 0, canvas.width, canvas.height);
    core.draw(pen!, {
      identity: subject,
      x: center,
      y: center,
      radius,
      dt,
      mood,
      heat: heat[mood],
      context,
      listening: false,
      pointer: gaze(now),
      reduced: still,
      lightMode: day,
    });
  }
  function move(e: PointerEvent) {
    if (!visible || motion.matches || e.pointerType === "touch") return;
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    const ratio = canvas.width / box.width;
    cursor = { x: (e.clientX - box.left) * ratio, y: (e.clientY - box.top) * ratio };
    glancing = performance.now() + 450;
    const offset = (v: number) => 8 * Math.tanh(1 - (2 * v) / canvas.width);
    horizon.style.translate = `${offset(cursor.x)}px ${offset(cursor.y)}px`;
  }
  function clear() {
    cursor = null;
    horizon.style.translate = "";
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    schedule();
  });
  observer.observe(canvas);
  document.addEventListener("pointermove", move, { passive: true });
  document.addEventListener("pointerleave", clear);
  document.addEventListener("visibilitychange", schedule);
  motion.addEventListener("change", schedule);
  return {
    schedule,
    dispose() {
      thumb.dispose();
      releaseCore(id, core);
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", clear);
      document.removeEventListener("visibilitychange", schedule);
      motion.removeEventListener("change", schedule);
    },
  };
}

export const Afterglow = memo(function Afterglow(subject: Subject) {
  return useChatBackground() ? <Backdrop {...subject} /> : null;
});

function Backdrop({ id, creation, mood, info }: Subject) {
  const day = useTheme() === "light";
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = contextOf(info?.inference?.readings ?? "");
  const context = size?.window ? Math.min(1, size.used / size.window) : 0.36;
  const current = useRef({ day, mood, context });
  const loop = useRef<ReturnType<typeof illuminate>>(undefined);
  useLayoutEffect(() => {
    current.current = { day, mood, context };
    loop.current?.schedule();
  }, [day, mood, context]);
  useLayoutEffect(() => {
    loop.current = illuminate(canvas.current!, id, creation, () => current.current);
    return () => loop.current?.dispose();
  }, [id, creation]);
  return (
    <div className="chat-depth" data-day={day || undefined} aria-hidden="true">
      <canvas className="chat-core" width="640" height="640" ref={canvas} />
      <Horizon day={day} />
    </div>
  );
}

export function LocalAfterglow({
  info,
  state,
  needs,
  phase,
}: {
  info: TrajectoryInfo | undefined;
  state: HostState | undefined;
  needs: boolean;
  phase: Parameters<typeof phaseOf>[0];
}) {
  if (!info || !state) return null;
  const status = needs && !info.held ? "needs" : mood(info, activity(state, info, Date.now()));
  const working = canStream(info, status);
  return (
    <Afterglow
      id={info.id}
      creation={indexOf(state).creationById.get(info.id)}
      info={info}
      mood={working ? (phaseOf(phase) ?? status) : status}
    />
  );
}
