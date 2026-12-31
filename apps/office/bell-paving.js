import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { blocks, instrument } from "./bell-plan.js";
import { pi, tau, sides } from "./voyage-port-kit.js";

const blue = "#173f63",
  ink = "#22344d",
  sea = "#109992",
  gold = "#efaa3a",
  ivory = "#fff4cf",
  terra = "#c15e49",
  turquoise = "#75cbb8";
const rim = 17.45;
function round(c, r, color, width = 0) {
  c.beginPath();
  c.arc(0, 0, r, 0, tau);
  if (width) {
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  } else {
    c.fillStyle = color;
    c.fill();
  }
}
function revolve(c, n, draw) {
  c.save();
  for (let i = 0; i < n; i++) {
    draw(i);
    c.rotate(tau / n);
  }
  c.restore();
}
function facet(c, color, ...points) {
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fill();
}
function trim(c, r, n) {
  round(c, r, blue, 0.282);
  round(c, r, sea, 0.187);
  round(c, r - 0.14, gold, 0.037);
  round(c, r + 0.14, gold, 0.037);
  const half = (pi * r) / n;
  revolve(c, n, (i) => {
    facet(c, i % 2 ? ivory : turquoise, r - 0.095, 0, r, -half * 0.95, r + 0.095, 0, r, half * 0.95);
    facet(c, i % 2 ? terra : blue, r - 0.055, 0, r, -half * 0.55, r + 0.055, 0, r, half * 0.55);
  });
}
// A wind rose assembled from split lozenges of sun and shadow.
function rose(c) {
  round(c, 1.76, ivory);
  trim(c, 1.57, 36);
  round(c, 1.336, blue);
  round(c, 1.25, sea, 0.071);
  round(c, 0.864, ivory, 0.045);
  round(c, 0.8, gold, 0.026);
  revolve(c, 16, (i) => {
    const tip = i % 2 ? 0.856 : i % 4 ? 1.103 : 1.39;
    facet(c, i % 2 ? sea : gold, 0.16, 0, 0.552, -0.154, tip, 0);
    facet(c, i % 2 ? turquoise : ivory, 0.16, 0, 0.552, 0.154, tip, 0);
  });
  round(c, 0.354, blue);
  round(c, 0.305, gold, 0.032);
  revolve(c, 8, () => facet(c, ivory, 0, 0, 0.145, -0.065, 0.242, 0, 0.145, 0.065));
  round(c, 0.1, terra);
}
function keyboard(c) {
  round(c, 4.348, ink, 0.543);
  revolve(c, 56, (i) => {
    facet(c, i % 2 ? ivory : "#ffdeae", 4.125, -0.21, 4.555, -0.232, 4.555, 0.232, 4.125, 0.21);
  });
  c.save();
  c.rotate(pi / 56);
  revolve(c, 56, (i) => {
    if (i % 7 === 2 || i % 7 === 6) return;
    c.fillStyle = ink;
    c.fillRect(4.283, -0.115, 0.309, 0.23);
    c.fillStyle = blue;
    c.fillRect(4.319, -0.086, 0.249, 0.172);
  });
  c.restore();
  round(c, 4.612, gold, 0.058);
  trim(c, 4.835, 84);
}
function scallops(c) {
  for (let j = 0; j < 5; j++) round(c, 3.42 + j * 0.149, blue, 0.029);
  revolve(c, 28, (i) => {
    const y = 3.42 + 0.0745 * [0, 2, 4, 5, 7, 5, 4][i % 7];
    c.fillStyle = blue;
    c.beginPath();
    c.ellipse(y, 0, 0.102, 0.142, -0.32, 0, tau);
    c.fill();
    c.fillRect(y, 0.098, 0.435, 0.034);
    c.beginPath();
    c.moveTo(1.59, 0);
    c.bezierCurveTo(2.25, -0.12, 2.756, -0.584, 3.292, 0);
    c.bezierCurveTo(2.756, 0.584, 2.25, 0.12, 1.59, 0);
    c.fillStyle = i % 2 ? sea : terra;
    c.fill();
    facet(c, gold, 1.888, 0, 2.831, -0.157, 3.152, 0, 2.831, 0.157);
    facet(c, ivory, 2.163, 0, 2.831, -0.104, 3.059, 0, 2.831, 0.104);
  });
}
function aisle(c) {
  for (const s of sides) {
    c.save();
    c.scale(s, 1);
    c.fillStyle = terra;
    c.fillRect(1.004, -17.5, 0.464, 14);
    c.fillStyle = blue;
    c.fillRect(1.073, -17.5, 0.326, 14);
    c.fillStyle = sea;
    c.fillRect(1.112, -17.5, 0.25, 14);
    for (let i = 0; i < 42; i++) {
      const z = -17.5 + i * 0.324;
      facet(c, i % 2 ? gold : ivory, 1.236, z - 0.138, 1.363, z, 1.236, z + 0.138, 1.112, z);
    }
    c.restore();
  }
  c.save();
  c.translate(0, -10);
  rose(c);
  c.restore();
  c.save();
  c.translate(instrument.x, instrument.z);
  round(c, 4.894, "#f4d4ad");
  keyboard(c);
  scallops(c);
  rose(c);
  c.restore();
}
function patios(c) {
  // Broken brick edging on the seaside promenade.
  round(c, 13.27, terra, 0.807);
  round(c, 13.27, "#f6c28e", 0.592);
  revolve(c, 158, (i) => {
    c.fillStyle = i % 3 ? "#cc7654" : "#ed9e62";
    c.fillRect(12.997, -0.244, 0.55, 0.484);
  });
  trim(c, 13.756, 164);
  round(c, 16.574, terra, 0.266);
  round(c, 16.72, blue, 0.07);
}
function ashlar(c, random) {
  const stones = ["#eac9a6", "#f7dbb9", "#f7d3ad", "#f1c59d", "#e5b693", "#ebc39a", "#f3d2ab"];
  c.fillStyle = "#a37b62";
  c.fillRect(-18, -18, 36, 36);
  for (let row = -30; row <= 30; row++) {
    const z = row * 0.61;
    for (let x = -18; x < 17.5;) {
      const w = 0.656 + 0.656 * random();
      c.fillStyle = stones[Math.floor(stones.length * random())];
      c.beginPath();
      c.roundRect(x, z, w - 0.022, 0.585, 0.026 + 0.031 * random());
      c.fill();
      c.fillStyle = "#fff8cc99";
      c.fillRect(x + 0.039, z, w - 0.112, 0.026);
      x += w;
    }
  }
}
function tesserae(c, random) {
  // Glaze and grout also run across the illustrated inlays.
  c.globalAlpha = 0.17;
  for (let i = 0; i < 8300; i++) {
    const x = Math.floor(random() * 245) - 122,
      z = Math.floor(random() * 245) - 122;
    c.fillStyle = i % 2 ? ivory : "#944f2d";
    c.fillRect(x * 0.142, z * 0.142, 0.139, 0.139);
  }
  c.globalAlpha = 0.085;
  c.strokeStyle = ink;
  c.lineWidth = 0.012;
  c.beginPath();
  for (let i = -122; i <= 122; i++) {
    c.moveTo(i * 0.142, -18);
    c.lineTo(i * 0.142, 18);
    c.moveTo(-18, i * 0.142);
    c.lineTo(18, i * 0.142);
  }
  c.stroke();
  c.globalAlpha = 1;
}
function shade(c) {
  c.fillStyle = "#362139";
  for (const { x, z, w, d } of blocks) {
    for (let i = 0; i < 10; i++) {
      const pad = 0.053 + i * i * 0.007;
      c.globalAlpha = 0.072 - 0.006 * i;
      c.beginPath();
      c.roundRect(x - w / 2 - pad, z - d / 2 - pad, w + pad * 2, d + pad * 2, pad);
      c.fill();
    }
  }
  c.globalAlpha = 1;
  const edge = c.createRadialGradient(0, 0, 16.42, 0, 0, rim);
  edge.addColorStop(0, "#25142600");
  edge.addColorStop(1, "#25142685");
  round(c, rim, edge);
}
function grit(random) {
  return paint(384, 384, (c) => {
    c.fillStyle = "#bcbcbc";
    c.fillRect(0, 0, 384, 384);
    for (let i = 0; i < 4600; i++) {
      const x = random() * 384,
        z = random() * 384,
        d = 0.4 + random() ** 3 * 4;
      c.fillStyle = i % 2 ? "#17111962" : "#fffbe688";
      c.fillRect(x, z, d * 1.4, d * 0.62);
    }
  });
}
function plaza(random) {
  const size = 2048;
  return paint(size, size, (c) => {
    c.translate(size / 2, size / 2);
    c.scale(size / (rim * 2), size / (rim * 2));
    ashlar(c, random);
    patios(c);
    aisle(c);
    tesserae(c, random);
    shade(c);
  });
}

