import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { lathe, sides } from "./voyage-port-kit.js";
import { pitches } from "./bell-score.js";
import { nocturne } from "./bell-carillon-sky.js";
import { instrument } from "./bell-plan.js";

const ink = 0x182839,
  sea = 0x12565b,
  mint = 0x28998c,
  gilt = 0xffc56b,
  walnut = 0x96412c,
  cedar = 0xda7645;
export const keyX = (i) => (7 - i) * 0.2;

function casework(g) {
  const { z } = instrument;
  // Two trestles and their turned finials. Leave the footboard open through to the tower.
  for (const s of sides) {
    const x = s * 1.61;
    g.box(x, 0.09, z, 0.34, 0.18, 0.87, ink);
    g.box(x, 0.198, z, 0.31, 0.045, 0.79, gilt);
    g.box(x, 1.12, z + 0.09, 0.184, 1.86, 0.265, sea);
    g.box(x, 1.14, z - 0.048, 0.087, 1.85, 0.018, mint);
    for (const y of [0.29, 0.81, 1.055, 1.93, 2.08]) {
      g.box(x, y, z + 0.09, 0.24, 0.104, 0.324, ink);
      g.box(x, y + 0.043, z + 0.09, 0.25, 0.024, 0.332, gilt);
    }
    for (const a of sides) g.beam([x, 0.21, z + a * 0.319], [x, 0.72, z + 0.08], 0.097, walnut);
    g.round(x, 2.16, z + 0.09, 0.226, 0.084, 0.226, cedar);
    g.facet(x, 2.29, z + 0.09, 0.26, 0.31, 0.26, gilt);
    g.facet(x, 2.425, z + 0.09, 0.085, 0.129, 0.085, mint);
  }
  g.box(0, 0.56, z + 0.09, 3.16, 0.39, 0.105, sea);
  for (const y of [0.36, 0.76]) g.box(0, y, z + 0.09, 3.14, 0.056, 0.15, gilt);
  for (const y of [0.84, 1.93]) g.box(0, y, z + 0.18, 3.21, 0.12, 0.396, ink);
  g.box(0, 0.896, z - 0.023, 3.46, 0.139, 0.82, walnut);
  g.box(0, 0.936, z - 0.027, 3.5, 0.023, 0.839, gilt);
  g.box(0, 1.44, z + 0.33, 3.12, 0.932, 0.146, ink);
  g.box(0, 1.046, z + 0.134, 3.06, 0.096, 0.3, sea);
  g.box(0, 1.994, z + 0.103, 3.22, 0.128, 0.313, sea);
  g.box(0, 1.937, z + 0.103, 3.21, 0.036, 0.332, gilt);
  // Arched crest, with a golden sun turning into a lyre.
  for (const s of sides) {
    g.beam([s * 1.51, 2.018, z + 0.11], [0, 2.243, z + 0.11], 0.086, mint);
    g.beam([s * 1.51, 2.066, z + 0.11], [0, 2.291, z + 0.11], 0.026, gilt);
  }
  for (let k = -4; k <= 4; k++) g.box(k * 0.225, 2.085, z + 0.116, 0.024, 0.33 - Math.abs(k) * 0.069, 0.046, gilt);
  for (const [w, c, d] of [
    [0.41, gilt, 0.048],
    [0.35, ink, 0.013],
    [0.197, cedar, -0.018],
  ])
    g.round(0, 2.2, z + d, w, 0.077, w, c, 0, Math.PI / 2);
  for (let i = 0; i < 12; i++)
    g.facet(
      Math.sin((i * Math.PI) / 6) * 0.126,
      2.2 + Math.cos((i * Math.PI) / 6) * 0.126,
      z - 0.037,
      0.04,
      0.065,
      0.033,
      gilt,
      0,
      0,
      (-i * Math.PI) / 6,
    );
}

