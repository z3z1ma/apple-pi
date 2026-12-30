import { T, mergeGeometries } from "./graphics.js";
import { roads, roadPoint } from "./terrain.js";

const lamplight = new T.Color(0xffb044).multiplyScalar(3.8),
  chalk = 0xffefc8,
  gold = 0xffbe45,
  wood = 0x864029,
  ink = 0x28303f,
  sea = 0x107684,
  poppy = 0xd94627;

// Paint the little models once. Each kind, across all friendly islands, costs one draw.
function model(draw) {
  const parts = [];
  function put(shape, c, x, y, z) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    g.deleteAttribute("uv");
    g.computeBoundingBox();
    const { min, max } = g.boundingBox,
      p = g.attributes.position,
      colors = [];
    const paint = new T.Color(c);
    for (let i = 0; i < p.count; i++) {
      const k = 0.66 + (0.36 * (p.getY(i) - min.y)) / (max.y - min.y);
      colors.push(paint.r * k, paint.g * k, paint.b * k);
    }
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    parts.push(g.translate(x, y, z));
  }
  const box = (c, x, y, z, w, h, d, pitch = 0) => put(new T.BoxGeometry(w, h, d).rotateX(pitch), c, x, y, z);
  const round = (c, x, y, z, a, b, h, roll = 0) => put(new T.CylinderGeometry(b, a, h, 8).rotateZ(roll), c, x, y, z);
  const bud = (c, x, y, z, r) => put(new T.IcosahedronGeometry(r), c, x, y, z);
  draw({ box, round, bud, put });
  return mergeGeometries(parts);
}

function orchard({ box, bud }) {
  for (const z of [0.64, 0.88]) {
    box(wood, 0, 0.063, z, 1.28, 0.11, 0.22);
    for (let j = -3; j <= 3; j++) {
      const x = j * 0.17;
      bud(j % 2 ? 0x86af36 : 0x448239, x, 0.16, z, 0.13);
      bud(z > 0.8 ? 0xff922e : 0xffce4b, x + 0.02, 0.25, z, 0.074);
    }
  }
}

function facade({ box }, tall) {
  const c = tall ? sea : poppy;
  box(wood, 0, 0.29, 0.466, 0.31, 0.52, 0.06);
  box(ink, 0, 0.26, 0.5, 0.22, 0.47, 0.036);
  box(gold, 0, 0.41, 0.523, 0.12, 0.1, 0.02);
  for (const side of [-1, 1]) {
    const x = side * 0.397;
    box(sea, x, 0.363, 0.47, 0.27, 0.25, 0.038);
    box(ink, x, 0.366, 0.49, 0.145, 0.24, 0.032);
    box(chalk, x, 0.224, 0.51, 0.31, 0.056, 0.092);
    if (tall) {
      box(ink, x, 0.875, 0.47, 0.19, 0.26, 0.055);
      box(lamplight, x, 0.883, 0.51, 0.092, 0.17, 0.03);
    }
  }
  // Scalloped canvas over the shop; the upper storey looks out over it.
  for (let j = -3; j <= 3; j++) {
    const dye = j % 2 ? c : chalk;
    box(dye, j * 0.145, 0.59, 0.637, 0.145, 0.048, 0.385, 0.38);
    box(dye, j * 0.145, 0.48, 0.805, 0.145, 0.076, 0.037);
  }
}

function shutters({ box, bud }, style) {
  for (const s of [-1, 1]) {
    const x = s * 0.27;
    box(sea, x, 0.39, -0.47, 0.314, 0.263, 0.038);
    box(ink, x, 0.39, -0.49, 0.168, 0.26, 0.026);
    box(lamplight, x, 0.404, -0.507, 0.084, 0.156, 0.019);
    box(wood, x, 0.241, -0.517, 0.334, 0.082, 0.142);
    if (style === 2) {
      for (const i of [-1, 0, 1]) bud(i ? 0x628c28 : 0xeb4b37, x + 0.109 * i, 0.32, -0.566, 0.087);
    }
    for (const z of [-0.21, 0.21]) {
      box(ink, s * 0.614, 0.391, z, 0.025, 0.248, 0.174);
      box(lamplight, s * 0.629, 0.407, z, 0.017, 0.142, 0.096);
    }
    if (style === 1) {
      box(wood, s * 0.62, 0.716, 0, 0.11, 0.056, 0.636);
      box(sea, s * 0.619, 0.847, 0, 0.026, 0.196, 0.302);
      box(ink, s * 0.631, 0.845, 0, 0.019, 0.166, 0.138);
    }
  }
}

