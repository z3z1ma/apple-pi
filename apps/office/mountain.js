import * as T from "./graphics.js";
import { mountainside } from "./mountain-ground.js";
import { forest } from "./mountain-forest.js";
import { trailhead } from "./mountain-trails.js";
import { teahouse } from "./teahouse.js";
import { summit } from "./summit.js";
import { cataract } from "./cataract.js";

// On a shoulder camera the downhill verge can lie between the lens and
// the walker. Dissolve nearby foliage in screen space; its shadow stays put.
function clearLens(shader, near = 0.54, far = 1.15) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <alphatest_fragment>",
    `#include <alphatest_fragment>
    if (vViewPosition.z < ${far}) {
      float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))));
      if (grain >= smoothstep(${near},${far},vViewPosition.z)) discard;
    }`,
  );
}
function foliage(group, build) {
  for (const mesh of group.children) {
    if (!mesh.isInstancedMesh || !mesh.material.isMeshLambertMaterial) continue;
    const pebble = build === forest && mesh.geometry.type === "IcosahedronGeometry";
    if (!mesh.material.alphaTest && !pebble) continue;
    mesh.material = mesh.material.clone();
    mesh.material.onBeforeCompile = pebble ? (shader) => clearLens(shader, 0.09, 0.32) : (shader) => clearLens(shader);
  }
}

// Share the nursery's materials and painted textures, but not the draw
// list. A lantern on a distant summit shouldn't cost a draw in the café.
function region(g, build, x, y, z, range) {
  const group = new T.Group();
  g.group.add(group);
  group.name = build.name;
  const update = build({ ...g, group }, x, y, z, 0);
  g.plant(group);
  foliage(group, build);
  return (frame) => {
    const { eye } = frame;
    group.visible = (eye.x - x) ** 2 + (eye.z - z) ** 2 < range * range;
    if (group.visible) update?.(frame);
  };
}
export function highlands(g) {
  g.plant();
  const ticks = [
    region(g, mountainside, 0, 0, -84, 158),
    region(g, forest, 0, 0, -84, 132),
    region(g, trailhead, 0, 0, -73, 104),
    region(g, cataract, 0, 5, -70, 105),
    region(g, teahouse, -24, 15, -87, 80),
    region(g, summit, 24, 30, -108, 88),
  ];
  return (frame) => {
    for (const tick of ticks) tick(frame);
  };
}
