import { thumbGaze } from "./thumb.ts";
import { accent } from "./activity.ts";
import { outside } from "./controls.tsx";
import { orbits } from "./stage-atlas.ts";
import { useTheme } from "../views/host.tsx";
import { chart, space, type Ink } from "./stage-ink.ts";
import { useLayoutEffect, useRef, useMemo, useState } from "react";
import { contextOf } from "../facts.ts";
import { acquireCore, releaseCore } from "./depth.ts";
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
import { Bond } from "./bond.tsx";
import { connections, type Connection } from "./connections.ts";
import { Strata, includes, quiet, type Layer } from "./strata.tsx";
import { Filaments } from "./filaments.ts";
import { packet, paths, sky } from "./stage-sky.ts";

type Props = {
  layer: Layer;
  rows: Connection[];
  picked: string | null;
  pinned: boolean;
  show: (id: string | null, pin: boolean) => void;
  step: (direction: number) => void;
  ink: Ink;
  live?: boolean;
  scene: Scene;
  lens: Lens;
  selected: string | null;
  paused: boolean;
  ambient?: boolean;
  listening: boolean;
  labels: boolean;
  onOpen?: (name: string, beside: boolean) => void;
  onAim?: (name: string | null) => void;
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
  private tools = new Map<string, number>();
  private seen = new Set<string>();
  private ingest(scene: Scene, core: NucleusCore, poses: Map<string, Body>, still: boolean) {
    if (this.previous === scene) return null;
    const name = scene.focus.name;
    const changed = this.previous?.focus.name !== name;
    if (changed) {
      this.packets = [];
      if (this.previous) core.react("focus");
    }
    const fresh = scene.events.filter((e) => !this.seen.has(e.id) && Date.now() - e.at < 5000);
    this.seen = new Set(scene.events.map((e) => e.id));
    this.previous = scene;
    if (changed || still) return null;
    return this.dispatch(fresh, core, name, poses);
  }
  private mark(e: SceneEvent) {
    this.flashes.set(e.from, 0.8);
    if (e.kind === "tool" && e.label !== "checkpoint") this.tools.set(e.from, 0.8);
    if (e.kind === "message" || e.kind === "done") this.packets.push({ event: e, age: 0 });
  }
  private dispatch(fresh: SceneEvent[], core: NucleusCore, name: string, poses: Map<string, Body>) {
    let glance: Body | undefined;
    for (const e of fresh.slice(0, 10)) {
      this.mark(e);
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
    layer: Layer,
  ) {
    let glance: Point | null = this.ingest(scene, core, poses, still);
    this.decay(dt, still);
    for (const p of this.packets) {
      const a = poses.get(p.event.from),
        b = poses.get(p.event.to);
      if (a && b && !quiet(layer)) this.emit(ctx, a, b, p.event, p.age, f, ink);
      p.age += dt * (p.event.kind === "done" ? 0.84 : 1.25);
      const arrival = this.arrival(p.event, p.age, core, scene.focus.name, f, a);
      if (arrival) glance = arrival;
    }
    return glance;
  }
  private decay(dt: number, still: boolean) {
    for (const timers of [this.flashes, this.tools]) {
      for (const [name, left] of timers) {
        if (left < dt || still) timers.delete(name);
        else timers.set(name, left - dt);
      }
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
  // A quick tool can start and finish between scene snapshots.
  pulse(name: string) {
    return unit((this.tools.get(name) ?? 0) * 3);
  }
  flash(name: string) {
    return this.flashes.get(name) ?? 0;
  }
}

function outsideLayer(relevant: Set<string> | null, active: string | null, name: string) {
  return relevant && !relevant.has(name) && active !== name;
}
class StagePainter {
  cables = new Filaments();
  over: string | null = null;
  private formation = new Formation();
  readonly core: NucleusCore;
  constructor(core: NucleusCore) {
    this.core = core;
  }
  readonly labels = new Labels();
  private signals = new Signals();
  private drift = { x: 0, y: 0 };
  // A hover stops orbital drift, not work in progress.
  private tiles = new Map<string, HTMLCanvasElement>();
  private activityTime = 0;
  private clock = 0;
  private time = 0;
  private speed = 1;
  sling = new Sling();
  private poses = new Map<string, Body>();
  activeGroup: string | null = null;
  thumb: Point | null = null;
  gaze: Point | null = null;
  pointer: Point | null = null;
  related: string | null = null;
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
  // Directional navigation follows the visible projection, not creation order or stale positions.
  towards(name: string, dx: number, dy: number) {
    const from = this.poses.get(name);
    if (!from) return null;
    let best: Body | null = null,
      score = Infinity;
    for (const b of this.poses.values()) {
      if (b.alpha < 0.3) continue;
      const x = b.x - from.x,
        y = b.y - from.y;
      const forward = x * dx + y * dy,
        side = Math.abs(x * dy - y * dx);
      if (forward <= 0 || side > forward * 2) continue;
      const rank = Math.hypot(x, y) + side * 1.8;
      if (rank < score) {
        best = b;
        score = rank;
      }
    }
    return best?.agent.name ?? null;
  }
  private targetSpeed(f: Field) {
    if (this.hover || this.activeGroup || this.over) return 0;
    return this.pointer && near(this.pointer, f) ? 0.1 : 1;
  }
  private advance(f: Field, p: Props, dt: number) {
    const cursor = this.pointer;
    const target = this.targetSpeed(f);
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * (this.hover ? 22 : 5)));
    this.activityTime += dt;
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
    const phase = a.identity.phase;
    gem(
      ctx,
      a,
      b.x,
      b.y,
      b.radius,
      this.time + phase,
      lit ? 1 : this.signals.flash(a.name),
      ink,
      this.tiles,
      accent(a, this.activityTime, this.signals.pulse(a.name)),
    );
    ctx.restore();
  }
  private focal(ctx: Pen, b: Body, p: Props, dt: number, still: boolean, glance: Point | null) {
    const a = b.agent;
    const size = contextOf(a.t.inference?.readings ?? "");
    ctx.save();
    pinch(ctx, b, this.poses);
    ctx.globalAlpha = b.alpha;
    this.core.draw(ctx, {
      identity: a.identity,
      x: b.x,
      y: b.y,
      radius: b.radius,
      dt,
      heat: a.heat,
      mood: a.status,
      accent: accent(a, this.activityTime, this.signals.pulse(a.name)),
      listening: p.listening,
      pointer: this.thumb ?? this.gaze ?? this.pointer,
      glance,
      reduced: still,
      lightMode: p.ink.lightMode,
      context: size?.window ? unit(size.used / size.window) : 0.36,
    });
    ctx.translate(b.x, b.y);
    if (a.commands.length) {
      const tint = p.ink.lightMode ? a.identity.day : a.identity.night;
      companions(ctx, a.commands.length, b.radius, this.time, tint.rim, b.alpha);
    }
    ctx.restore();
  }
  private clusters(ctx: Pen, ink: Ink) {
    for (const b of this.formation.groups.values())
      cluster(ctx, b.group, b, this.time, b.group.id === this.activeGroup, ink);
  }
  private available = 0;
  private layout(available: number, dt: number, still: boolean) {
    // Resizing the map moves the system, not the stars. Keep the backing
    // store full size and ease the projection into the remaining area.
    const ease = still || !this.available ? 1 : 1 - Math.exp(-dt * 15);
    this.available += (available - this.available) * ease;
    return this.available;
  }
  private activeAgent(p: Props) {
    return p.picked
      ? null
      : (this.hover ?? (this.related && this.formation.poses.has(this.related) ? this.related : p.selected));
  }
  private projectCrew(raw: Body[], p: Props, active: string | null) {
    const wire = p.rows.find((r) => r.id === p.picked);
    const relevant = quiet(p.layer) || p.layer === "all" ? null : new Set(p.rows.flatMap((r) => [r.from, r.to]));
    return raw.map((body) => {
      const b = { ...body };
      if (this.formation.poses.has(b.agent.name)) this.poses.set(b.agent.name, b);
      if (outsideLayer(relevant, active, b.agent.name)) b.alpha = Math.min(b.alpha, 0.31);
      const endpoint = wire && (wire.from === b.agent.name || wire.to === b.agent.name);
      if (wire && !endpoint) b.alpha = Math.min(b.alpha, Math.max(0.32, b.alpha * 0.45));
      if (b.agent.name === active || endpoint) b.alpha = unit(b.alpha / (1 - (b.agent.recession ?? 0) * 0.56));
      return b;
    });
  }
  private pruneTiles(crew: Body[]) {
    if (this.tiles.size > crew.length + 16) {
      const visible = new Set(crew.map((b) => b.agent.identity.seed));
      for (const seed of this.tiles.keys()) if (!visible.has(seed)) this.tiles.delete(seed);
    }
  }
  private labelsEnabled(p: Props, available: DOMRectReadOnly, width: number) {
    return p.labels && (!p.live || !!p.onAim || available.width < width - 40);
  }
  draw(ctx: Pen, p: Props, w: number, h: number, dt: number, still: boolean, available: DOMRectReadOnly) {
    const { lens, scene, ink } = p;
    const count = (scene.groups ?? []).filter((g) => g.id !== scene.expanded).length;
    const f = field(
      this.layout(available.width, dt, still),
      available.height,
      scene.agents.length - 1 + count,
      lens,
      w,
    );
    if (!still) this.advance(f, p, dt);
    const { focus, crew: raw, fade } = this.formation.frame(scene, lens, f, this.clock, dt, still);
    const poses = (this.poses = new Map([[focus.agent.name, focus]]));
    const active = this.activeAgent(p);
    const crew = this.projectCrew(raw, p, active);
    this.pruneTiles(crew);
    this.sling.apply(crew, f, dt, still);
    ctx.clearRect(0, 0, w, h);
    sky(ctx, { x: w / 2, y: h / 2 }, this.time, this.drift, this.formation.camera.sky, f, ink);
    if (lens === "orbit") paths(ctx, f, this.clock, fade * Math.min(1, 0.5 + crew.length + count), ink);
    else orbits(ctx, this.formation.tracks, lens === "constellation", fade, ink);
    this.cables.paint(ctx, poses, p.rows, ink, this.time, active, p.picked, p.layer);
    const glance = this.signals.draw(ctx, scene, this.core, poses, dt, still, f, ink, p.layer);
    mitosis(ctx, poses, ink);
    this.clusters(ctx, ink);
    for (const b of crew) if (b.z < 0) this.satellite(ctx, b, active, ink);
    this.focal(ctx, focus, p, dt, still, glance);
    for (const b of crew) if (b.z >= 0) this.satellite(ctx, b, active, ink);
    this.labels.draw(
      ctx,
      f,
      poses,
      active,
      this.labelsEnabled(p, available, w),
      still ? 1 : dt,
      this.formation.groups,
      this.activeGroup,
      ink,
      lens === "constellation"
        ? {
            hubs: new Set(this.formation.tracks.map((t) => t.hub)),
            cursor: this.pointer,
          }
        : undefined,
    );
    drawPointers(ctx, p, poses, available);
  }
}

// Leave time for a double-click to recenter a satellite instead of opening chat.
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
  function inspect(e: MouseEvent, name: string | null, props: Props) {
    const group = !name && painter.group(position(e));
    if (group) {
      props.onGroup?.(group);
      return true;
    }
    if (props.onAim) {
      const id = !name && painter.cables.pick(position(e), "pointerType" in e && e.pointerType === "touch" ? 14 : 7);
      if (id) {
        props.show(id, true);
        return true;
      }
      props.show(null, false);
    }
    return false;
  }
  function select(name: string | null, props: Props) {
    if (!name || name === props.scene.focus.name) {
      props.onSelect(name);
      return;
    }
    const agent = props.scene.agents.find((a) => a.name === name);
    pending = window.setTimeout(() => {
      const current = read();
      const target = current.scene.agents.find((a) => a.id === agent?.id);
      if (current.scene.focus.id === props.scene.focus.id && target) current.onSelect(target.name);
    }, 235);
  }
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
    if (name && e.shiftKey && props.onOpen) {
      props.onOpen(name, true);
      return;
    }
    if (inspect(e, name, props)) return;
    select(name, props);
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
  const painter = new StagePainter(read().live ? acquireCore(read().scene.focus.id) : new NucleusCore());
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let raf = 0,
    last = 0,
    available: DOMRectReadOnly | undefined,
    width = 0,
    height = 0;
  let expiry = 0;
  function schedule() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function sizeCanvas() {
    const scale = Math.min(window.devicePixelRatio, 2, Math.sqrt(4_500_000 / (width * height)));
    const w = Math.round(width * scale),
      h = Math.round(height * scale);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }
  function tick(now: number) {
    raf = 0;
    if (!width || !height || !available) return;
    const props = read();
    const still = motion.matches || props.paused;
    clearTimeout(expiry);
    if (!still) schedule();
    else if (props.layer === "recent") {
      // No animation loop in reduced motion; retire trails on time anyway.
      const now = Date.now();
      const left = props.rows.map((r) => r.at + 60_000 - now).filter((ms) => ms > 0 && ms <= 60_000);
      if (left.length) expiry = window.setTimeout(schedule, Math.min(...left) + 5);
    }
    const dt = Math.min(0.075, (now - last) / 1000);
    last = now;
    sizeCanvas();
    if (props.ambient) hover(null);
    painter.thumb = still ? null : thumb.read(now);
    painter.draw(ctx, props, width, height, dt, still, available);
    hover(painter.pointer);
  }
  function hover(point: Point | null) {
    painter.pointer = point;
    const props = read();
    if (props.pinned) painter.pointer = null;
    if (painter.sling.held || props.pinned || !point) return updateHover(props, null, null, null);
    const name = painter.pick(point);
    const group = !name ? painter.group(point) : null;
    const over = props.onAim && !name && !group ? painter.cables.pick(point) : null;
    updateHover(props, name, group, over);
  }
  function updateHover(props: Props, name: string | null, group: string | null, over: string | null) {
    if (name === painter.hover && group === painter.activeGroup && over === painter.over) return;
    painter.over = over;
    if (!props.pinned) props.show(over, false);
    painter.hover = name;
    painter.activeGroup = group;
    if (!painter.sling.held) canvas.style.cursor = name || group || over ? "pointer" : "";
    read().onHover(name);
    schedule();
  }
  let aim: string | null = null;
  const reset = (e?: PointerEvent) => {
    if (e && (e.target as Element)?.closest?.(".nu-compass")) return;
    if (aim) {
      aim = null;
      read().onAim?.(null);
      schedule();
    }
  };
  function stageTarget(el: HTMLElement) {
    return el === document.body || el.id === "main" || el === canvas;
  }
  function handlesKeys(el: HTMLElement) {
    return (
      stageTarget(el) ||
      el.closest(".nu-bond,.nu-lenses,.nu-tools,.nu-strata") ||
      el.matches(".rail-spine [aria-current=true],.brand")
    );
  }
  function connectionKey(e: KeyboardEvent, p: Props) {
    if (e.key === "Escape" && p.picked) {
      e.preventDefault();
      p.show(null, false);
      hover(null);
      canvas.focus({ preventScroll: true });
      return true;
    }
    if (!handlesKeys(e.target as HTMLElement)) return true;
    if (e.key === "[" || e.key === "]") {
      e.preventDefault();
      reset();
      hover(null);
      p.step(e.key === "]" ? 1 : -1);
      return true;
    }
    return p.pinned;
  }
  function aimAction(e: KeyboardEvent, p: Props, name: string) {
    if (e.key === "Escape" && aim) {
      e.preventDefault();
      reset();
      return true;
    }
    if (e.key === "c" && aim) {
      e.preventDefault();
      reset();
      p.onFocus(name);
      return true;
    }
    return false;
  }
  function moveAim(e: KeyboardEvent, name: string, p: Navigable) {
    const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft"),
      dy = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
    if (!dx && !dy) return;
    e.preventDefault();
    hover(null);
    aim = painter.towards(name, dx, dy) ?? name;
    p.onAim(aim);
    schedule();
  }
  type Navigable = Props & Required<Pick<Props, "onAim" | "onOpen">>;
  function navigable(p: Props): p is Navigable {
    return !!p.onAim && !!p.onOpen;
  }
  function key(e: KeyboardEvent) {
    const p = read();
    if (!navigable(p) || outside(e) || e.isComposing) return;
    if (aim && p.selected !== aim) aim = null;
    if (connectionKey(e, p)) return;
    navigate(e, p);
  }
  function navigate(e: KeyboardEvent, p: Navigable) {
    if (aim && !p.scene.agents.some((a) => a.name === aim)) {
      reset();
      return;
    }
    const name = aim ?? p.scene.focus.name;
    if ((e.key === "Enter" || e.key === "o") && (aim || stageTarget(e.target as HTMLElement))) {
      e.preventDefault();
      if (e.repeat) return;
      reset();
      p.onOpen(name, e.shiftKey);
      return;
    }
    if (!aimAction(e, p, name)) moveAim(e, name, p);
  }
  document.addEventListener("keydown", key);
  document.addEventListener("pointerdown", reset, true);
  const move = (e: PointerEvent) => {
    if (aim) return;
    if (!read().ambient && e.pointerType !== "touch") {
      hover(position(e));
      if (read().lens === "constellation") schedule();
    }
  };
  const leave = () => {
    hover(null);
    schedule();
  };
  // Let the eyes see through the reader without hover, picking or orbital drag.
  const field = canvas.closest<HTMLElement>(".nu-field");
  const thumb = thumbGaze(canvas, field, motion);
  function follow(e: Event) {
    const target = e.target instanceof Element ? e.target : null;
    const peer = target?.closest<HTMLElement>("[data-peer]")?.dataset.peer ?? null;
    if (peer !== painter.related) {
      painter.related = peer;
      schedule();
    }
    painter.gaze = null;
    if (!(e instanceof PointerEvent) || e.pointerType === "touch" || !(e.target as Element).closest(".nu-reading"))
      return;
    const box = canvas.getBoundingClientRect();
    painter.gaze = { x: e.clientX - box.left, y: e.clientY - box.top };
  }
  const clear = () => {
    painter.gaze = null;
    painter.related = null;
    schedule();
  };
  field?.addEventListener("pointermove", follow, true);
  field?.addEventListener("focusin", follow, true);
  field?.addEventListener("focusout", clear);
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

  const fontsLoaded = () => {
    painter.labels.metrics.clear();
    schedule();
  };
  document.fonts.addEventListener("loadingdone", fontsLoaded);
  document.addEventListener("visibilitychange", schedule);
  motion.addEventListener("change", schedule);
  return {
    schedule,
    read: () => (available ? anchor(read(), painter.pointer, painter.hover, available) : null),
    dispose() {
      if (read().live) releaseCore(read().scene.focus.id, painter.core);
      clearTimeout(expiry);
      cancelAnimationFrame(raf);
      size.disconnect();
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", reset, true);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      field?.removeEventListener("pointermove", follow, true);
      field?.removeEventListener("focusin", follow, true);
      field?.removeEventListener("focusout", clear);
      field?.removeEventListener("pointerleave", clear);
      thumb.dispose();
      clicks();
      document.fonts.removeEventListener("loadingdone", fontsLoaded);
      document.removeEventListener("visibilitychange", schedule);
      motion.removeEventListener("change", schedule);
    },
  };
}

