import { orbits } from "./stage-atlas.ts";
import { useTheme } from "../views/host.tsx";
import { chart, space, type Ink } from "./stage-ink.ts";
import { useLayoutEffect, useRef } from "react";
import { contextOf } from "../facts.ts";
import { NucleusCore } from "./core.ts";
import { cluster } from "./facet-cluster.ts";
import { mitosis, pinch } from "./facet-division.ts";
import { Sling } from "./flight-drag.ts";
import { gestures, position } from "./flight-input.ts";
import { companions, gem } from "./gems.ts";
import type { Lens, Scene, SceneEvent } from "./model.ts";
import { field, Formation, unit, type Body, type Field, type Point } from "./orbital.ts";
import { anchor, drawPointers, registerStage } from "./pointers.ts";
import { Labels } from "./stage-labels.ts";
import { halo, links, packet, paths, sky } from "./stage-sky.ts";

type Props = {
  ink: Ink;
  live?: boolean;
  scene: Scene;
  lens: Lens;
  selected: string | null;
  paused: boolean;
  ambient?: boolean;
  listening: boolean;
  labels: boolean;
  onGroup?: (id: string) => void;
  onSelect: (name: string | null) => void;
  onFocus: (name: string) => void;
  onHover: (name: string | null) => void;
};
type Pen = CanvasRenderingContext2D;