// The lamplight on the stone is static. Paint its falloff once instead of
// asking every other material in the world to shade dozens of lights.
function pools(lamps) {
  return paint(512, 512, (c) => {
    c.translate(256, 256);
    c.scale(256 / rim, 256 / rim);
    c.fillStyle = "#000";
    c.fillRect(-18, -18, 36, 36);
    c.globalCompositeOperation = "lighter";
    function pool(x, z, r, power = 1) {
      const light = c.createRadialGradient(x, z, 0, x, z, r);
      light.addColorStop(0, "#fff");
      light.addColorStop(0.54, "#888");
      light.addColorStop(1, "#000");
      c.globalAlpha = power;
      c.fillStyle = light;
      c.fillRect(x - r, z - r, 2 * r, 2 * r);
    }
    for (const [x, z] of lamps) pool(x * 0.962, z * 0.962, 2.63);
    for (const s of sides) {
      pool(5.25 * s, -4, 3.59);
      pool(8.25 * s, -7, 3.14);
      pool(8.25 * s, -0.875, 2.17);
      pool(8.25 * s, 5.07, 3.15);
      pool(1.16 * s, 9.2, 2.29, 0.75);
      pool(6.75 * s, 9.2, 3.16);
    }
    pool(0, -5, 5.32, 0.72);
    pool(0, 1, 4.04, 0.78);
    pool(0, 4, 3.56);
  });
}

