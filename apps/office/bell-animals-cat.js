const { sin, cos } = Math;
const cream = 0xffedd2,
  ink = 0x23182b,
  gold = 0xffc340;
const marmalade = { fur: 0xe6812a, stripe: 0xa13a24, iris: 0x66d6ac, ribbon: 0x007a87 };
const midnight = { fur: 0x33304a, stripe: 0x181832, iris: 0xffbe38, ribbon: 0xe13c43 };

function face({ oval, dot, point, joint }, head, s, { fur, stripe, iris }) {
  const ear = joint(head, 10 * s, 10, 0);
  ear.rotation.y = 0.3 * s;
  point(ear, fur, 0, 4, 0, 7.2, 8.4, 5);
  point(ear, 0xf98282, 0, 4.7, 1.65, 5.15, 6, 3.5);
  dot(head, stripe, 4.1 * s, 12.65, 7, 1.35, 5.2, 1.6).rotation.x = -0.93;
  // Amber or sea-glass irises; one little window reflected in each eye.
  const eye = joint(head, s * 7.35, 1.85, 13.38);
  eye.rotation.y = 0.35 * s;
  oval(eye, ink, 0, 0, 0, 3.43, 4.25, 1.66);
  oval(eye, iris, 0, -0.24, 0.53, 3.05, 3.47, 1.62).voice = "strings";
  oval(eye, ink, -0.23 * s, 0.21, 1.2, 2.12, 3, 1.42);
  dot(eye, 0xfffef8, -1.17, 1.55, 2.34, 0.98).voice = "strings";
  dot(eye, cream, 0.58, -1.4, 2.5, 0.41);
  oval(head, cream, s * 3.24, -3.74, 14.34, 4.68, 3.95, 2.5);
  oval(head, 0xd77264, s * 11.66, -2.42, 11.46, 2.84, 0.97, 0.69).rotation.y = 0.53 * s;
  for (const n of [-1, 1]) {
    dot(head, stripe, s * 15.14, -2.9 + n * 1.85, 6.24, 1.28, 1.24, 3.86).rotation.y = -0.69 * s;
    dot(head, 0xfff5e3, s * 13.2, -4 + n * 1.83, 15.88, 0.16, 0.16, 9.3).rotation.set(0, 1.49, n * s * 0.135, "ZYX");
    dot(head, 0x814047, s * (4.5 + 0.53 * n), -4.05 + n * 0.75, 16.67, 0.29);
  }
  return (t, blink, listen) => {
    ear.rotation.z = -s * (0.23 + 0.07 * sin(t * 1.4 + s) - listen * 0.21 + 0.25 * Math.max(0, sin(t * 3 + s)) ** 24);
    eye.scale.y = blink;
  };
}
function kitten(art, animal, coat) {
  const { round, oval, dot, point, joint } = art;
  const neck = joint(animal, 0, 35, 3.4),
    head = joint(neck, 0, 8, 1);
  round(head, coat.fur, 0, 0, 0, 18.54, 15.2, 15.6);
  dot(head, coat.stripe, 0, 12.2, 8.9, 1.4, 5.7, 1.4).rotation.x = -0.94;
  oval(head, cream, 0, -6.2, 11.2, 8, 4.9, 4.72);
  point(head, 0xac4450, 0, -2.14, 16.9, 1.97, 1.38, 1.28).rotation.x = Math.PI;
  dot(head, ink, 0, -4.03, 16.46, 0.21, 1.21, 0.31);
  for (const s of [-1, 1]) {
    dot(head, ink, s * 1.09, -5.34, 16.43, 1.41, 0.25, 0.36).rotation.z = -s * 0.33;
    dot(head, ink, s * 2.95, -5.29, 16.55, 1.24, 0.25, 0.33).rotation.z = s * 0.47;
  }
  const left = face(art, head, -1, coat),
    right = face(art, head, 1, coat);
  return (t, gaze, listen, nod) => {
    neck.position.y = 35 + 0.39 * sin(t * 2.76) - 1.2 * nod;
    neck.rotation.set(
      -0.13 - (coat === marmalade ? 0.5 : 0.17) * gaze.lift + 0.24 * nod - 0.18 * listen,
      gaze.turn + 0.21 * sin(t * 1.53),
      0.08 * sin(t) + 0.35 * listen * cos(t * 1.9),
      "YXZ",
    );
    const blink = 1 - 0.94 * Math.max(0, cos(t * 1.28 - 3.49)) ** 160;
    left(t, blink, listen);
    right(t, blink, listen);
  };
}
function tail({ joint, oval }, animal, { fur, stripe }) {
  const curl = joint(animal, 8, 5, -11);
  const rings = [];
  for (let i = 0; i < 9; i++) {
    const parent = rings.at(-1) ?? curl;
    const pivot = joint(parent, i ? 4 : 0, 0, 0);
    const r = 4.2 - i * 0.13;
    oval(pivot, i === 8 ? cream : i % 2 ? stripe : fur, 2, 0, 0, 5.09, r, r);
    rings.push(pivot);
  }
  return (t, listen) => {
    for (const [i, ring] of rings.entries()) {
      ring.rotation.y = -0.19 + 0.072 * sin(t * 1.48 - i * 0.19);
      ring.rotation.z = 0.021 + (0.074 + 0.09 * listen) * Math.max(0, sin(t * 2.14 - i * 0.28));
    }
  };
}
export function cat(art, animal, look, ginger) {
  const { round, oval, dot } = art,
    coat = ginger ? marmalade : midnight;
  round(animal, coat.fur, 0, 18, -1.8, 16.3, 20.8, 16.7).rotation.x = 0.22;
  round(animal, cream, 0, 20, 6.9, 11.9, 15, 9.4).rotation.x = 0.26;
  for (const s of [-1, 1]) {
    round(animal, coat.fur, s * 11, 10, -4, 8.42, 10.56, 12.51);
    oval(animal, cream, s * 12, 3.15, 4, 5.4, 3.56, 7.24);
    oval(animal, coat.fur, s * 5.8, 13.9, 11, 4.53, 12.74, 5);
    oval(animal, cream, s * 5.8, 3.3, 13.48, 5.06, 3.7, 6.29);
  }
  round(animal, coat.ribbon, 0, 31, 2.37, 14.6, 4.9, 14.48);
  oval(animal, gold, 0, 28.84, 17.31, 3.57).voice = "bell";
  dot(animal, ink, 0, 27.79, 20.52, 0.72);
  dot(animal, ink, 0, 26.94, 20.18, 0.24, 1, 0.42);
  const move = kitten(art, animal, coat),
    swish = tail(art, animal, coat);
  return (frame, time) => {
    const t = time + (ginger ? 0 : 4.18);
    const music = frame.reduced ? null : frame.music;
    const listening = music?.strings ?? 0;
    move(t, look(frame), listening, music?.bell ?? 0);
    swish(t, listening);
  };
}