function cottage(kit, style) {
  const { box, round } = kit;
  const tall = style === 1,
    h = tall ? 1.1 : 0.74,
    tiles = tall ? sea : poppy;
  box(wood, 0, 0.08, 0, 1.31, 0.17, 1.02);
  box(style === 2 ? 0xffcf81 : chalk, 0, h / 2 + 0.06, 0, 1.22, h - 0.08, 0.94);
  roof(kit, tall, h, tiles);
  box(chalk, 0.388, h + 0.35, -0.14, 0.18, 0.526, 0.2);
  box(wood, 0.388, h + 0.611, -0.14, 0.224, 0.082, 0.24);
  box(ink, 0.388, h + 0.656, -0.14, 0.131, 0.013, 0.141);
  shutters(kit, style);
  if (style === 2) orchard(kit);
  else facade(kit, tall);
  round(0xb95230, -0.56, 0.12, 0.564, 0.085, 0.121, 0.2);
  round(0x478140, -0.56, 0.275, 0.564, 0.13, 0.044, 0.25);
}

function porter(kit, cart) {
  const { box, round, bud } = kit;
  for (const s of [-1, 1]) {
    box(ink, s * 0.044, 0.075, s * 0.029, 0.058, 0.14, 0.085);
    box(chalk, s * 0.096, 0.216, 0.022, 0.052, 0.13, 0.072);
  }
  round(cart ? sea : poppy, 0, 0.191, 0, 0.112, 0.074, 0.192);
  round(gold, 0, 0.215, 0, 0.095, 0.091, 0.029);
  bud(0xfdb377, 0, 0.332, 0, 0.091);
  round(wood, 0, 0.343, -0.028, 0.086, 0.093, 0.073);
  round(gold, 0, 0.399, 0, 0.15, 0.145, 0.02);
  round(chalk, 0, 0.438, 0, 0.096, 0.067, 0.068);
  if (!cart) return;
  for (const s of [-1, 1]) {
    box(wood, s * 0.114, 0.18, -0.266, 0.032, 0.037, 0.57);
    round(ink, s * 0.21, 0.124, -0.485, 0.124, 0.124, 0.048, Math.PI / 2);
    round(gold, s * 0.234, 0.124, -0.485, 0.065, 0.065, 0.022, Math.PI / 2);
  }
  box(wood, 0, 0.2, -0.484, 0.406, 0.13, 0.508);
  box(gold, 0, 0.26, -0.484, 0.43, 0.035, 0.537);
  for (const i of [-1, 0, 1])
    for (const j of [-1, 0, 1]) bud(i ? 0xff9137 : 0x91c53b, 0.126 * i, 0.318, -0.484 + j * 0.144, 0.091);
}

function roof({ box, put }, tall, h, tiles) {
  box(wood, 0, h, 0, 1.4, 0.09, 1.1);
  for (let j = 0; j < 4; j++) {
    const y = h + 0.065 + j * 0.094,
      w = 0.727 - j * 0.095,
      d = 0.596 - j * 0.128;
    const profile = new T.CylinderGeometry(1, 1, 0.108, 4, 1, false, Math.PI / 4);
    const p = profile.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const top = p.getY(i) > 0;
      p.setX(i, p.getX(i) * Math.SQRT2 * (top ? w - 0.12 : w));
      p.setZ(i, p.getZ(i) * Math.SQRT2 * (top ? d - 0.16 : d));
    }
    const shape = profile.toNonIndexed();
    shape.computeVertexNormals();
    put(shape, j % 2 ? tiles : tall ? 0x178994 : 0xe7562d, 0, y, 0);
  }
  box(tall ? gold : 0xff924e, 0, h + 0.45, 0, 0.844, 0.092, 0.124);
}

function street(site, path, d, offset = 0) {
  const [x, , z] = roadPoint(site, path, d);
  const [u, , v] = roadPoint(site, path, d + 0.05);
  const turn = Math.atan2(u - x, v - z);
  return { x: x + site.x + Math.cos(turn) * offset, z: z + site.z - Math.sin(turn) * offset, turn };
}

function open(lot, buildings, margin) {
  return buildings.every((b) => Math.hypot(b.x - lot.x, b.z - lot.z) > b.r + margin);
}

// Stop short of buildings and cliffs. Re-evaluate routes only when the town changes.
function route(site, path, buildings, seed) {
  let start = 0,
    lo = 0,
    hi = 0;
  for (let d = 0; d < 0.78 * site.r; d += 0.2) {
    if (!open(street(site, path, d), buildings, 0.93)) start = d + 0.2;
    if (d - start > hi - lo) {
      lo = start;
      hi = d;
    }
  }
  return { site, path, lo, hi, seed };
}