// Emit concentric glints through the glaze rather than floating a
// transparent plane over the stone. Each voice has its own pigment.
const glaze = `
#include <emissivemap_fragment>
diffuseColor.rgb*=.74+.52*texture2D(grit,vMapUv*12.).rgb;
totalEmissiveRadiance*=diffuseColor.rgb;
float r=length((vMapUv-.5)*${rim * 2}-vec2(${instrument.x.toFixed(2)},${(-instrument.z).toFixed(2)}));
vec3 glint=vec3(0.);
for(int i=0;i<6;i++){
 float delta=abs(r-wave[i].x);
 float crest=max(0.,1.-delta*6.);
 glint+=wave[i].yzw*(.35*max(0.,1.-delta)+crest*crest);
}
totalEmissiveRadiance+=min(glint,vec3(1.3))* (.23+max(0.,diffuseColor.b-diffuseColor.r)*3.);
`;
export function paving({ group }, lamps) {
  const waves = Array.from({ length: 6 }, () => new T.Vector4(0, 0, 0, 0));
  let seed = 771;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const material = new T.MeshLambertMaterial({ map: plaza(random), emissiveMap: pools(lamps), emissive: 0xffa645 });
  const grain = grit(random);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grit = { value: grain };
    shader.uniforms.wave = { value: waves };
    shader.fragmentShader =
      "uniform sampler2D grit; uniform vec4 wave[6];\n" +
      shader.fragmentShader.replace("#include <emissivemap_fragment>", glaze);
  };
  const floor = new T.Mesh(new T.CircleGeometry(rim, 96), material);
  floor.rotation.x = -pi / 2;
  floor.receiveShadow = true;
  group.add(floor);
  const colors = { bell: [1.77, 0.89, 0.12], strings: [0.14, 1.5, 0.93], flute: [1.44, 0.25, 0.37] };
  return ({ music, reduced, night }) => {
    material.emissiveIntensity = 0.97 * T.MathUtils.smoothstep(night, 0.31, 0.94);
    for (let i = 0; i < waves.length; i++) {
      const note = !reduced && music.notes.at(-1 - i);
      if (!note) {
        waves[i].set(0, 0, 0, 0);
        continue;
      }
      const [r, g, b] = colors[note.id];
      const reach = note.age * (8 + 0.17 * (note.pitch - 60));
      waves[i].set(reach, r * note.level, g * note.level, b * note.level);
    }
  };
}
