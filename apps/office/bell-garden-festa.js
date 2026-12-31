import { keyX } from "./bell-carillon.js";
import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { sides, gold, bronze } from "./voyage-port-kit.js";
import { pitches } from "./bell-score.js";
import { starY } from "./bell-carillon-sky.js";
import { instrument } from "./bell-plan.js";

function pennant(c) {
  c.clip(new Path2D("M0 0 H192 V217 L96 320 L0 217 Z"));
  c.fillStyle = "#b0b4bb";
  c.fillRect(0, 0, 192, 320);
  c.strokeStyle = "#ffffff";
  c.lineWidth = 12;
  c.stroke(new Path2D("M0 21 H192 M22 0 V212 L96 287 L170 212 V0 M22 41 H170"));
  c.fillStyle = "#ffffff";
  c.translate(96, 144);
  for (let i = 0; i < 8; i++) {
    c.rotate(Math.PI / 4);
    c.beginPath();
    c.ellipse(0, 36, 9, 27, 0, 0, 7);
    c.fill();
  }
  c.globalCompositeOperation = "destination-out";
  c.beginPath();
  c.arc(0, 0, 21, 0, 7);
  c.fill();
  c.globalCompositeOperation = "source-over";
  c.beginPath();
  c.arc(0, 0, 13, 0, 7);
  c.fill();
}
function flags(group, poses) {
  const map = paint(192, 320, pennant);
  map.wrapS = map.wrapT = T.ClampToEdgeWrapping;
  const fabric = new T.MeshLambertMaterial({ map, side: T.DoubleSide, alphaTest: 0.38 });
  const clock = { value: 0 };
  fabric.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = clock;
    shader.vertexShader =
      "uniform float uTime;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
 #include <begin_vertex>
 float tail=(1.-uv.y);
 float wave=sin(uTime*3.+instanceMatrix[3].x*1.2+uv.x*3.+tail*4.);
 transformed.z+=tail*(wave*.15+.28);
 transformed.x+=tail*wave*.034;
 `,
      );
  };
  const cloth = new T.InstancedMesh(new T.PlaneGeometry(1, 1, 5, 7).translate(0, -0.5, 0), fabric, poses.length);
  const colors = [0xff5839, 0xffbb35, 0x13bfbc, 0xee4772, 0x4a83ed];
  for (const [i, p] of poses.entries()) {
    p.updateMatrix();
    cloth.setMatrixAt(i, p.matrix);
    cloth.setColorAt(i, new T.Color(colors[i % colors.length]));
  }
  group.add(cloth);
  return ({ time, reduced }) => {
    clock.value = reduced ? 0 : time;
  };
}
function cord(g, poses, a, b, count, sag, central) {
  const p = (u) =>
    a
      .clone()
      .lerp(b, u)
      .add(new T.Vector3(0, 4 * sag * u * (u - 1), 0));
  for (let i = 0; i < count; i++) {
    const begin = p(i / count),
      end = p((i + 1) / count);
    g.beam(begin.toArray(), end.toArray(), 0.024, bronze);
    if (central && Math.abs(begin.x + end.x) < 3.5) continue;
    const flag = new T.Object3D();
    flag.position.lerpVectors(begin, end, 0.5);
    flag.rotation.set(
      0,
      Math.atan2(begin.z - end.z, end.x - begin.x),
      Math.asin((end.y - begin.y) / begin.distanceTo(end)),
      "YXZ",
    );
    flag.scale.set(0.443, i % 2 ? 0.671 : 0.594, 0.77);
    poses.push(flag);
  }
  return p;
}
function garland(g, group) {
  const cloth = [];
  const pin = (s) => new T.Vector3(s * 6, 5.3, -5);
  for (const s of sides) cord(g, cloth, pin(s), new T.Vector3(3.46 * s, 3.33, -11.03), 9, 0.33, false);
  const span = cord(g, cloth, pin(1), pin(-1), 16, 1.02, true);
  const bulbs = new T.InstancedMesh(new T.DodecahedronGeometry(0.5), new T.MeshBasicMaterial(), pitches.length);
  const positions = [];
  for (const i of pitches.keys()) {
    const { x, y, z } = span((i + 1) / 16);
    g.box(x, y - 0.084, z, 0.018, 0.192, 0.018, bronze);
    g.box(x, y - 0.15, z, 0.113, 0.064, 0.113, bronze);
    g.facet(x, y - 0.405, z, 0.091, 0.12, 0.091, gold);
    positions.push([x, y - 0.279, z]);
    bulbs.setMatrixAt(i, new T.Matrix4().makeScale(0.194, 0.28, 0.194).setPosition(x, y - 0.279, z));
  }
  group.add(bulbs);
  return { bulbs, positions, flutter: flags(group, cloth) };
}
function wash(c) {
  const g = c.createRadialGradient(64, 64, 1, 64, 64, 64);
  g.addColorStop(0, "#fff");
  g.addColorStop(0.24, "#ffffff87");
  g.addColorStop(0.64, "#ffffff16");
  g.addColorStop(1, "#ffffff00");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
}
function highlights(group, positions) {
  const material = new T.MeshBasicMaterial({
    map: paint(128, 128, wash),
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
  });
  const lights = new T.InstancedMesh(new T.PlaneGeometry(), material, pitches.length * 3);
  for (const [i, [x, y, z]] of positions.entries()) {
    lights.setMatrixAt(
      i + pitches.length * 2,
      new T.Matrix4().makeScale(0.354, 0.354, 1).setPosition(keyX(i), 1.89 - starY(i) / 320, instrument.z + 0.413),
    );
    lights.setMatrixAt(i, new T.Matrix4().makeScale(1.24, 1.24, 1).setPosition(x, y, z));
    lights.setMatrixAt(
      i + pitches.length,
      new T.Matrix4().makeScale(0.53, 0.951, 1).setPosition(keyX(i), 1.61, instrument.z + 0.159),
    );
  }
  group.add(lights);
  return lights;
}
export function festa(g, group) {
  const { bulbs, positions, flutter } = garland(g, group),
    lights = highlights(group, positions),
    tint = new T.Color();
  const candle = new T.Color(0xffc957);
  return (frame, keys) => {
    flutter(frame);
    for (const [i, { pulse, level }] of keys.entries()) {
      bulbs.setColorAt(
        i,
        tint
          .copy(pulse)
          .multiplyScalar(2)
          .lerp(candle, 1 - Math.min(1, 3 * level)),
      );
      lights.setColorAt(i, tint.copy(pulse).lerp(candle, (1 - level) * frame.night * 0.389));
      lights.setColorAt(i + keys.length, pulse);
      lights.setColorAt(i + keys.length * 2, tint.copy(pulse).multiplyScalar(2));
    }
    lights.instanceColor.needsUpdate = bulbs.instanceColor.needsUpdate = true;
  };
}
