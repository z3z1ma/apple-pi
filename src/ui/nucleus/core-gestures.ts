// The child leaves the parent on the upswing, not at the start of the wind-up.
export const releaseDelay = 0.32;

const duration = {
  success: 1.25,
  error: 1.55,
  checkpoint: 1.65,
  spawn: 0.85,
  message: 0.88,
  human: 1.18,
  focus: 0.85,
  tool: 0.54,
};
export type Cue = keyof typeof duration;

// Smooth attack and release with independently placed peaks. Times in seconds.
function beat(t: number, start: number, peak: number, end: number) {
  if (t <= start || t >= end) return 0;
  const phase = t < peak ? (t - start) / (peak - start) : (end - t) / (end - peak);
  return phase * phase * (3 - 2 * phase);
}

class Fidgets {
  private next = 6 + Math.random() * 7;
  private kind = Math.floor(Math.random() * 4);
  private weight = 0;

  reset() {
    this.weight = 0;
    this.next = Math.max(4, this.next);
  }

  step(dt: number, quiet: boolean) {
    // Give the stage back to live events immediately but ease out of the pose.
    this.weight += (Number(quiet) - this.weight) * (1 - Math.exp(-18 * dt));
    if (quiet) this.next -= dt;
    else if (this.weight < 0.01) this.next = Math.max(4, this.next);
    if (this.next < -3.3) {
      this.next = 9 + Math.random() * 14;
      this.kind = (this.kind + 1 + Math.floor(Math.random() * 3)) % 4;
    }
    if (this.next > 0) return { tumble: 0, stretch: 0, peek: 0, doze: 0 };
    const t = -this.next;
    const amount = this.weight;
    return {
      tumble: this.kind === 0 ? amount * beat(t, 0, 1.8, 3.3) : 0,
      stretch: this.kind === 1 ? amount * (beat(t, 0.46, 1.32, 2.86) - 0.55 * beat(t, 0, 0.28, 0.46)) : 0,
      peek: this.kind === 2 ? amount * (beat(t, 0, 0.56, 1.45) - beat(t, 1.45, 1.94, 3.18)) : 0,
      doze: this.kind === 3 ? amount * beat(t, 0, 2.1, 2.84) : 0,
    };
  }
}

export class Gestures {
  private now = 0;
  private starts = new Map<Cue, number>();
  private fidgets = new Fidgets();

  react(cue: Cue) {
    // Coalesce streams: don't keep restarting a fold or an acknowledgement.
    if (this.age(cue) < duration[cue]) return false;
    this.starts.set(cue, this.now);
    return true;
  }
  private age(cue: Cue) {
    return this.now - (this.starts.get(cue) ?? -Infinity);
  }
  private pulse(cue: Cue) {
    return beat(this.age(cue), 0, duration[cue] / 2, duration[cue]);
  }
  step(dt: number, idle: boolean, still: boolean) {
    if (still) {
      this.starts.clear();
      this.fidgets.reset();
    }
    this.now += dt;
    const human = this.age("human"),
      peer = this.age("message"),
      birth = this.age("spawn");
    const welcome = beat(human, 0, 0.35, duration.human);
    const curious = beat(peer, 0, 0.2, duration.message) * (1 - welcome);
    const tuck = beat(birth, 0, 0.21, releaseDelay);
    const pop = beat(birth, releaseDelay - 0.06, releaseDelay + 0.09, duration.spawn);
    const quiet = idle && this.now - Math.max(...this.starts.values()) > 2;
    const { tumble, stretch, peek, doze } = this.fidgets.step(dt, quiet);
    const success = this.pulse("success");
    return {
      t: this.now,
      tumble,
      welcome,
      fold: this.pulse("checkpoint"),
      error: this.pulse("error"),
      focus: this.pulse("focus"),
      spark: Math.max(this.pulse("tool"), pop, welcome, curious, success),
      smile: Math.max(success, beat(human, 0.15, 0.44, 0.96)),
      // A friendly hop for the composer; a cocked head and nod for a peer.
      lift: 10 * welcome + 7 * stretch - 5 * doze + 4 * pop - 3 * tuck,
      nod: 8 * beat(peer, 0.21, 0.38, 0.7) - 4 * curious + 5 * doze - 4 * success,
      tilt: 0.11 * tumble + 0.27 * peek - 0.13 * doze + 0.24 * curious,
      sideways: 15 * peek,
      stretch: 0.1 * stretch - 0.16 * tuck + 0.1 * pop - 0.04 * doze,
      squint: 0.96 * doze + 0.43 * stretch + 0.65 * tuck - 0.22 * curious - 0.18 * pop,
    };
  }
}
