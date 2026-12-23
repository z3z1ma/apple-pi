import { arrange, atlas, retainSeats, type Track } from "./atlas.ts";
import { releaseDelay } from "./core.ts";
import { Camera } from "./flight.ts";
import type { Agent, AgentGroup, Lens, Scene } from "./model.ts";

export type Point = { x: number; y: number };
type Pose = Point & { z: number; radius: number; alpha: number };
export type Body = Pose & { agent: Agent; division?: number };
type Cluster = Pose & { group: AgentGroup };
type Plane = { rx: number; ry: number; tilt: number };
export type Field = Point & { planes: Plane[]; radius: number; gem: number; gutter: number };
export const turn = Math.PI * 2;
export const unit = (x: number) => Math.min(1, Math.max(0, x));
const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// Match the desktop connection strip in strata.css against the full canvas,
// even when the inspector opens. Reserve both sides to keep the atlas centered.
function atlasGutter(width: number, canvasWidth: number, lens: Lens) {
  return lens !== "orbit" && canvasWidth >= 900 ? Math.min(74, width * 0.15) : 0;
}

// Leave room for the near-side glyphs, nameplates and the core's corona.
export function field(width: number, height: number, count: number, lens: Lens, canvasWidth = width): Field {
  const small = Math.min(width, height);
  const far = lens === "constellation";
  const gem = Math.max(
    6,
    Math.min(far ? 17 : 34, small * (far ? 0.031 : 0.049), (small * 0.14) / Math.sqrt(count || 1)),
  );
  const rx = Math.max(1, Math.min(width * 0.45 - gem, height * 0.64));
  const ry = Math.max(
    1,
    Math.min(height * 0.45 - gem, width * 0.51, rx * 0.87, Math.max(height * 0.33, height * 0.5 - gem * 1.2 - 50)),
  );
  const split = count > 8;
  const tilt = lens === "orbit" ? Math.min(0.19, (0.13 * ry) / rx + 0.07) : 0;
  const planes = [{ rx, ry, tilt: -tilt }];
  if (split) planes.push({ rx: rx * 0.66, ry: ry * 0.68, tilt: tilt * 0.66 });
  const scale = far ? 0.098 : split ? 0.14 : count ? 0.16 : 0.202;
  return {
    x: width / 2,
    y: height / 2,
    gutter: atlasGutter(width, canvasWidth, lens),
    planes,
    radius: Math.max(1, Math.min(168, small * scale, ry * 0.52)),
    gem,
  };
}

export function project(field: Point, plane: Plane, angle: number) {
  const u = plane.rx * Math.cos(angle),
    v = plane.ry * Math.sin(angle);
  const c = Math.cos(plane.tilt),
    s = Math.sin(plane.tilt);
  return { x: field.x + u * c - v * s, y: field.y + u * s + v * c, z: Math.sin(angle) };
}

// Tie rank seeds the rings on entry, but a completed handoff must not
// move a satellite (and everyone after it) to another seat or plane.
function ordered(scene: Scene, lens: Lens, previous: string[]) {
  const agents = scene.agents.filter((a) => a.id !== scene.focus.id);
  if (lens === "orbit") {
    const tier = (a: Agent) => scene.ties?.get(a.id)?.rank ?? 0;
    agents.sort((a, b) => tier(a) - tier(b));
  }
  return retainSeats(
    agents.map((a) => a.name),
    previous,
  );
}

function seatIndex(i: number, n: number, f: Field, lens: Lens) {
  const share = f.planes.length === 1 ? 0 : 0.4;
  const totalInner = Math.round(n * share);
  const inner = lens === "orbit" ? i < totalInner : f.planes.length > 1 && (i % 5) % 2 === 1;
  const before = lens === "orbit" ? Math.min(i, totalInner) : Math.round(i * share);
  const index = inner ? before : i - before;
  const count = inner ? totalInner : n - totalInner;

  return { inner, index, count };
}
function seat(i: number, n: number, f: Field, lens: Lens, clock: number): Pose {
  const { inner, index, count } = seatIndex(i, n, f, lens);
  const phase = inner ? 0.53 : -0.41;
  const position = project(
    f,
    f.planes[inner ? 1 : 0]!,
    phase + (index * turn) / count + clock * (inner && lens === "orbit" ? -0.086 : 0.064),
  );
  const z = position.z;
  const r = f.gem * (inner ? 0.94 : 1) * (1 + z * 0.19);
  return { ...position, radius: r, alpha: 0.86 + 0.14 * z };
}

