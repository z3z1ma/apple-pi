import { MathUtils } from "./graphics.js";

const { sin, cos } = Math;
const ink = 0x172448,
  ivory = 0xfff4c7,
  sun = 0xffbb27;
const lagoon = { body: 0x088999, wing: 0x165390, flash: 0x4be0bb, apple: 0xf94942 };
const sunset = { body: 0xe63d54, wing: 0x793880, flash: 0xff9950, apple: 0x12bbbb };

function plume({ joint, oval, dot }, tail, n, { body, wing, flash, apple }) {
  const quill = joint(tail, 0, 0, -0.48 * Math.abs(n));
  quill.scale.y = 1 - 0.009 * n * n;
  oval(quill, n % 2 ? body : wing, 0, 15, 0, 4.8, 17, 0.82);
  dot(quill, flash, 0, 16, 0.31, 0.62, 14, 0.87);
  oval(quill, sun, 0, 24, 0, 3.7, 5.4, 0.97);
  oval(quill, ink, 0, 23.63, 0, 3, 4.16, 1.13);
  dot(quill, apple, 0, 24, 0, 1.92, 2.62, 1.83).voice = "flute";
  dot(quill, ivory, -0.45, 25.1, 0, 0.73, 0.79, 2.1);
  return (t, spread) => {
    quill.rotation.z = n * (0.178 + spread * 0.136) + 0.042 * sin(t * 1.44 + n * 0.27);
  };
}
function train(art, torso, coat) {
  const tail = art.joint(torso, 0, 12, -13);
  const feathers = Array.from({ length: 9 }, (_, i) => plume(art, tail, i - 4, coat));
  let spread = 0;
  return (t, { dt, reduced }, volume) => {
    spread = reduced ? 0 : MathUtils.damp(spread, volume, volume > spread ? 9 : 2, dt);
    tail.rotation.x = -0.65 + spread * 0.67 + 0.032 * cos(2 * t);
    tail.scale.setScalar(0.93 + 0.19 * spread);
    for (const preen of feathers) preen(t, spread);
  };
}
function crest({ joint, round, oval, dot, point }, torso, coat) {
  const head = joint(torso, 0, 25, 5);
  round(head, coat.body, 0, 2, 0, 9.26, 9.35, 9.17);
  oval(head, coat.flash, 0, 7.38, 3.88, 5, 3.34, 4.33);
  for (const s of [-1, 1]) {
    const eye = joint(head, 4.98 * s, 2.35, 7.14);
    eye.rotation.y = 0.59 * s;
    oval(eye, ivory, 0, -0.43, 0, 3.02, 2.97, 1.04);
    oval(eye, ink, 0, 0, 0.57, 1.99, 2.48, 1.08);
    dot(eye, 0xffffff, -0.51, 0.64, 1.56, 0.62).voice = "flute";
  }
  for (let i = -1; i <= 1; i++) {
    const stem = joint(head, 0, 9, -2);
    stem.rotation.set(-0.63 + i * i * 0.38, 0, i * 0.44);
    dot(stem, ink, 0, 3.43, 0, 0.44, 3.98, 0.44);
    oval(stem, coat.apple, 0, 7.2, 0, 1.31, 2, 1.38).voice = "flute";
  }
  const lower = joint(head, 0, -0.38, 7.74);
  point(head, sun, 0, 0.12, 10.93, 3.75, 4.32, 2).rotation.x = 1.54;
  point(lower, 0xf37324, 0, -0.47, 3.12, 3.16, 3.74, 1.65).rotation.x = 1.53;
  return (t, gaze, sing) => {
    const dart = 0.42 * Math.tanh(sin(t * 2.53) * 4);
    head.rotation.set(
      -0.1 - 0.44 * sing + 0.11 * cos(t * 2),
      gaze.turn + (1 - gaze.lift) * dart,
      0.27 * sin(1.95 * t),
      "YXZ",
    );
    lower.rotation.x = 0.96 * sing;
  };
}
function foldedWing({ joint, oval, dot }, torso, s, coat) {
  const wing = joint(torso, s * 8.3, 20, 2);
  oval(wing, coat.wing, 0, -4.4, -7.57, 3.48, 6.6, 12.35).rotation.x = -0.43;
  for (let i = 0; i < 3; i++) {
    dot(wing, i === 1 ? ivory : coat.flash, s * 2.73, -2.12 - i * 2.5, -8.4 + i * 1.6, 1, 1.15, 6.24).rotation.x =
      -0.38;
  }
  return (t, level) => (wing.rotation.z = s * (0.046 + 0.36 * level * (0.62 + 0.38 * cos(t * 18))));
}
export function songbird(art, animal, look, blue) {
  const { joint, round, oval, dot } = art,
    coat = blue ? lagoon : sunset;
  for (const s of [-1, 1]) {
    oval(animal, 0xb56332, s * 4, 4.55, 0, 0.95, 5, 0.95);
    for (const i of [-1, 0, 1]) dot(animal, sun, s * 4 + i, 1, 2.02, 0.88, 0.99, 4.19).rotation.y = i * 0.35;
  }
  const torso = joint(animal);
  round(torso, coat.body, 0, 16, 0, 10.51, 11.76, 13.72).rotation.x = -0.47;
  round(torso, sun, 0, 15.61, 5.34, 8.59, 10.21, 9.68);
  oval(torso, ivory, 0, 21, 9, 6.32, 5.8, 5.33);
  const sing = crest(art, torso, coat),
    display = train(art, torso, coat);
  const left = foldedWing(art, torso, -1, coat),
    right = foldedWing(art, torso, 1, coat);
  return (frame, time) => {
    const t = time + (blue ? 0 : 3.35);
    const music = frame.reduced ? null : frame.music;
    const flute = music?.flute ?? 0;
    torso.position.y = 0.3 * sin(t * 2.91) + 1.56 * flute;
    display(t, frame, Math.min(1, flute * 1.5 + (music?.level ?? 0) * 0.49));
    sing(t, look(frame), flute);
    left(t, flute);
    right(t, flute);
  };
}