// An enamel dial behind each clapper. Draw in reading order as seen from the quay (-Z).
function register(c) {
  c.scale(2, 2);
  const fade = c.createLinearGradient(0, 0, 0, 288);
  fade.addColorStop(0, "#09152d");
  fade.addColorStop(0.54, "#204657");
  fade.addColorStop(1, "#0c1e34");
  c.fillStyle = fade;
  c.fillRect(0, 0, 960, 288);
  for (const [i, p] of pitches.entries()) {
    c.save();
    c.translate(32 + i * 64, 0);
    c.strokeStyle = "#ce9456";
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(-30, 283);
    c.lineTo(-30, 52);
    c.quadraticCurveTo(-30, 19, 0, 9);
    c.quadraticCurveTo(30, 19, 30, 52);
    c.lineTo(30, 283);
    c.stroke();
    c.fillStyle = "#ffdfa0";
    c.textAlign = "center";
    c.font = "bold 26px Georgia";
    c.fillText("CDEFGAB"[i % 7] + (p % 12 ? "" : p / 12 - 1), 0, 226);
    for (const s of sides) {
      c.save();
      c.scale(s, 1);
      c.fillStyle = "#55aa9d";
      c.beginPath();
      c.ellipse(11, 246, 12, 4, -0.62, 0, 7);
      c.fill();
      c.restore();
    }
    c.restore();
  }
}
function filigree(c) {
  c.fillStyle = "#194455";
  c.fillRect(0, 0, 1536, 172);
  c.strokeStyle = "#d8ac57";
  c.lineWidth = 4;
  c.strokeRect(9, 9, 1518, 154);
  c.font = "bold 69px Georgia";
  c.textAlign = "center";
  c.fillStyle = "#ffdb83";
  c.fillText("B E L L F L O W E R", 768, 111);
  for (const side of sides) {
    c.save();
    c.translate(768, 86);
    c.scale(side, 1);
    c.stroke(new Path2D("M369 0 C450 -114 532 112 614 0 C653 -59 690 -34 728 0"));
    for (let i = 0; i < 11; i++) {
      c.fillStyle = i % 2 ? "#e2744d" : "#6ebfaf";
      c.beginPath();
      c.ellipse(389 + i * 30, Math.sin(i * 0.73 - 2.3) * 36, 23, 11, Math.cos(i * 0.73 - 2.3), 0, 7);
      c.fill();
    }
    c.restore();
  }
}
function inlay(group, w, h, y, z, texture, turn = Math.PI) {
  const mesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshLambertMaterial({ map: texture, emissiveMap: texture, emissive: 0x616170 }),
  );
  mesh.position.set(0, y, z);
  mesh.rotation.y = turn;
  group.add(mesh);
  return mesh;
}

