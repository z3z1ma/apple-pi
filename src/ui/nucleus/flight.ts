import type { Agent, Scene } from "./model.ts";
import type { Body, Field, Point } from "./orbital.ts";

type Seat = Omit<Body, "agent" | "division">;

function direction(scene: Scene, previous: Agent) {
  const parents = new Map(scene.all.map((a) => [a.name, a.parent]));
  let next = previous.parent;
  for (let i = 0; next && i < parents.size; i++) {
    if (next === scene.focus.name) return -1;
    next = parents.get(next) ?? null;
  }
  return 1;
}

// Keep the destination on a smooth tracking shot. Everything around it
// expands on descent, contracts on ascent, then resolves into its new seat.
export class Camera {
  private sign = 0;
  private aim: Point = { x: 0, y: 0 };
  private depth = 0;
  private start = 0;
  private end = 0;
  private t = 1;
  private wave = 0;
  get sky() {
    return this.depth;
  }
  cut(previous: Scene | null, scene: Scene, poses: Map<string, Body>, f: Field) {
    this.end = Math.tanh((scene.focus.depth || 0) * 0.42);
    this.start = previous ? this.depth : this.end;
    if (!previous || previous.focus.name === scene.focus.name) {
      this.sign = 0;
      return;
    }
    this.sign = direction(scene, previous.focus);
    this.aim = poses.get(scene.focus.name) ?? f;
  }
  advance(elapsed: number) {
    const u = Math.min(1, elapsed / 0.96);
    this.t = u * u * (3 - 2 * u);
    this.wave = this.sign * 4 * this.t * (1 - this.t);
    this.depth = this.start + (this.end - this.start) * this.t + this.wave * 0.42;
  }
  track(start: Seat | undefined, target: Seat, focal: boolean): Seat | null {
    if (!this.sign || this.t >= 1) return null;
    const origin = start ?? { ...this.aim, radius: target.radius * 0.3, alpha: 0, z: 0 };
    const t = this.t,
      parallax = focal ? 0 : this.wave * (0.32 + 0.12 * origin.z);
    const mix = (a: number, b: number) => a + (b - a) * t;
    return {
      x: mix(origin.x, target.x) + (origin.x - this.aim.x) * parallax,
      y: mix(origin.y, target.y) + (origin.y - this.aim.y) * parallax,
      z: mix(origin.z, target.z),
      radius: mix(origin.radius, target.radius) * (1 + this.wave * (focal ? 0.17 : 0.32)),
      alpha: mix(origin.alpha, target.alpha) * (focal ? 1 : 1 - Math.abs(this.wave) * 0.45),
    };
  }
}