function settlement(site, buildings, homes, trips) {
  const capital = site.id === 0;
  const paths = roads(site);
  paths.forEach((path, i) => {
    const seed = i + site.id;
    const road = route(site, path, buildings, seed);
    if (road.hi - road.lo > 1.4) trips.push(road);
    if (capital ? i === 1 : seed % 3 !== 0) return;
    const side = seed % 2 ? -1 : 1;
    const edge = 0.77 * site.r - 1;
    function place(d, sign, style) {
      const p = street(site, path, d, sign * (1.15 + path.width * 0.47));
      if (!open(p, buildings, 1.15) || Math.hypot(p.x - site.x, p.z - site.z) > site.r * 0.81 - 0.92) return;
      homes.push({ ...p, turn: p.turn - (sign * Math.PI) / 2, style });
    }
    const style = capital ? seed : site.id;
    place(edge, side, style % 3);
    place(edge - 0.65, -side, (style + 1) % 3);
    if (capital && i !== 2) place(edge - 1.85, side, (seed + 2) % 3);
  });
}

function batches(api) {
  const material = new T.MeshLambertMaterial({ vertexColors: true });
  const capacity = api.game.islands.reduce((n, site) => n + roads(site).length, 0);
  function layer(draw) {
    const mesh = new T.InstancedMesh(model(draw), material, capacity);
    mesh.receiveShadow = mesh.castShadow = true;
    mesh.count = 0;
    api.scene.add(mesh);
    return mesh;
  }
  const homes = [0, 1, 2].map((style) => layer((kit) => cottage(kit, style)));
  const people = [false, true].map((cart) => layer((kit) => porter(kit, cart)));
  return { homes, people };
}

function finish(mesh) {
  mesh.visible = mesh.count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

function layout(game, buildings, homes) {
  const lots = [],
    trips = [];
  for (const site of game.islands)
    if (site.owner === 1)
      settlement(
        site,
        buildings.filter((e) => e.island === site.id),
        lots,
        trips,
      );
  for (const mesh of homes) mesh.count = 0;
  for (const { x, z, turn, style } of lots) {
    const mesh = homes[style];
    mesh.setMatrixAt(mesh.count++, new T.Matrix4().makeRotationY(turn).setPosition(x, 0, z));
  }
  homes.forEach(finish);
  return { lots, trips };
}

function commute({ site, path, lo, hi, seed }, t, people) {
  const span = hi - lo,
    cart = seed % 3 !== 1 && span > 3;
  const mesh = people[+cart];
  const phase = (t * (cart ? 0.72 : 0.92) + seed * 3.173) % (span * 2 + 1.6);
  const returning = phase > span + 0.8;
  const leg = returning ? phase - span - 0.8 : phase;
  const d = returning ? hi - Math.min(span, leg) : lo + Math.min(span, leg);
  const facing = (+returning + T.MathUtils.smoothstep(leg, span, span + 0.8)) * Math.PI;
  const { x, z, turn } = street(site, path, d, 0.08);
  const step = leg < span ? Math.sin(t * 10 + seed) : 0;
  const pose = new T.Matrix4().makeRotationY(turn + facing).setPosition(x, 0.019 * Math.abs(step), z);
  mesh.setMatrixAt(mesh.count++, pose);
}

// Structures are immobile. Moving fleets and changes to construction progress
// must not invalidate the streets. Ownership can change without a new building.
function changed(game, owners, buildings) {
  if (game.islands.some((site, i) => site.owner !== owners[i])) return true;
  let i = 0;
  for (const e of game.entities) if (!e.ship && e !== buildings[i++]) return true;
  return i !== buildings.length;
}

export function village(api) {
  const { homes, people } = batches(api);
  let owners = [],
    buildings = [],
    trips = [];
  return (t) => {
    const { game } = api;
    if (changed(game, owners, buildings)) {
      owners = game.islands.map((site) => site.owner);
      buildings = game.entities.filter((e) => !e.ship);
      const town = layout(game, buildings, homes);
      trips = town.trips;
      api.lanterns = town.lots;
    }
    // During placement leave only real obstacles on the ground.
    for (const m of homes) m.visible = m.count > 0 && !api.defs?.[api.mode];
    for (const m of people) m.count = 0;
    for (const trip of trips) commute(trip, t, people);
    people.forEach(finish);
  };
}
