import { assembly, pi, sides, bronze, ink, pearl, gold, fire, verdigris } from "./voyage-port-kit.js";
import { elevation, roof, lagoon, lapis, rose, shell, plaster } from "./bell-masonry.js";
import { storefront } from "./bell-shops.js";

// Two shops facing the square, two tall flanking houses, and a final pair
// framing the sea through the arches. Height is measured to the gutter.
export const cottages = [
  [-8.25, -4, 2.4, 6.53, 0xffb457, rose, pi / 2],
  [8.25, -4, 2.4, 6.86, 0xf78466, lagoon, -pi / 2],
  [-8.25, 2.35, 2.4, 8.51, 0x79c6c4, lapis, pi / 2],
  [8.25, 2.35, 2.4, 8.07, plaster, verdigris, -pi / 2],
  [-4, 9.2, 2.3, 5.92, 0xf28673, lagoon, pi],
  [4, 9.2, 2.3, 6.35, 0xffbd55, lapis, pi],
];
function planter({ box, jewel }, x, y, seed) {
  box(x, y, 0.216, 1.19, 0.257, 0.336, rose);
  box(x, y + 0.124, 0.217, 1.24, 0.065, 0.362, shell);
  for (let i = -3; i <= 3; i++) {
    const u = x + i * 0.156,
      drop = 0.104 * Math.sin(5 * i + seed);
    jewel(u, y + 0.216 + drop, 0.318, 0.264, 0.354, 0.231, i % 2 ? lagoon : 0x608733, 0.7 * i);
    jewel(u, y + 0.313 + drop, 0.391, 0.168, 0.181, 0.173, (i + seed) % 3 ? 0xff5781 : pearl);
  }
}
function casement(face, x, y, c, lit) {
  const { box, tile } = face;
  box(x, y, 0.024, 1.179, 1.78, 0.125, plaster);
  box(x, y, 0.104, 1.014, 1.622, 0.087, c);
  if (lit) box(x, y, 0.149, 0.929, 1.511, 0.029, fire);
  else tile(x, y, 0.16, 0.921, 1.513, "pane");
  box(x, y, 0.183, 0.058, 1.587, 0.055, c);
  box(x, y + 0.31, 0.185, 0.956, 0.068, 0.063, c);
  box(x, y - 0.878, 0.071, 1.34, 0.138, 0.311, pearl);
  box(x, y + 0.867, 0.111, 1.32, 0.158, 0.265, pearl);
  for (const sign of sides) {
    const u = x + sign * 0.768;
    box(u, y, 0.134, 0.365, 1.61, 0.077, c);
    for (let j = -2; j <= 2; j++) box(u, y + 0.267 * j, 0.178, 0.299, 0.155, 0.047, c, 0, -0.25);
  }
}
function sconce({ box, jewel }, x, y) {
  box(x, y + 0.32, 0.219, 0.052, 0.055, 0.493, ink);
  box(x, y + 0.228, 0.124, 0.051, 0.062, 0.287, ink, 0, -0.648);
  box(x, y + 0.103, 0.415, 0.031, 0.312, 0.037, bronze);
  box(x, y - 0.04, 0.415, 0.198, 0.29, 0.198, fire, 0, 0, pi / 4);
  for (const s of sides) box(x + 0.136 * s, y - 0.047, 0.415, 0.023, 0.32, 0.021, ink);
  for (const s of sides) box(x, y - 0.047 + 0.16 * s, 0.415, 0.238, 0.046, 0.238, lagoon, 0, 0, pi / 4);
  jewel(x, y - 0.243, 0.415, 0.077, 0.104, 0.084, gold);
}
function entrance(face, c) {
  const { box, jewel, round, tile } = face;
  for (const s of sides) sconce(face, 0.928 * s, 2.53);
  box(0, 1.135, 0.038, 1.438, 2.296, 0.125, pearl);
  round(0, 2.244, 0.026, 1.43, 0.152, 1.43, pearl, 0, pi / 2);
  round(0, 2.212, 0.108, 1.212, 0.045, 1.212, c, 0, pi / 2);
  tile(0, 2.22, 0.14, 1.161, 1.161, "fanlight");
  box(0, 1.095, 0.114, 1.194, 2.183, 0.069, c);
  for (const s of sides) {
    for (const y of [0.548, 1.537]) {
      box(s * 0.281, y, 0.152, 0.441, 0.785, 0.05, ink);
      box(s * 0.281, y, 0.184, 0.383, 0.713, 0.045, c);
      box(s * 0.281, y, 0.203, 0.132, 0.132, 0.034, bronze, pi / 4);
    }
    jewel(0.095 * s, 1.034, 0.206, 0.109, 0.109, 0.135, gold);
    box(s * 0.818, 1.072, 0.037, 0.163, 2.203, 0.091, pearl);
    box(s * 0.821, 2.152, 0.087, 0.293, 0.112, 0.125, shell);
  }
  box(0, 2.192, 0.15, 1.454, 0.148, 0.194, pearl);
  box(0, 2.216, 0.248, 1.314, 0.036, 0.031, bronze);
}
function shrine(face, name) {
  const { box, tile } = face;
  box(0, 1.686, 0.046, 1.453, 1.423, 0.089, bronze);
  box(0, 1.686, 0.113, 1.373, 1.36, 0.066, pearl);
  tile(0, 1.686, 0.151, 1.249, 1.241, name);
  for (let i = -1; i <= 1; i++) {
    box(0.615 * i, 0.764, 0.048, 0.505, 0.505, 0.105, pearl, pi / 4);
    box(0.615 * i, 0.764, 0.107, 0.347, 0.347, 0.026, lagoon, pi / 4);
    box(0.615 * i, 0.764, 0.124, 0.206, 0.206, 0.034, gold, pi / 4);
  }
  box(0, 2.441, 0.14, 1.674, 0.096, 0.474, rose, 0, 0.127);
  box(0, 0.991, 0.096, 1.654, 0.131, 0.251, plaster);
}
function balcony(face, base, c) {
  const { box } = face;
  box(0, base, 0.399, 4.288, 0.134, 0.912, pearl);
  box(0, base + 0.085, 0.413, 4.254, 0.069, 0.924, rose);
  box(0, base + 0.877, 0.856, 4.194, 0.073, 0.093, c);
  box(0, base + 0.234, 0.856, 4.159, 0.042, 0.051, c);
  for (let i = -9; i <= 9; i++) {
    box(i * 0.224, base + 0.494, 0.86, 0.038, 0.772, 0.044, c);
    if (i % 2) box(i * 0.224, base + 0.54, 0.857, 0.151, 0.151, 0.074, gold, pi / 4);
  }
  for (const sign of sides) {
    box(sign * 2.027, base + 0.883, 0.413, 0.08, 0.08, 0.89, c);
    box(sign * 2.027, base + 0.497, 0.413, 0.041, 0.763, 0.049, c);
    for (const t of [0.684, 1.782]) box(t * sign, base - 0.208, 0.323, 0.134, 0.145, 0.782, bronze, 0, -0.54);
  }
}
function ground(face, id, wall, c) {
  const inner = wall === 0;
  if (inner && id < 2) {
    storefront(face, id === 1);
    return;
  }
  if (wall === 1 || wall === 3) entrance(face, c);
  else
    shrine(
      face,
      inner
        ? ["cutter", "garden", "spire", "glass"][id - 2]
        : ["spire", "glass", "garden", "cutter", "moon", "gate"][id],
    );
  if (wall === 2 && id !== 1) planter(face, (id % 2 ? 1 : -1) * 1.53, 0.789, id);
  shutters(face, c);
}
function shutters({ box }, c) {
  for (const sign of sides) {
    const x = 1.524 * sign;
    box(x, 1.647, 0.033, 0.553, 1.558, 0.093, pearl);
    box(x, 1.647, 0.097, 0.44, 1.437, 0.075, c);
    for (let i = -3; i <= 3; i++) box(x, 1.647 + 0.163 * i, 0.136, 0.38, 0.094, 0.061, c, 0, -0.3);
    box(x, 0.864, 0.087, 0.657, 0.123, 0.253, pearl);
  }
}
function stories(f, id, i, h, c) {
  const tall = h > 7;
  for (const s of sides) {
    const u = s * 1.101;
    casement(f, u, h - 1.783, c, (id + i + s) % 4 === 0);
    if (tall) casement(f, u, 4.36, c, i % 3 === 0);
    if (!i || i === 3) planter(f, u, h - 2.782, id + s);
  }
  if (tall && i % 2 === 0) balcony(f, 3.143, c);
}
function casing(g, print, id, { x, z, r, h, wall, c, yaw }) {
  const w = r * 2;
  function face(side) {
    return elevation(g, print, x, z, r, yaw + (side * pi) / 2);
  }
  if (id < 2) {
    // Cut back the bottom storey to make a real recessed shop window.
    const { box } = face(0);
    box(0, 1.244, -r - 0.386, w, 2.603, w - 0.772, wall);
    box(0, (h + 2.518) / 2, -r, w, h - 2.518, w, wall);
    for (const sign of sides) box(sign * (r - 0.266), 1.245, -0.388, 0.532, 2.611, 0.786, wall);
  } else g.box(x, h * 0.5 - 0.092, z, w, h + 0.156, w, wall);
  g.box(x, 0.124, z, w + 0.108, 0.316, w + 0.113, bronze);
  g.box(x, 0.358, z, w + 0.065, 0.197, w + 0.062, shell);
  g.box(x, 3.042, z, w + 0.134, 0.127, w + 0.113, plaster);
  g.box(x, h - 0.582, z, w + 0.093, 0.336, w + 0.093, c);
  g.box(x, h - 0.765, z, w + 0.119, 0.055, w + 0.119, shell);
  for (let i = 0; i < 4; i++) {
    const f = face(i);
    ground(f, id, i, c);
    stories(f, id, i, h, c);
    for (let k = 0; k < 6; k++) f.box(-r + 0.093, 0.25 + 0.479 * k, 0.046, k % 2 ? 0.29 : 0.425, 0.416, 0.141, plaster);
  }
  roof(g, x, z, h, w + 0.641, id % 2 ? 1.146 : 1.364, 0xc9442d, 0xf7783e);
  g.box(x + 1.07, h + 0.58, z - 1.35, 0.532, 1.791, 0.507, pearl);
  g.box(x + 1.07, h + 1.365, z - 1.35, 0.641, 0.168, 0.63, rose);
  g.box(x + 1.07, h + 1.15, z - 1.35, 0.56, 0.135, 0.561, bronze);
}
// Fold the paired houses onto one another and paint the falloff of the
// sconces in their masonry. No extra lights in the rest of the scene.
function lamplight(mesh) {
  const pools = cottages
    .filter(([x]) => x > 0)
    .map(([x, z, r, , , , yaw]) => {
      const side = Math.abs(Math.sin(yaw)) > 0.5;
      const a = (side ? 0.928 : r + 0.415).toFixed(3),
        b = (side ? r + 0.415 : 0.928).toFixed(3);
      return `{
    vec2 lane=abs(vec2(abs(vWall.x),vWall.z)-vec2(${x.toFixed(2)},${z.toFixed(2)}));
    vec3 light=vec3(lane-vec2(${a},${b}),vWall.y-2.49);
    falloff=max(falloff,1.-smoothstep(0.,1.62,length(light)));
   }`;
    })
    .join("\n");
  mesh.material = mesh.material.clone();
  mesh.material.emissive.set(0xffbd6d);
  mesh.material.onBeforeCompile = (shader) => {
    const varying = "varying vec3 vWall;\n";
    shader.vertexShader =
      varying + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vWall=position;");
    shader.fragmentShader =
      varying +
      shader.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        `
    float falloff=0.;
    ${pools}
    vec3 cabinet=vec3(abs(vWall.x)-6.15,vWall.y-1.84,(vWall.z+4.)*.45);
    falloff=max(falloff,1.-smoothstep(.5,1.61,length(cabinet)));
    totalEmissiveRadiance*=diffuseColor.rgb*falloff;
   `,
      );
  };
  return (night) => {
    mesh.material.emissiveIntensity = 0.8 * night;
  };
}
export function houses({ group, block }, print) {
  const g = assembly();
  for (const [id, [x, z, r, h, wall, c, yaw]] of cottages.entries()) {
    casing(g, print, id, { x, z, r, h, wall, c, yaw });
    block(x, z, 2 * r + 0.244, 2 * r + 0.244);
    if (id !== 1) {
      const u = id % 2 ? 1.53 : -1.53;
      block(
        x - Math.cos(yaw) * u - Math.sin(yaw) * (r + 0.23),
        z + Math.sin(yaw) * u - Math.cos(yaw) * (r + 0.23),
        id < 4 ? 0.492 : 1.25,
        id < 4 ? 1.25 : 0.492,
      );
    }
    if (id < 2) block(Math.sign(x) * 5.577, z, 0.57, 3.81);
  }
  return lamplight(g.mount(group));
}