type StageInput = Omit<Props, "layer" | "ink" | "rows" | "picked" | "show" | "pinned" | "step">;
function useConnections(input: StageInput) {
  const [filter, choose] = useState<Layer>("recent");
  const layer = input.onAim ? filter : "recent";
  const all = useMemo(() => connections(input.scene), [input.scene]);
  const rows = useMemo(() => (quiet(layer) ? all : all.filter((r) => includes(r, layer))), [all, layer]);
  const [choice, set] = useState<{ id: string; pin: boolean } | null>(null);
  const row = input.onAim && rows.find((r) => r.id === choice?.id);
  const pinned = !!row && !!choice?.pin;
  function show(id: string | null, pin: boolean) {
    set((prev) => (!id ? null : prev?.id === id && prev.pin === pin ? prev : { id, pin }));
  }
  function step(dir: number) {
    if (!rows.length) return;
    const index = row ? rows.indexOf(row) : dir > 0 ? -1 : 0;
    show(rows[(index + dir + rows.length) % rows.length]!.id, true);
  }
  useLayoutEffect(() => {
    set(null);
    // Preserve the chosen level of detail when moving between systems.
  }, [input.scene.focus.id, input.lens, !!input.onAim, input.scene.expanded]);
  return { all, layer, rows, row, pinned, show, step, choose };
}
function stageLabel(scene: Scene) {
  return scene.systems
    ? `${scene.agents.length} agents in ${scene.systems.length} systems. Use Find agent to open a chat.`
    : `${scene.focus.name}, ${scene.focus.status}, ${scene.agents.length - 1} orbiting agents. Use Find agent to chat or center one.`;
}
export function Stage(input: StageInput) {
  const { all, layer, rows, row, pinned, show, step, choose } = useConnections(input);
  const props = {
    ...input,
    layer,
    rows,
    show,
    pinned,
    picked: row?.id ?? null,
    step,
    paused: input.paused || pinned,
    ink: useTheme() === "light" ? chart : space,
  };
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef(props);
  const loop = useRef<ReturnType<typeof stage> | null>(null);
  useLayoutEffect(() => {
    current.current = props;
  });
  // Keep callbacks current without repainting a paused or reduced-motion
  // canvas on every streamed preview. Presence and input schedule separately.
  useLayoutEffect(() => {
    loop.current?.schedule();
  }, [
    input.scene,
    input.lens,
    input.live,
    input.listening,
    input.labels,
    input.ambient,
    input.selected,
    !!input.onAim,
    props.paused,
    props.ink,
    props.picked,
    pinned,
    layer,
    rows,
  ]);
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
    <>
      <canvas
        ref={canvas}
        tabIndex={input.onAim ? 0 : undefined}
        role="img"
        aria-keyshortcuts={input.onAim ? "[ ]" : undefined}
        aria-label={stageLabel(props.scene)}
      />
      {input.onAim && !input.scene.expanded && (
        <Strata
          rows={all}
          layer={layer}
          ink={props.ink}
          change={(next) => {
            show(null, false);
            choose(next);
          }}
        />
      )}
      {row && (
        <Bond
          key={row.id}
          scene={input.scene}
          row={row}
          pin={pinned}
          select={input.onSelect}
          step={step}
          close={() => {
            show(null, false);
            canvas.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
