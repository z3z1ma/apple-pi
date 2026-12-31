import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
function wing(c) {
  const path = new Path2D(
    "M13 142 C28 53 167 12 229 5 C266 9 239 101 179 133 C241 179 166 235 141 247 Q99 260 68 205 Q22 203 13 142Z",
  );
  const sky = c.createRadialGradient(36, 128, 10, 36, 128, 199);
  sky.addColorStop(0, "#1f213e");
  sky.addColorStop(0.4, "#4279ea");
  sky.addColorStop(0.84, "#39ddff");
  sky.addColorStop(1, "#4356d7");
  c.fillStyle = sky;
  c.fill(path);
  c.strokeStyle = "#18202f";
  c.lineWidth = 13;
  c.stroke(path);
  c.clip(path);
  c.fillStyle = "#fff9db";
  for (let i = 0; i < 8; i++) {
    const x = 221 - i * i * 1.7,
      y = 33 + i * 24;
    c.beginPath();
    c.moveTo(14, 142);
    c.lineTo(x, y);
    c.lineWidth = 4;
    c.stroke();
    c.beginPath();
    c.arc(x, y, 7, 0, Math.PI * 2);
    c.fill();
  }
}
export function flight(group, sites) {
  const wings = new T.InstancedMesh(
    new T.PlaneGeometry(1, 1).translate(0.48, 0, 0),
    new T.MeshBasicMaterial({ side: T.DoubleSide, map: paint(256, 256, wing), alphaTest: 0.4 }),
    sites.length * 2,
  );
  wings.frustumCulled = false;
  group.add(wings);
  const pose = new T.Object3D();
  function flutter({ x, y, z }, i, t) {
    const a = 0.69 * t + i * 5.4,
      phase = 1.71 * t + i * 7;
    const s = 0.128 + 0.026 * Math.sin(i * 2.3);
    pose.position.set(x + 1.081 * Math.sin(a), y + 1.964 + 0.62 * Math.cos(phase), z + 1.294 * Math.cos(a * 0.85));
    pose.scale.set(s, s, 1);
    for (let j = 0; j < 2; j++) {
      pose.rotation.set(-Math.PI / 2 + 0.27 * Math.sin(phase), a, 0, "YXZ");
      pose.rotateY(j * Math.PI + (2 * j - 1) * (0.58 + 0.74 * Math.sin(18 * t + i)));
      pose.updateMatrix();
      wings.setMatrixAt(2 * i + j, pose.matrix);
    }
  }
  return ({ time, reduced, eye }) => {
    wings.visible = Math.abs(eye.x - 55) < 17 && Math.abs(eye.z) < 26;
    if (!wings.visible) return;
    sites.forEach((p, i) => flutter(p, i, reduced ? 0 : time));
    wings.instanceMatrix.needsUpdate = true;
  };
}
