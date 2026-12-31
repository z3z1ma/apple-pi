export const grounds = [
  { name: "Weed beds", ids: ["wrasse", "mullet", "eel"] },
  { name: "Sandbar", ids: ["plaice", "gurnard", "bass"] },
  { name: "Channel", ids: ["mackerel", "garfish", "bass"] },
];

// Surge strength, length of run, time between runs. A plaice holds the bottom;
// an eel gives quick alternating tugs. A larger specimen takes more line.
const pull = {
  wrasse: [0.38, 1.25, 2.6],
  mullet: [0.45, 1.6, 3.2],
  eel: [0.54, 0.62, 1.6],
  plaice: [0.28, 2.25, 2.8],
  gurnard: [0.35, 1.1, 2.5],
  bass: [0.52, 1.45, 3.2],
  mackerel: [0.39, 0.8, 2],
  garfish: [0.47, 1, 2.1],
};
const clamp = (n, low = 0, high = 1) => Math.max(low, Math.min(high, n));
const vary = () => 0.8 + Math.random() * 0.4;
export function tackle(species, sound, record) {
  const line = {
    phase: "idle",
    cast: 0.5,
    time: 0,
    age: 0,
    assist: false,
    x: 0.48,
    y: 0.565,
    rod: 0,
    fish: null,
    tension: 0,
    progress: 0,
  };
  let last, size, wait, slack, strain, ratchet, next, side, run, drift;
  function phase(name, cue) {
    line.phase = name;
    line.age = 0;
    if (cue) sound(cue);
  }
  function aim(index) {
    if (line.phase !== "idle") return;
    line.cast = clamp(index / 2);
    line.x = 0.43 + 0.085 * line.cast;
    line.y = 0.7 - 0.27 * line.cast;
  }
  function reset() {
    Object.assign(line, { fish: null, tension: 0, progress: 0, rod: 0, reeling: false, running: false, nibble: false });
    phase("idle");
    aim(line.cast * 2);
  }
  function cast() {
    const { ids } = grounds[line.cast * 2];
    const choices = ids.filter((id) => id !== last || Math.random() < 0.3);
    const id = choices[Math.floor(Math.random() * choices.length)];
    const { min, max } = species.find((s) => s.id === id);
    size = (Math.random() + Math.random()) / 2;
    wait = 2.4 + Math.random() * 3.6;
    line.cm = Math.round(min + size * (max - min));
    line.fish = id;
    phase("casting", "cast");
  }
  function lose(reason, cue) {
    line.reason = reason;
    line.reeling = false;
    phase("lost", cue);
  }
  function hook() {
    last = line.fish;
    slack = strain = ratchet = run = 0;
    next = 1.75;
    side = Math.random() < 0.5 ? 1 : -1;
    drift = line.x;
    line.tension = 0.36;
    phase("playing", "hook");
  }
  function act() {
    switch (line.phase) {
      case "idle":
        cast();
        break;
      case "waiting":
        reset();
        sound("reel");
        break;
      case "bite":
        hook();
        break;
      case "lost":
        reset();
        break;
      case "landed":
        line.tension = line.rod = 0;
        phase("releasing", "release");
        break;
    }
  }
  function fly(reduced) {
    const t = reduced ? 1 : clamp(line.age / (0.65 + line.cast * 0.36));
    line.rod = -Math.sin(Math.PI * t) * 0.66;
    line.x = 0.57 + t * (0.43 + 0.085 * line.cast - 0.57);
    line.y = 0.59 + (0.11 - 0.27 * line.cast) * t - Math.sin(t * Math.PI) * 0.31;
    if (t === 1) phase("waiting", "plop");
  }
  function bob() {
    line.x = 0.43 + 0.085 * line.cast + 0.034 * Math.sin(line.age * 0.91);
    const nibble = line.age > wait - 0.94 && line.age < wait - 0.52;
    line.y = 0.7 - 0.27 * line.cast + (nibble ? 0.014 : 0);
    line.nibble = nibble;
    if (line.age >= wait) {
      line.biteLeft = 1;
      phase("bite", "bite");
    }
  }
  function surge(dt) {
    const [power, duration, rest] = pull[line.fish];
    next -= dt;
    if (next <= 0) {
      run = duration * vary();
      next = run + rest * vary();
      side = -side;
    }
    run -= dt;
    line.running = run > 0;
    return line.running ? power : 0;
  }
  function retrieve(dt, held) {
    const force = surge(dt);
    const reeling = held && !(line.assist && line.running);
    const rate = (reeling ? 0.27 + size * 0.12 : -0.44) + force;
    line.tension = line.assist ? clamp(line.tension + dt * rate, 0.28, 0.71) : clamp(line.tension + dt * rate);
    const gain = (0.25 - 0.06 * size - 0.035 * line.cast) * (1 - 0.95 * force);
    const lost = line.running ? 0.045 : 0.009;
    line.progress = clamp(line.progress + dt * (reeling ? gain : -lost));
    line.reeling = reeling;
    ratchet -= dt;
    if (reeling && ratchet <= 0) {
      sound(line.tension > 0.8 ? "strain" : "reel");
      ratchet = 0.17;
    }
  }
  function fight(dt, held) {
    retrieve(dt, held);
    const close = line.progress;
    const edge = line.running ? 0.165 : 0.08;
    const target = 0.46 + side * edge * (1 - close * 0.65);
    drift += (target - drift) * dt * (line.running ? 2.5 : 1.05);
    line.rod = (drift - 0.48) * 4;
    line.x = drift;
    line.y = 0.7 - 0.27 * line.cast + (0.06 + 0.27 * line.cast) * close;
    slack = line.tension < 0.08 ? slack + dt : 0;
    strain = line.tension > 0.99 ? strain + dt : 0;
    if (strain > 0.35) return lose("The line snapped", "snap");
    if (slack > 1.9) return lose("The hook slipped", "plop");
    if (close === 1) {
      const { fish: id, cm, cast: distance } = line;
      line.best = record({ id, cm, cast: distance, at: new Date().toISOString() });
      phase("landed", "catch");
    }
  }
  function bite(dt) {
    line.biteLeft = line.assist ? 1 : line.biteLeft - dt / 3.1;
    if (line.biteLeft <= 0) lose("The fish swam on", "plop");
  }
  function tick(dt, held, reduced) {
    line.time += dt;
    line.age += dt;
    switch (line.phase) {
      case "casting":
        fly(reduced);
        break;
      case "waiting":
        bob();
        break;
      case "bite":
        bite(dt);
        break;
      case "playing":
        fight(dt, held);
        break;
      case "releasing":
        if (line.age >= 0.75) reset();
        break;
      case "lost":
        if (line.age > 4) reset();
        break;
    }
  }
  return { line, tick, aim, act, reset };
}