function near(p: Point, f: Field) {
  return f.planes.some((r) => {
    const x = p.x - f.x,
      y = p.y - f.y,
      s = Math.sin(r.tilt),
      c = Math.cos(r.tilt);
    return Math.abs(Math.hypot((x * c + y * s) / r.rx, (y * c - x * s) / r.ry) - 1) < 0.17;
  });
}
function hit<T extends Point & { radius: number; alpha: number }>(poses: Map<string, T>, p: Point) {
  let nearest: T | undefined,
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
  draw(
    ctx: Pen,
    scene: Scene,
    core: NucleusCore,
    poses: Map<string, Body>,
    dt: number,
    still: boolean,
    f: Field,
    ink: Ink,
  ) {
    let glance: Point | null = this.ingest(scene, core, poses, still);
    this.decay(dt, still);
    for (const p of this.packets) {
      const a = poses.get(p.event.from),
        b = poses.get(p.event.to);
      if (a && b) this.emit(ctx, a, b, p.event, p.age, f, ink);
      p.age += dt * (p.event.kind === "done" ? 0.84 : 1.25);
      const arrival = this.arrival(p.event, p.age, core, scene.focus.name, f, a);
      if (arrival) glance = arrival;
    }
    return glance;
  }
  private decay(dt: number, still: boolean) {
    for (const [name, left] of this.flashes) {
      if (left < dt || still) this.flashes.delete(name);
      else this.flashes.set(name, left - dt);
    }
    this.packets = still ? [] : this.packets.filter((p) => p.age < 1).slice(-16);
  }
  private arrival(event: SceneEvent, age: number, core: NucleusCore, focus: string, f: Field, from?: Body) {
    if (event.kind !== "message" || event.to !== focus) return null;
    const human = event.label === "human message";
    if (age >= 1) core.react(human ? "human" : "message");
    else if (age > 0.48) return human ? { x: f.x, y: 2 * f.y } : from;
    return null;
  }
  private emit(ctx: Pen, from: Body, to: Body, event: SceneEvent, age: number, f: Field, ink: Ink) {
    if (from !== to) packet(ctx, from, to, event, age, ink);
    else if (event.kind === "message" && event.label === "human message")
      packet(ctx, { ...from, x: f.x, y: 2 * f.y, radius: 0 }, to, event, age, ink);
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
  sling = new Sling();
  private poses = new Map<string, Body>();
  activeGroup: string | null = null;
  gaze: Point | null = null;
  pointer: Point | null = null;
  hover: string | null = null;
  body(p: Point) {
    return hit(this.poses, p) ?? this.labels.hit(p);
  }
  pick(p: Point) {
    return this.body(p)?.agent.name ?? null;
  }
  group(p: Point) {
    return hit(this.formation.groups, p)?.group.id ?? this.labels.hitGroup(p);
  }
  private advance(f: Field, p: Props, dt: number) {
    const cursor = this.pointer;
    const target = this.hover || this.activeGroup ? 0 : cursor && near(cursor, f) ? 0.1 : 1;
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * (this.hover ? 22 : 5)));
    this.time += dt * this.speed;
    this.clock += dt * this.speed * (p.lens === "orbit" ? 1 : 0.24) * (p.listening ? 0.42 : 1);
    const pull = 1 - Math.exp(-dt * 3);
    this.drift.x += ((cursor ? cursor.x / f.x - 1 : 0) * 3 - this.drift.x) * pull;
    this.drift.y += ((cursor ? cursor.y / f.y - 1 : 0) * 3 - this.drift.y) * pull;
  }
  private satellite(ctx: Pen, b: Body, active: string | null, ink: Ink) {
    const a = b.agent;
    const lit = a.name === active;
    ctx.save();
    pinch(ctx, b, this.poses);
    ctx.globalAlpha = b.alpha;
    const phase = a.id.charCodeAt(0) + a.name.charCodeAt(0) * 0.17;
    gem(ctx, a, b.x, b.y, b.radius, this.time + phase, lit ? 1 : this.signals.flash(a.name), ink);
    halo(ctx, b, ink.status[a.status], this.time, lit);
    ctx.restore();
  }
  private focal(ctx: Pen, b: Body, p: Props, dt: number, still: boolean, glance: Point | null) {
    const a = b.agent;
    const size = contextOf(a.t.inference?.readings ?? "");
    ctx.save();
    pinch(ctx, b, this.poses);
    ctx.globalAlpha = b.alpha;
    this.core.draw(ctx, {
      x: b.x,
      y: b.y,
      radius: b.radius,
      dt,
      heat: a.heat,
      mood: a.status,
      listening: p.listening,
      pointer: this.gaze ?? this.pointer,
      glance,
      reduced: still,
      lightMode: p.ink.lightMode,
      context: size?.window ? unit(size.used / size.window) : 0.36,
    });
    ctx.translate(b.x, b.y);
    if (a.commands.length)
      companions(ctx, Math.min(6, a.commands.length), b.radius, this.time, p.ink.status[a.status], b.alpha);
    ctx.restore();
  }
  private clusters(ctx: Pen, ink: Ink) {
    for (const b of this.formation.groups.values())
      cluster(ctx, b.group, b, this.time, b.group.id === this.activeGroup, ink);
  }
  private available = 0;
  private layout(available: number, dt: number, still: boolean) {
    // Opening the inspector moves the system, not the stars. Keep the backing
    // store full size and ease the projection into the remaining area.
    const ease = still || !this.available ? 1 : 1 - Math.exp(-dt * 15);
    this.available += (available - this.available) * ease;
    return this.available;
  }
  draw(ctx: Pen, p: Props, w: number, h: number, dt: number, still: boolean, available: DOMRectReadOnly) {
    const { lens, scene, ink } = p;
    const count = (scene.groups ?? []).filter((g) => g.id !== scene.expanded).length;
    const f = field(this.layout(available.width, dt, still), available.height, scene.agents.length - 1 + count, lens);
    if (!still) this.advance(f, p, dt);
    const { focus, crew: raw, fade } = this.formation.frame(scene, lens, f, this.clock, dt, still);
    const poses = (this.poses = new Map([[focus.agent.name, focus]]));
    const active = this.hover ?? p.selected;
    const crew = raw.map((body) => {
      const b = { ...body };
      if (this.formation.poses.has(b.agent.name)) poses.set(b.agent.name, b);
      if (b.agent.name === active) b.alpha = unit(b.alpha / (1 - (b.agent.recession ?? 0) * 0.56));
      return b;
    });
    this.sling.apply(crew, f, dt, still);
    ctx.clearRect(0, 0, w, h);
    sky(ctx, { x: w / 2, y: h / 2 }, this.time, this.drift, this.formation.camera.sky, f, ink);
    if (lens === "orbit") paths(ctx, f, this.clock, fade * Math.min(1, 0.5 + crew.length + count), ink);
    else orbits(ctx, this.formation.tracks, lens === "constellation", fade, ink);
    links(ctx, poses, scene.edges, lens, this.time, active, ink);
    const glance = this.signals.draw(ctx, scene, this.core, poses, dt, still, f, ink);
    mitosis(ctx, poses, ink);
    this.clusters(ctx, ink);
    for (const b of crew) if (b.z < 0) this.satellite(ctx, b, active, ink);
    this.focal(ctx, focus, p, dt, still, glance);
    for (const b of crew) if (b.z >= 0) this.satellite(ctx, b, active, ink);
    this.labels.draw(ctx, f, poses, active, p.labels, still ? 1 : dt, this.formation.groups, this.activeGroup, ink);
    drawPointers(ctx, p, poses, available);
  }
}

