import { useLayoutEffect, useRef } from "react";
import { contextOf } from "../facts.ts";
import { NucleusCore } from "./core.ts";
import { companions, gem, tint } from "./gems.ts";
import type { Lens, Scene, SceneEvent } from "./model.ts";
import { field, Formation, unit, type Body, type Field, type Point } from "./orbital.ts";
import { Labels } from "./stage-labels.ts";
import { halo, links, packet, paths, sky } from "./stage-sky.ts";

type Props = {
  scene: Scene;
  lens: Lens;
  selected: string | null;
  paused: boolean;
  listening: boolean;
  labels: boolean;
  onSelect: (name: string | null) => void;
  onFocus: (name: string) => void;
  onHover: (name: string | null) => void;
};
type Pen = CanvasRenderingContext2D;

function position(e: MouseEvent): Point {
  return { x: e.offsetX, y: e.offsetY };
}
function near(p: Point, f: Field) {
  return f.planes.some((r) => {
    const x = p.x - f.x,
      y = p.y - f.y,
      s = Math.sin(r.tilt),
      c = Math.cos(r.tilt);
    return Math.abs(Math.hypot((x * c + y * s) / r.rx, (y * c - x * s) / r.ry) - 1) < 0.17;
  });
}
function hit(poses: Map<string, Body>, p: Point) {
  let nearest: Body | undefined,
    score = 1;
  for (const b of poses.values()) {
    const d = Math.hypot(b.x - p.x, b.y - p.y) / Math.max(20, b.radius + 7);
    if (d < score && b.alpha > 0.3) {
      nearest = b;
      score = d;
    }
  }
  return nearest;
}
function react(core: NucleusCore, event: SceneEvent) {
  switch (event.kind) {
    case "done":
      core.react("success");
      break;
    case "tool":
      core.react(event.label === "checkpoint" ? "checkpoint" : "tool");
      break;
    case "spawn":
    case "fork":
      core.react("spawn");
      break;
    case "message":
    case "error":
      core.react(event.kind);
      break;
  }
}

class Signals {
  private previous: Scene | null = null;
  private packets: { event: SceneEvent; age: number }[] = [];
  private flashes = new Map<string, number>();
  private seen = new Set<string>();
  private ingest(scene: Scene, core: NucleusCore, poses: Map<string, Body>, still: boolean) {
    if (this.previous === scene) return null;
    const name = scene.focus.name;
    const changed = this.previous?.focus.name !== name;
    if (changed) {
      this.packets = [];
      core.react("focus");
    }
    if (!still && scene.focus.pulseAt !== this.previous?.focus.pulseAt && scene.focus.pulseAt) core.react("tool");
    const fresh = scene.events.filter((e) => !this.seen.has(e.id) && Date.now() - e.at < 5000);
    this.seen = new Set(scene.events.map((e) => e.id));
    this.previous = scene;
    if (changed || still) return null;
    return this.dispatch(fresh, core, name, poses);
  }
  private dispatch(fresh: SceneEvent[], core: NucleusCore, name: string, poses: Map<string, Body>) {
    let glance: Body | undefined;
    for (const e of fresh.slice(0, 10)) {
      this.flashes.set(e.from, 0.8);
      if (e.kind === "message" || e.kind === "done") this.packets.push({ event: e, age: 0 });
      if (e.from !== name && e.to !== name) continue;
      react(core, e);
      glance ??= poses.get(e.from === name ? e.to : e.from);
    }
    return glance ?? null;
  }
  draw(ctx: Pen, scene: Scene, core: NucleusCore, poses: Map<string, Body>, dt: number, still: boolean, f: Field) {
    const glance = this.ingest(scene, core, poses, still);
    for (const [name, left] of this.flashes) {
      if (left < dt || still) this.flashes.delete(name);
      else this.flashes.set(name, left - dt);
    }
    this.packets = still ? [] : this.packets.filter((p) => p.age < 1).slice(-16);
    for (const p of this.packets) {
      const a = poses.get(p.event.from),
        b = poses.get(p.event.to);
      if (a && b) this.emit(ctx, a, b, p.event, p.age, f);
      p.age += dt * (p.event.kind === "done" ? 0.84 : 1.25);
    }
    return glance;
  }
  private emit(ctx: Pen, from: Body, to: Body, event: SceneEvent, age: number, f: Field) {
    if (from !== to) packet(ctx, from, to, event, age);
    else if (event.kind === "message" && event.label === "human message")
      packet(ctx, { ...from, x: f.x, y: 2 * f.y, radius: 0 }, to, event, age);
  }
  flash(name: string) {
    return this.flashes.get(name) ?? 0;
  }
}

