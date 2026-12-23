import { memo, useLayoutEffect, useRef } from "react";
import { useTheme } from "../views/host.tsx";
import { activity, indexOf, contextOf } from "../facts.ts";
import type { HostState, TrajectoryInfo } from "../api.ts";
import { InferenceRim } from "../inference-rim.tsx";
import { acquireCore, releaseCore } from "./depth.ts";
import { phaseOf, mood, heat, type Status } from "./model.ts";
import { companions } from "./gems.ts";
import { chart, space } from "./stage-ink.ts";
import { field, type Point } from "./orbital.ts";
import { paths, sky } from "./stage-sky.ts";
import "./afterglow.css";

type Subject = { id: string; mood: Status; commands?: number; info?: TrajectoryInfo };
type Light = { mood: Status; commands: number; context: number; day: boolean };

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
      sky(ctx, f, 0, { x: 0, y: 0 }, 0, f, ink);
      paths(ctx, f, 0, 1, ink);
    });
    resize.observe(node);
    return () => resize.disconnect();
  }, [day]);
  return <canvas className="chat-horizon" ref={ref} />;
}

// A small, transparent optical layer. There is no second interactive map,
// roster query, presence broadcast, or hit testing behind the transcript.
function illuminate(canvas: HTMLCanvasElement, id: string, read: () => Light) {
  const pen = canvas.getContext("2d");
  if (!pen) return;
  const core = acquireCore(id);
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let cursor: Point | null = null;
  let glancing = 0;
  const horizon = canvas.parentElement!.querySelector<HTMLElement>(".chat-horizon")!;
  let visible = false,
    frame = 0,
    last = 0,
    next = 0,
    elapsed = 0;
  let previous = read().mood;
  function schedule() {
    if (visible && !frame && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function react(mood: Status) {
    if (mood !== previous) {
      if (mood === "tool" || mood === "error") core.react(mood);
      else if (mood === "done") core.react("success");
      previous = mood;
    }
  }
  function draw(now: number) {
    frame = 0;
    if (!visible || document.hidden) return;
    const reduced = motion.matches;
    if (!reduced) schedule();
    if (!reduced && now < next) return;
    const dt = Math.min(0.06, (now - last) / 1000);
    last = now;
    next = now + (now < glancing ? 30 : 48);
    elapsed += dt;
    const { day, mood, context, commands } = read();
    react(mood);
    const center = canvas.width / 2;
    const radius = center / 2.2;
    pen!.clearRect(0, 0, canvas.width, canvas.height);
    core.draw(pen!, {
      x: center,
      y: center,
      radius,
      dt,
      mood,
      heat: heat[mood],
      context,
      listening: false,
      pointer: cursor,
      reduced,
      lightMode: day,
    });
    if (!commands) return;
    pen!.save();
    pen!.translate(center, center);
    companions(pen!, commands, radius, elapsed, (day ? chart : space).status[mood], 1);
    pen!.restore();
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

export const Afterglow = memo(function Afterglow({ id, mood, commands = 0, info }: Subject) {
  const day = useTheme() === "light";
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = contextOf(info?.inference?.readings ?? "");
  const context = size?.window ? Math.min(1, size.used / size.window) : 0.36;
  const current = useRef({ day, mood, commands, context });
  const loop = useRef<ReturnType<typeof illuminate>>(undefined);
  useLayoutEffect(() => {
    current.current = { day, mood, commands, context };
    loop.current?.schedule();
  }, [day, mood, commands, context]);
  useLayoutEffect(() => {
    loop.current = illuminate(canvas.current!, id, () => current.current);
    return () => loop.current?.dispose();
  }, [id]);
  return (
    <div className="chat-depth" aria-hidden="true">
      <canvas className="chat-core" width="640" height="640" ref={canvas} />
      <Horizon day={day} />
      {info && (
        <svg viewBox="0 0 20 20">
          <InferenceRim info={info} />
        </svg>
      )}
    </div>
  );
});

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
  const working = info.state === "running" && !["needs", "held"].includes(status);
  return (
    <Afterglow
      id={info.id}
      info={info}
      mood={working ? (phaseOf(phase) ?? status) : status}
      commands={indexOf(state).commandsOf.get(info.name)?.length ?? 0}
    />
  );
}
