import * as T from "./graphics.js";
import { tones as timbre } from "./bell-carillon.js";
import { pitches } from "./bell-score.js";
import { cottages } from "./bell-houses.js";
import { pi, tau } from "./voyage-port-kit.js";

// The frieze is playable stained glass. Read a chord left-to-right from
// any balcony: one lozenge per key. The four dials tell time in eighths.
const steps = 32;
function stones() {
  const poses = [],
    pose = new T.Object3D();
  function set(x, y, z, yaw, roll, w, h) {
    pose.position.set(x, y, z);
    pose.rotation.set(0, yaw, roll, "YXZ");
    pose.scale.set(w, h, 0.039);
    pose.updateMatrix();
    poses.push(pose.matrix.clone());
  }
  function around(place) {
    for (let i = 0; i < 4; i++) {
      const yaw = (i * pi) / 2;
      place(yaw, Math.sin(yaw), Math.cos(yaw));
    }
  }
  for (const [x, z, r, h] of [...cottages, [0, 4, 2.185, 6.476]]) {
    around((yaw, s, c) => {
      for (const j of pitches.keys()) {
        const u = ((j - 7) * r) / 7.42;
        set(x + (r + 0.063) * s + u * c, h - 0.582, z + (r + 0.063) * c - u * s, yaw, pi / 4, 0.121, 0.121);
      }
    });
  }
  const offset = poses.length;
  around((yaw, s, c) => {
    for (let i = 0; i < steps; i++) {
      const a = (tau * i) / steps,
        u = 1.19 * Math.sin(a);
      set(2.429 * s + u * c, 7.93 + 1.19 * Math.cos(a), 4 + 2.429 * c - u * s, yaw, -a, 0.063, 0.171);
    }
  });
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), poses.length);
  for (const [i, matrix] of poses.entries()) mesh.setMatrixAt(i, matrix);
  return { mesh, offset };
}
export function frieze(group) {
  const { mesh, offset } = stones();
  group.add(mesh);
  const low = new T.Color(0xdcad75),
    glow = new T.Color(0xffe792),
    flash = new T.Color();
  const colors = pitches.map(() => new T.Color());
  function dial(music, reduced) {
    for (let i = 0; i < steps; i++) {
      const age = (music.step - i + steps) % steps;
      const light = music.playing && !reduced ? Math.exp(-age * 0.61) : 0;
      flash.copy(glow).multiplyScalar(0.41 + light * 2.7);
      for (let arc = 0; arc < 4; arc++) mesh.setColorAt(offset + steps * arc + i, flash);
    }
  }
  let quiet = false;
  return ({ music, reduced }) => {
    const resting = !music.playing && !music.notes.length;
    if (quiet && resting) return;
    quiet = resting;
    for (const color of colors) color.copy(low).multiplyScalar(0.61);
    for (const { pitch, level, id } of music.notes) {
      const i = pitches.indexOf(pitch);
      colors[i].add(flash.copy(timbre[id]).multiplyScalar(level * 2.5));
    }
    for (let i = 0; i < offset; i++) mesh.setColorAt(i, colors[i % colors.length]);
    dial(music, reduced);
    mesh.instanceColor.needsUpdate = true;
  };
}