class StagePainter {
  private formation = new Formation();
  private core = new NucleusCore();
  private labels = new Labels();
  private signals = new Signals();
  private drift = { x: 0, y: 0 };
  private clock = 0;
  private time = 0;
  private speed = 1;
  pointer: Point | null = null;
  hover: string | null = null;
  pick(p: Point) {
    return (hit(this.formation.poses, p) ?? this.labels.hit(p))?.agent.name ?? null;
  }
  private advance(f: Field, p: Props, dt: number) {
    const cursor = this.pointer;
    const target = this.hover ? 0 : cursor && near(cursor, f) ? 0.1 : 1;
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * (this.hover ? 22 : 5)));
    this.time += dt * this.speed;
    this.clock += dt * this.speed * (p.lens === "orbit" ? 1 : 0.24) * (p.listening ? 0.42 : 1);
    const pull = 1 - Math.exp(-dt * 3);
    this.drift.x += ((cursor ? cursor.x / f.x - 1 : 0) * 3 - this.drift.x) * pull;
    this.drift.y += ((cursor ? cursor.y / f.y - 1 : 0) * 3 - this.drift.y) * pull;
  }
  private satellite(ctx: Pen, b: Body, active: string | null) {
    const a = b.agent;
    const lit = a.name === active;
    ctx.save();
    ctx.globalAlpha = b.alpha;
    const phase = a.id.charCodeAt(0) + a.name.charCodeAt(0) * 0.17;
    gem(ctx, a, b.x, b.y, b.radius, this.time + phase, lit ? 1 : this.signals.flash(a.name));
    halo(ctx, b, tint(a), this.time, lit);
    ctx.restore();
  }
  private focal(ctx: Pen, b: Body, p: Props, dt: number, still: boolean, glance: Point | null) {
    const a = b.agent;
    const size = contextOf(a.t.inference?.readings ?? "");
    ctx.save();
    ctx.globalAlpha = b.alpha;
    this.core.draw(ctx, {
      x: b.x,
      y: b.y,
      radius: b.radius,
      dt,
      heat: a.heat,
      mood: a.status,
      listening: p.listening,
      pointer: this.pointer,
      glance,
      reduced: still,
      context: size?.window ? unit(size.used / size.window) : 0.36,
    });
    ctx.translate(b.x, b.y);
    if (a.commands.length) companions(ctx, Math.min(6, a.commands.length), b.radius, this.time, tint(a), b.alpha);
    ctx.restore();
  }
  private available = 0;
  private layout(available: number, dt: number, still: boolean) {
    // Opening the inspector moves the system, not the stars. Keep the backing
    // store full size and ease the projection into the remaining area.
    const ease = still || !this.available ? 1 : 1 - Math.exp(-dt * 15);
    this.available += (available - this.available) * ease;
    return this.available;
  }
  draw(ctx: Pen, p: Props, w: number, h: number, dt: number, still: boolean, available: number) {
    const { lens, scene } = p;
    const f = field(this.layout(available, dt, still), h, scene.agents.length - 1, lens);
    if (!still) this.advance(f, p, dt);
    const { focus, crew, fade } = this.formation.frame(scene, lens, f, this.clock, dt, still);
    const poses = this.formation.poses;
    const active = this.hover ?? p.selected;
    ctx.clearRect(0, 0, w, h);
    sky(ctx, { x: w / 2, y: h / 2 }, this.time, this.drift);
    paths(ctx, f, lens, this.clock, fade * (crew.length ? 1 : 0.5));
    links(ctx, poses, scene.edges, lens, this.time, active);
    const glance = this.signals.draw(ctx, scene, this.core, poses, dt, still, f);
    for (const b of crew) if (b.z < 0) this.satellite(ctx, b, active);
    this.focal(ctx, focus, p, dt, still, glance);
    for (const b of crew) if (b.z >= 0) this.satellite(ctx, b, active);
    this.labels.draw(ctx, f, poses, active, p.labels, still ? 1 : dt);
  }
}

