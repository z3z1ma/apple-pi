import * as T from "./graphics.js";
import { floor, bed, distance } from "./dive-valley.js";
import { Patch, anemone, fan, sponge, shelf, antler, grass, wrack } from "./dive-reef-forms.js";

function tissue(time) {
  const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.currentTime = time;
    shader.vertexShader =
      "varying vec3 tissue; attribute float flex; uniform float currentTime;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vec3 p = position+modelMatrix[3].xyz;
      tissue=p;
      float phase = currentTime*1.55 + p.x*.89 + p.z*.65 - p.y*2.4;
      transformed.xz += flex*vec2(.78*sin(phase)+.22*cos(p.x*8.5+phase*1.8),.54*cos(phase*.91));
    `,
      );
    // Keep fine mottling attached to the tissue as it sways. Fade the
    // smallest markings before they become subpixel noise in the distance.
    shader.fragmentShader =
      "varying vec3 tissue;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
      #include <color_fragment>
      vec3 ridges = sin(79.*tissue+1.55*sin(29.*tissue.yzx));
      float pores = smoothstep(1.15,2.65,dot(ridges,vec3(1.)));
      float detail = 1.-smoothstep(.005,.024,length(fwidth(tissue)));
      diffuseColor.rgb *= 1.+detail*(.2*ridges.x*ridges.z-.52*pores);
      diffuseColor.rgb += detail*.084*smoothstep(.74,1.,ridges.y*ridges.z);
    `,
      );
  };
  return material;
}

function subjects(ctx, material, rand) {
  ctx.hosts = [];
  const reserved = [];
  function colony(id, p, center, radius, object) {
    ctx.scene.add(object);
    ctx.targets.push({ id, object, radius });
    reserved.push({ x: p.x, z: p.z, r: radius + 0.8 });
    ctx.rocks.push({ x: center.x, y: center.y, z: center.z, r: radius });
  }
  for (const [x, z] of [
    [-5.7, 10.5],
    [5.5, 10.2],
    [1, 23],
    [-7, 24],
    [-10.6, -3],
    [10, -1],
  ]) {
    const p = new T.Vector3(x, bed(x, z), z),
      center = p.clone();
    center.y += 0.35;
    const g = new Patch();
    anemone(g, p, rand);
    colony("anemone", p, center, 0.82, g.mesh(material, center));
    ctx.hosts.push({ x, z, y: p.y + 0.75, r: 0.74 });
  }
  for (const [x, z, a] of [
    [-6.5, -1.75, -0.38],
    [6.5, -1.9, 0.5],
    [-16, 2, -1.27],
    [-18, -3, -1.1],
    [14, -5, -0.6],
    [-8.8, 14, -0.88],
    [8.6, 15, 1.15],
    [4, 23, 0.21],
  ]) {
    const p = new T.Vector3(x, bed(x, z), z),
      center = p.clone();
    center.y += 1.08;
    const g = new Patch();
    fan(g, p, rand, a);
    colony("fan", p, center, 1.24, g.mesh(material, center));
  }
  return reserved;
}

function cover(ctx, material, rand, protectedSites) {
  const patches = new Map();
  function plot(p, form, s) {
    const key = 10 * Math.floor(p.z / 9) + Math.floor(p.x / 9);
    if (!patches.has(key)) patches.set(key, new Patch());
    form(patches.get(key), p, rand, s);
    if (form === grass) return;
    const { x, y, z } = p;
    if (form === wrack) {
      ctx.rocks.push({ x, y: y + 1.42 * s, z, r: 0.95 * s });
    }
    ctx.rocks.push({ x, y: y + 0.31 * s, z, r: 0.77 * s });
  }
  function meadow(p, s) {
    const { x, z } = p;
    const n = Math.cos(x * 0.72 + z * 0.26) + Math.sin(z * 0.82);
    if (n > 1.4 && rand() < 0.27 && Math.abs(x) > 4) plot(p, wrack, s);
    else if (n > 0.82 && rand() < 0.49) plot(p, grass, Math.min(1, s));
  }
  function site(x, z) {
    const y = bed(x, z);
    if (y > -2.1 || protectedSites.some((q) => (x - q.x) ** 2 + (z - q.z) ** 2 < q.r * q.r)) return;
    const p = new T.Vector3(x, y, z);
    const s = 0.69 + 0.6 * rand();
    if (y <= floor(x, z) + 0.12) return meadow(p, s);
    if (distance(x, y + 0.48, z) < 0.12) return;
    const style = rand();
    if (style < 0.15 && y < -4.8) plot(p, wrack, s);
    else if (style < 0.42) plot(p, sponge, s);
    else if (style < 0.7) plot(p, antler, s);
    else plot(p, shelf, s);
  }
  for (let z = -25; z <= 28; z += 1.03) {
    for (let x = -24; x <= 24; x += 1.03) site(x + 0.68 * rand(), z + 0.68 * rand());
  }
  for (const g of patches.values()) ctx.scene.add(g.mesh(material));
}

export function reef(ctx) {
  let seed = 310;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const start = ctx.scene.children.length,
    time = { value: 0 },
    material = tissue(time);
  const reserved = subjects(ctx, material, rand);
  cover(ctx, material, rand, reserved);
  ctx.reefMeshes = ctx.scene.children.slice(start);
  return {
    tick(t) {
      time.value = t;
    },
  };
}