// Don't let a newly opened inspector swallow the second click on a right-hand
// satellite. A click elsewhere or a keystroke supersedes the pending gesture.
function interactions(canvas: HTMLCanvasElement, read: () => Props, painter: StagePainter, schedule: () => void) {
  const drag = gestures(
    canvas,
    painter.sling,
    (p) => {
      const body = painter.body(p);
      return body?.agent.name === read().scene.focus.name ? undefined : body;
    },
    schedule,
  );
  let pending = 0;
  let clicked: string | null = null;
  const cancel = () => window.clearTimeout(pending);
  const click = (e: MouseEvent) => {
    cancel();
    if (drag.dragged()) {
      clicked = null;
      return;
    }
    if (e.detail === 2 && clicked) {
      read().onFocus(clicked);
      clicked = null;
      return;
    }
    const name = painter.pick(position(e));
    clicked = name;
    const props = read();
    const group = !name && painter.group(position(e));
    if (group) {
      props.onGroup?.(group);
      return;
    }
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
    drag.dispose();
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
    available: DOMRectReadOnly | undefined,
    width = 0,
    height = 0;
  function schedule() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function tick(now: number) {
    raf = 0;
    if (!width || !height || !available) return;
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
    if (props.ambient) hover(null);
    painter.draw(ctx, props, width, height, dt, still, available);
    hover(painter.pointer);
  }
  function hover(point: Point | null) {
    painter.pointer = point;
    if (painter.sling.held) point = null;
    const name = point ? painter.pick(point) : null;
    const group = point && !name ? painter.group(point) : null;
    if (name === painter.hover && group === painter.activeGroup) return;
    painter.hover = name;
    painter.activeGroup = group;
    if (!painter.sling.held) canvas.style.cursor = name || group ? "pointer" : "";
    read().onHover(name);
    schedule();
  }
  const move = (e: PointerEvent) => {
    if (!read().ambient && e.pointerType !== "touch") hover(position(e));
  };
  const leave = () => hover(null);
  // Let the eyes see through the reader without hover, picking or orbital drag.
  const field = canvas.closest(".nu-field");
  function follow(e: Event) {
    painter.gaze = null;
    if (!(e instanceof PointerEvent) || e.pointerType === "touch" || !(e.target as Element).closest(".nu-reading"))
      return;
    const box = canvas.getBoundingClientRect();
    painter.gaze = { x: e.clientX - box.left, y: e.clientY - box.top };
  }
  const clear = () => {
    painter.gaze = null;
  };
  field?.addEventListener("pointermove", follow, true);
  field?.addEventListener("pointerleave", clear);
  const clicks = interactions(canvas, read, painter, schedule);
  const size = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === canvas) {
        width = entry.contentRect.width;
        height = entry.contentRect.height;
      } else available = entry.contentRect;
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
    read: () => (available ? anchor(read(), painter.pointer, painter.hover, available) : null),
    dispose() {
      cancelAnimationFrame(raf);
      size.disconnect();
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      field?.removeEventListener("pointermove", follow, true);
      field?.removeEventListener("pointerleave", clear);
      clicks();
      document.removeEventListener("visibilitychange", schedule);
      motion.removeEventListener("change", schedule);
    },
  };
}

export function Stage(input: Omit<Props, "ink">) {
  const props = { ...input, ink: useTheme() === "light" ? chart : space };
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
  useLayoutEffect(() => {
    return input.live && loop.current ? registerStage(loop.current) : undefined;
  }, [input.live]);
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={
        props.scene.systems
          ? `${props.scene.agents.length} agents in ${props.scene.systems.length} orbits. Use Find agent to inspect one.`
          : `${props.scene.focus.name}, ${props.scene.focus.status}, ${props.scene.agents.length - 1} orbiting agents. Use Find agent to inspect or center one.`
      }
    />
  );
}