// Don't let a newly opened inspector swallow the second click on a right-hand
// satellite. A click elsewhere or a keystroke supersedes the pending gesture.
function interactions(canvas: HTMLCanvasElement, read: () => Props, painter: StagePainter) {
  let pending = 0;
  let clicked: string | null = null;
  const cancel = () => window.clearTimeout(pending);
  const click = (e: MouseEvent) => {
    cancel();
    if (e.detail === 2 && clicked) {
      read().onFocus(clicked);
      clicked = null;
      return;
    }
    const name = painter.pick(position(e));
    clicked = name;
    const props = read();
    if (!name || name === props.scene.focus.name || props.selected) {
      props.onSelect(name);
      return;
    }
    const agent = props.scene.agents.find((a) => a.name === name);
    pending = window.setTimeout(() => {
      const current = read();
      if (current.scene.focus.id === props.scene.focus.id && current.scene.agents.some((a) => a.id === agent?.id))
        current.onSelect(name);
    }, 235);
  };
  canvas.addEventListener("click", click);
  document.addEventListener("pointerdown", cancel, true);
  document.addEventListener("keydown", cancel, true);
  return () => {
    cancel();
    canvas.removeEventListener("click", click);
    document.removeEventListener("pointerdown", cancel, true);
    document.removeEventListener("keydown", cancel, true);
  };
}

function stage(canvas: HTMLCanvasElement, ctx: Pen, read: () => Props) {
  const painter = new StagePainter();
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let raf = 0,
    last = 0,
    available = 0,
    width = 0,
    height = 0;
  function schedule() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function tick(now: number) {
    raf = 0;
    if (!width || !height) return;
    const props = read();
    const still = motion.matches || props.paused;
    if (!still) schedule();
    const dt = Math.min(0.075, (now - last) / 1000);
    last = now;
    const scale = Math.min(window.devicePixelRatio, 2, Math.sqrt(4_500_000 / (width * height)));
    const w = Math.round(width * scale),
      h = Math.round(height * scale);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    painter.draw(ctx, props, width, height, dt, still, available || width);
    hover(painter.pointer);
  }
  function hover(point: Point | null) {
    painter.pointer = point;
    const name = point ? painter.pick(point) : null;
    if (name === painter.hover) return;
    painter.hover = name;
    canvas.style.cursor = name ? "pointer" : "";
    read().onHover(name);
    schedule();
  }
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "touch") hover(position(e));
  };
  const leave = () => hover(null);
  const clicks = interactions(canvas, read, painter);
  const size = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === canvas) {
        width = entry.contentRect.width;
        height = entry.contentRect.height;
      } else available = entry.contentRect.width;
    }
    schedule();
  });
  size.observe(canvas);
  size.observe(canvas.parentElement!);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerleave", leave);

  document.addEventListener("visibilitychange", schedule);
  motion.addEventListener("change", schedule);
  return {
    schedule,
    dispose() {
      cancelAnimationFrame(raf);
      size.disconnect();
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      clicks();
      document.removeEventListener("visibilitychange", schedule);
      motion.removeEventListener("change", schedule);
    },
  };
}

export function Stage(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef(props);
  const loop = useRef<ReturnType<typeof stage> | null>(null);
  useLayoutEffect(() => {
    current.current = props;
    loop.current?.schedule();
  });
  useLayoutEffect(() => {
    const node = canvas.current!;
    const ctx = node.getContext("2d");
    if (!ctx) return;
    const controller = stage(node, ctx, () => current.current);
    loop.current = controller;
    return () => {
      controller.dispose();
      loop.current = null;
    };
  }, []);
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={`${props.scene.focus.name}, ${props.scene.focus.status}, ${props.scene.agents.length - 1} orbiting agents. Use Find agent to inspect or center one.`}
    />
  );
}