function glide(a: Pose, b: Pose, t: number, bend: number): Pose {
  const arc = bend * t * (1 - t);
  return {
    x: mix(a.x, b.x, t) + (a.y - b.y) * arc,
    y: mix(a.y, b.y, t) + (b.x - a.x) * arc,
    z: mix(a.z, b.z, t),
    alpha: mix(a.alpha, b.alpha, t),
    radius: mix(a.radius, b.radius, t),
  };
}

function coldness(scene: Scene, agent: Agent) {
  const tie = scene.ties?.get(agent.id);
  if (tie?.rank === 0) return 0;
  return tie?.fade ?? agent.recession ?? 0;
}

type Travel = { start: Pose; born: boolean; delay: number };

// Replan only when membership, relationships, lens or focus change. Snapshot the
// current moving positions so a second transition can interrupt the first.
export class Formation {
  camera = new Camera();
  groups = new Map<string, Cluster>();
  private previousGroups = new Map<string, Cluster>();
  private clusters: AgentGroup[] = [];
  poses = new Map<string, Body>();
  private lens: Lens | null = null;
  private names: string[] = [];
  private focus = "";
  private from = new Map<string, Travel>();
  private leaving: Body[] = [];
  tracks: Track[] = [];
  private systems: NonNullable<Scene["systems"]> = [];
  private elapsed = 0;
  private source: Scene | null = null;
  private sameGroups(groups: AgentGroup[]) {
    return groups.length === this.clusters.length && groups.every((g, i) => this.clusters[i]!.id === g.id);
  }
  private matches(names: string[]) {
    return names.length === this.names.length && names.every((n, i) => n === this.names[i]);
  }
  private reset(scene: Scene, lens: Lens, f: Field) {
    const previous = this.source;
    this.source = scene;
    this.systems = arrange(scene.systems ?? [], this.lens === lens ? this.systems : []);
    const sameFocus = this.focus === scene.focus.name && this.lens === lens;
    const names = ordered(scene, lens, sameFocus ? this.names : []);
    const groups = (scene.groups ?? []).filter((g) => g.id !== scene.expanded);
    const stable = this.sameGroups(groups);
    this.clusters = groups;
    if (sameFocus && stable && this.matches(names)) return;
    this.previousGroups = this.groups;
    this.camera.cut(previous, scene, this.poses, f);
    this.leaving = [...this.poses.values()].filter(
      (b) => !names.includes(b.agent.name) && b.agent.name !== scene.focus.name,
    );
    this.plan(scene, f, names, sameFocus ? previous : null);
    this.names = names;
    this.focus = scene.focus.name;
    this.lens = lens;
    this.elapsed = 0;
  }
  private unfold(scene: Scene, n: string) {
    const cluster = this.previousGroups.get(scene.expanded ?? "");
    if (cluster?.group.members.some((a) => a.name === n))
      this.from.set(n, { start: { ...cluster, alpha: 0 }, born: false, delay: 0 });
  }
  private plan(scene: Scene, f: Field, names: string[], previous: Scene | null) {
    this.from.clear();
    let delay = 0;
    const agents = new Map(scene.agents.map((a) => [a.name, a]));
    for (const n of [scene.focus.name, ...names]) {
      const prev = this.poses.get(n);
      if (prev) {
        this.from.set(n, { start: prev, born: false, delay: 0 });
        continue;
      }
      // Re-entering the visible cap is not a birth. Fade into the seat.
      if (!previous) continue;
      if (previous.all.some((a) => a.name === n)) {
        this.unfold(scene, n);
        continue;
      }
      const agent = agents.get(n)!;
      const origin = this.poses.get(agent.parent ?? "");
      const born = Boolean(origin);
      const parent = origin ?? f;
      const start = { x: parent.x, y: parent.y, radius: agent.fork ? f.gem : 1, z: 0.2, alpha: 0 };
      this.from.set(n, { start, born, delay: delay + (born ? releaseDelay : 0) });
      delay = Math.min(0.35, delay + 0.09);
    }
  }
  private move(agent: Agent, target: Pose): Body {
    const travel = this.from.get(agent.name);
    const projected = this.camera.track(travel?.start, target, agent.name === this.focus);
    if (projected) return { ...projected, agent };
    if (this.elapsed >= 1.9) return { ...target, agent };
    if (!travel) return { ...target, agent, alpha: target.alpha * ease(unit(this.elapsed * 2.8)) };
    return this.travel(agent, target, travel);
  }
  private travel(agent: Agent, target: Pose, travel: Travel) {
    const t = ease(unit((this.elapsed - travel.delay) / (travel.born ? 1.15 : 0.75)));
    const bend = travel.born ? (agent.fork ? -0.63 : 1.1) : 0.17;
    const body: Body = { ...glide(travel.start, target, t, bend), agent };
    const age = this.elapsed - travel.delay;
    if (travel.born && agent.fork) {
      body.alpha = target.alpha * ease(unit(age / 0.45));
      if (age >= 0 && age < 0.8) body.division = age / 0.8;
    }
    return body;
  }
  private cluster(group: AgentGroup, target: Pose): Cluster {
    const start = this.previousGroups.get(group.id) ?? { ...target, alpha: 0, radius: target.radius * 0.3 };
    const projected = this.camera.track(start, target, false);
    return { ...(projected ?? glide(start, target, ease(unit(this.elapsed / 0.75)), 0.17)), group };
  }
  frame(scene: Scene, lens: Lens, f: Field, clock: number, dt: number, still: boolean) {
    if (scene !== this.source || lens !== this.lens) this.reset(scene, lens, f);
    this.elapsed = still ? 2 : this.elapsed + dt;
    this.camera.advance(this.elapsed);
    const roster = new Map(scene.agents.map((a) => [a.name, a]));
    const map = scene.systems && atlas(this.systems, f, clock, scene.focus.name, lens === "constellation");
    this.tracks = map ? map.tracks : [];
    const focus = this.move(
      scene.focus,
      map?.poses.get(scene.focus.name) ?? { x: f.x, y: f.y, radius: f.radius, z: 0, alpha: 1 },
    );
    const place = (i: number) => seat(i, this.names.length + this.clusters.length, f, lens, clock);
    const crew = this.names.map((n, i) => {
      const agent = roster.get(n)!;
      const target = map?.poses.get(n) ?? place(i);
      const cold = coldness(scene, agent);
      target.alpha *= 1 - cold * 0.56;
      target.radius *= 1 - cold * 0.29;
      return this.move(agent, target);
    });
    this.groups = new Map(
      this.clusters.map((g, i) => [g.id, this.cluster(g, map?.groups.get(g.id) ?? place(this.names.length + i))]),
    );
    this.poses = new Map([focus, ...crew].map((b) => [b.agent.name, b]));
    if (this.elapsed < 0.8)
      for (const b of this.leaving) {
        const t = ease(this.elapsed / 0.8);
        crew.push({
          ...b,
          x: b.x + (b.x - f.x) * 0.12 * t,
          y: b.y + (b.y - f.y) * 0.12 * t,
          alpha: b.alpha * (1 - t),
          radius: b.radius * (1 - 0.55 * t),
        });
      }
    return { focus, crew: crew.sort((a, b) => a.z - b.z), fade: ease(unit(this.elapsed * 1.6)) };
  }
}
