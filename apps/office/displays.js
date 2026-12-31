import { drawProof } from "./gallery-prints.js";
import * as T from "./graphics.js";
import { titles } from "./places.js";

const surfaces = {
  atelier: [8.2, 1.56, -3.58, 2.4, 1.4, -Math.PI / 2],
  ops: [4.79, 1.47, 4.15, 2.4, 1.4, Math.PI / 2],
  library: [-4.75, 0.78, 3.92, 2.65, 1.35],
  forum: [0, 0.765, -3.6, 3.72, 1.37],
  gallery: [5.68, 0.9, 3.8, 2.36, 1.26],
  cafe: [-5.5, 0.77, 4, 3.6, 1.3],
};
function board(group, w, h, x, y, z, yaw, transparent = false) {
  const c = document.createElement("canvas");
  c.width = 896;
  c.height = Math.round(Math.min(1400, (896 * h) / w));
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({ map, transparent, depthWrite: !transparent }),
  );
  if (yaw === undefined) mesh.rotation.x = -Math.PI / 2;
  else mesh.rotation.y = yaw;
  mesh.position.set(x, y, z);
  group.add(mesh);
  return { ctx: c.getContext("2d"), mesh, map };
}
function trim(ctx, text, n) {
  const s = String(text).replace(/\s+/g, " ").slice(0, 200);
  if (ctx.measureText(s).width <= n) return s;
  let k = Math.floor((s.length * n) / ctx.measureText(s).width);
  while (k > 0 && ctx.measureText(s.slice(0, k) + "…").width > n) k--;
  return s.slice(0, k) + "…";
}
function write(ctx, text, x, y, max, font, color) {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.fillText(trim(ctx, text, max), x, y);
}
function illuminate(ctx, name, rows, failed) {
  const h = ctx.canvas.height;
  const sky = ctx.createLinearGradient(0, 0, 896, h);
  sky.addColorStop(0, "#102333");
  sky.addColorStop(1, "#254a4d");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 896, h);
  ctx.fillStyle = "#ffa87c";
  ctx.fillRect(36, 37, 12, 38);
  write(ctx, name, 72, 74, 696, "600 46px system-ui", "#fff4de");
  write(ctx, failed ? "—" : rows.length, 782, 73, 84, "32px monospace", "#90e6c9");
  const max = Math.max(1, Math.floor((h - 107) / 71));
  if (!rows.length)
    write(ctx, failed ? "Read unavailable" : "No current records", 40, 162, 780, "30px system-ui", "#bcd3d0");
  rows.slice(0, max).forEach((r, i) => {
    const y = 112 + i * 71;
    ctx.fillStyle = "#d3efef29";
    ctx.fillRect(38, y, 820, 1);
    write(ctx, r.title, 42, y + 46, 535, "500 31px system-ui", "#fff6e1");
    write(ctx, r.subtitle ?? "", 610, y + 46, 245, "24px system-ui", "#b3d7ce");
  });
}
export function screen(kit, spec) {
  const { w, h, x, y, z, yaw = 0, kind } = spec;
  const { ctx, map, mesh } = board(kit.group, w, h, x, y, z, yaw);
  kit.action({ frontOnly: true, ...spec, d: 0.12, point: { width: w, height: h } });
  let previous;
  function refresh(data) {
    const rows = data[kind] ?? [];
    const failed = data.errors?.[kind];
    const key = JSON.stringify([
      failed,
      rows.length,
      rows.slice(0, 18).map((r) => [r.title, r.subtitle, r.capacity, r.cost, r.state]),
    ]);
    if (previous === key) return;
    previous = key;
    if (spec.paint) spec.paint(ctx, rows, failed);
    else illuminate(ctx, titles[kind] ?? kind, rows, failed);
    map.needsUpdate = true;
  }
  refresh({});
  return { mesh, refresh };
}
function sheet(ctx, card, i, h) {
  const col = i % 3,
    row = Math.floor(i / 3);
  const y = row * h * 0.48;
  ctx.save();
  ctx.translate(158 + col * 291, y + h * 0.26);
  ctx.rotate(Math.sin(6 * i + 2) * 0.036);
  const a = h * 0.21;
  ctx.fillStyle = "#10182055";
  ctx.fillRect(-132, -a + 5, 273, a * 2);
  ctx.fillStyle = ["#fff1d4", "#c4e1dc", "#fcd1af"][i % 3];
  ctx.fillRect(-136, -a, 272, a * 2);
  ctx.fillStyle = "#ab573f";
  ctx.beginPath();
  ctx.arc(0, -a + 9, 6, 0, 7);
  ctx.fill();
  if (card.kind === "print") {
    ctx.save();
    ctx.translate(132 - a * 1.5, -a);
    ctx.scale(a / 320, a / 320);
    drawProof(ctx, card.ref);
    ctx.restore();
  }
  write(ctx, card.kind.toUpperCase(), -119, -a + 32, 232, "bold 15px monospace", "#a24d39");
  write(ctx, card.title, -119, -a + 62, 239, "bold 21px system-ui", "#203239");
  if (a > 46) write(ctx, card.note || card.subtitle || "", -119, -a + 90, 236, "16px system-ui", "#355662");
  ctx.restore();
}
// Resolve the physical sheet, not just the board. Read the current pin again
// on click: another window may have changed the arrangement since hover.
function paperPicker(mesh, zone, getPins) {
  const caster = new T.Raycaster();
  return (ray) => {
    caster.ray.copy(ray);
    const uv = caster.intersectObject(mesh, false)[0]?.uv;
    if (!uv) return;
    const col = Math.floor(uv.x * 3),
      row = Math.floor((1 - uv.y) * 2);
    if (col > 2 || row > 1) return;
    return getPins(zone)[row * 3 + col];
  };
}
export function pinboard(kit, getPins) {
  const spec = surfaces[kit.zone];
  if (!spec) return () => {};
  const [x, y, z, w, h, yaw] = spec;
  const { ctx, map, mesh } = board(kit.group, w, h, x, y + 0.006, z, yaw, true);
  const flat = yaw === undefined;
  kit.action({
    kind: "table",
    id: "pins",
    paperAt: paperPicker(mesh, kit.zone, getPins),
    label: "Browse shared collection",
    x,
    y,
    z,
    w: kit.zone === "forum" ? 5.52 : w,
    h: flat ? 0.12 : h,
    d: kit.zone === "forum" ? 1.66 : flat ? h : 0.14,
    yaw: yaw ?? 0,
  });
  let key;
  return () => {
    const rows = getPins(kit.zone).slice(0, 6);
    const signature = JSON.stringify(rows.map((r) => [r.ref, r.note, r.title]));
    if (key === signature) return;
    key = signature;
    const height = ctx.canvas.height;
    ctx.clearRect(0, 0, 896, height);
    if (!rows.length) rows.push({ kind: "Collection", title: "Pin something here", subtitle: "Open your bag" });
    rows.forEach((card, i) => sheet(ctx, card, i, height));
    map.needsUpdate = true;
  };
}