// Simulated horizon and glints stay on the bronze as the visitor moves past it.
// instanceColor carries the light from the actual sounding note, in linear RGB.
function foundry() {
  const profile = [
    [0.031, -0.064],
    [0.051, -0.171],
    [0.086, -0.238],
    [0.096, -0.238],
    [0.096, -0.227],
    [0.084, -0.221],
    [0.081, -0.215],
    [0.084, -0.211],
    [0.074, -0.201],
    [0.048, -0.132],
    [0.044, -0.082],
    [0.048, -0.078],
    [0.048, -0.068],
    [0.039, -0.057],
    [0.018, -0.053],
    [0.017, -0.025],
    [0, -0.022],
  ];
  const geometry = lathe(profile, 24);
  const material = new T.ShaderMaterial({
    uniforms: { night: { value: 0 } },
    vertexShader: `varying vec3 n,v,flash;varying vec2 local;
 void main(){mat4 m=modelMatrix*instanceMatrix;vec4 p=m*vec4(position,1.);
 n=mat3(m)*normal;v=cameraPosition-p.xyz; local=vec2(position.y,uv.x);flash=instanceColor;
 gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader: `varying vec3 n,v,flash; varying vec2 local; uniform float night;
 void main(){vec3 r=reflect(-normalize(v),normalize(n));
 float y=local.x;
 float sky=smoothstep(.07,.97,r.y);
 float sun=smoothstep(.68,1.,cos(r.x*4.9+r.z*2.8));
 float glint=smoothstep(.963,1.,cos(r.x*8.-r.z*5.));
 float band=smoothstep(.002,.003,abs(y+.192))*smoothstep(.001,.002,abs(y+.102));
 vec3 warm=mix(vec3(.29,.079,.019),vec3(1.06,.49,.084),sky);
 warm+=vec3(1.,.67,.27)*(sun*.74+glint*.56+smoothstep(.91,1.,r.y));
 float damask=abs(fract(local.y*18.)-.5)+abs(y+.155)*28.;
 warm+=vec3(.51,.34,.138)*(1.-smoothstep(.29,.36,damask));
 gl_FragColor=vec4((warm*(1.-.53*night)+flash*(.61+sky))*mix(.29,1.,band),1.);
 #include <colorspace_fragment>
 }`,
  });
  return new T.InstancedMesh(geometry, material, pitches.length);
}

function levers(g, group) {
  const { z } = instrument;
  for (const i of pitches.keys()) {
    const x = keyX(i);
    g.round(x, 1.883, z + 0.02, 0.026, 0.146, 0.026, gilt);
    g.box(x, 1.076, z + 0.034, 0.167, 0.058, 0.062, i % 7 ? cedar : gilt);
    g.box(x + 0.099, 1.214, z + 0.23, 0.009, 0.307, 0.015, gilt);
    g.facet(x + 0.099, 1.358, z + 0.23, 0.047, 0.073, 0.047, cedar);
  }
  const bars = new T.InstancedMesh(
    new T.RoundedBoxGeometry(0.186, 0.059, 0.436, 1, 0.013),
    new T.MeshLambertMaterial(),
    pitches.length,
  );
  const strikers = new T.InstancedMesh(
    lathe(
      [
        [0, -0.314],
        [0.023, -0.305],
        [0.03, -0.28],
        [0.009, -0.252],
        [0.009, -0.061],
        [0, -0.061],
      ],
      10,
    ),
    new T.MeshLambertMaterial({ color: 0xffaa4e }),
    pitches.length,
  );
  const shells = foundry();
  group.add(bars, shells, strikers);
  return { shells, bars, strikers };
}
export const tones = { bell: new T.Color(0xffb642), strings: new T.Color(0x4ef5b5), flute: new T.Color(0xff736e) };
function voices() {
  const keys = pitches.map((p, i) => ({
    base: new T.Color(i % 7 ? 0xffedc4 : 0x67c7bf),
    pulse: new T.Color(),
    level: 0,
    swing: 0,
  }));
  return (music, reduced) => {
    for (const key of keys) {
      key.pulse.setRGB(0, 0, 0);
      key.level = 0;
      key.swing = 0;
    }
    if (music)
      for (const { id, pitch, age, level } of music.notes) {
        const key = keys[pitches.indexOf(pitch)];
        if (level < key.level) continue;
        key.level = level;
        key.pulse.copy(tones[id]).multiplyScalar(Math.sqrt(level));
        key.swing = reduced ? 0 : Math.sin(17 * age + 0.44) * Math.exp(-age * 2.2) * 0.61 * level;
      }
    return keys;
  };
}
function pivots({ shells, bars, strikers }) {
  const pivot = new T.Object3D(),
    tint = new T.Color();
  const update = (mesh, i) => {
    pivot.updateMatrix();
    mesh.setMatrixAt(i, pivot.matrix);
  };
  return (keys, night) => {
    shells.material.uniforms.night.value = night;
    for (const [i, { base, pulse, swing, level }] of keys.entries()) {
      const x = keyX(i),
        size = 1 - i * 0.019;
      pivot.position.set(x, 1.84, instrument.z + 0.02);
      pivot.scale.set(size, size * 1.1, size);
      pivot.rotation.set(swing, 0, 0.04 * swing);
      update(shells, i);
      shells.setColorAt(i, pulse);
      // Keep the striker inside the lip even at the hardest strike.
      pivot.rotation.x = swing * 0.52;
      update(strikers, i);
      pivot.position.set(x, 1.017 - level * 0.025, instrument.z - 0.18);
      pivot.scale.setScalar(1);
      pivot.rotation.set(-0.089 - level * 0.096, 0, 0);
      update(bars, i);
      bars.setColorAt(
        i,
        tint
          .copy(pulse)
          .multiplyScalar(2.14 + night * 4)
          .lerp(base, 1 - Math.min(1, level * 2.4)),
      );
    }
    shells.instanceMatrix.needsUpdate = bars.instanceMatrix.needsUpdate = strikers.instanceMatrix.needsUpdate = true;
    shells.instanceColor.needsUpdate = bars.instanceColor.needsUpdate = true;
  };
}
// Live surfaces for picking; names and indices correspond to sounding notes.
export let movingKeys;
export function carillon(g, { group, block }) {
  const { x, z } = instrument;
  block(x, z, 3.6, 0.88);
  casework(g);
  const dial = inlay(group, 3, 0.9, 1.45, z + 0.254, paint(1920, 576, register));
  inlay(group, 3.06, 0.338, 0.556, z + 0.034, paint(1536, 172, filigree));
  inlay(group, 3, 0.9, 1.44, z + 0.407, paint(1920, 576, nocturne), 0);
  for (const y of [0.979, 1.901]) g.box(0, y, z + 0.407, 3.054, 0.026, 0.033, gilt);
  movingKeys = { ...levers(g, group), register: dial };
  const sound = voices(),
    strike = pivots(movingKeys);
  return ({ music, night, reduced }) => {
    const keys = sound(music, reduced);
    strike(keys, night);
    return keys;
  };
}
