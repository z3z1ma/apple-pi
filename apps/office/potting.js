import * as T from "./graphics.js";
import { mesh, place } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { canvas } from "./library-craft.js";
import { lettering } from "./library-index.js";
import { commonNames, species, varieties } from "./germination.js";
import { specimen } from "./botany.js";
import { bench, planter } from "./potting-bench.js";

const ink = "#163e3b",
  paper = "#fff2d3",
  rust = "#963920";
const width = 512,
  height = 192;
function inscription(c) {
  c.fillStyle = ink;
  c.fillRect(0, 0, 1024, height);
  c.fillStyle = paper;
  c.textAlign = "center";
  c.font = "bold 125px Georgia,serif";
  c.fillText("Herbarium", 512, 137, 738);
  for (const side of [-1, 1]) {
    c.save();
    c.fillStyle = "#ffca72";
    c.translate(512 + side * 427, 95);
    for (let i = 0; i < 5; i++) {
      c.rotate(Math.PI * 0.4);
      c.beginPath();
      c.ellipse(0, -31, 11, 23, 0.032, 0, Math.PI * 2);
      c.fill();
    }
    c.beginPath();
    c.arc(0, 0, 6, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
}
function caption(c, slot, failed) {
  const { card, index, key } = slot;
  const name = commonNames[key];
  const placeNo = String(index + 1).padStart(2, "0");
  c.textAlign = "left";
  c.fillStyle = paper;
  c.fillRect(0, 0, width, height);
  c.fillStyle = ink;
  c.fillRect(0, 0, width, 49);
  c.fillStyle = paper;
  c.font = "bold 25px system-ui";
  c.fillText(`${placeNo}   /   ${card ? name : "HERBARIUM"}`, 19, 34, 293);
  c.textAlign = "right";
  c.fillStyle = "#ffd583";
  c.font = "bold 24px monospace";
  c.fillText(card ? `ED. ${card.ref.split("@").pop()}` : "SPECIMEN", 493, 34, 167);
  c.fillStyle = ink;
  c.textAlign = "left";
  if (card) {
    c.font = "bold 37px Georgia,serif";
    const lines = lettering(c, card.title, 472, 3);
    lines.forEach((line, i) => c.fillText(line, 19, 132 - (lines.length - 1) * 20 + i * 41, 472));
  } else {
    c.fillStyle = rust;
    c.font = "bold 39px Georgia,serif";
    c.fillText(name, 19, 117, 474);
    c.font = "24px system-ui";
    c.fillStyle = ink;
    c.fillText(failed ? "Idea labels unavailable" : "Explore the collection", 19, 157, 468);
  }
}
// One sheet for all benches. Two faces per plant, so a label read from the
// outer path points to the same edition as the label on the inner aisle.
function tickets(rows) {
  const { ctx, material, texture } = canvas(3 * width, (rows + 1) * height);
  inscription(ctx);
  function label(g, w, h, col, row, span = 1) {
    const face = new T.PlaneGeometry(w, h),
      uv = face.attributes.uv;
    for (let j = 0; j < 4; j++) {
      const u = col * width + 2 + uv.getX(j) * (span * width - 4);
      const v = row * height + 2 + (1 - uv.getY(j)) * (height - 4);
      uv.setXY(j, u / ctx.canvas.width, 1 - v / ctx.canvas.height);
    }
    mesh(g, face, material, 0, 0, 0.032);
  }
  function print(slot, failed) {
    ctx.save();
    ctx.translate(slot.col * width, slot.row * height);
    caption(ctx, slot, failed);
    ctx.restore();
  }
  return { label, print, texture };
}
function action(g, table, slot) {
  const { x, y, z, yaw } = table,
    offset = slot.col - 1;
  g.action({
    kind: "herbarium",
    id: `potting-${slot.index + 1}`,
    label: () => slot.card?.title || `Herbarium · ${commonNames[slot.key]}`,
    ref: () => slot.card?.ref,
    x: x + offset * Math.cos(yaw),
    // Keep the volume below the header’s sightline even when standing
    // against the bench. A tall box would steal close-range sign clicks.
    y: y + (offset ? 1.396 : 1.286),
    z: z - offset * Math.sin(yaw),
    yaw,
    w: 0.964,
    h: offset ? 1.135 : 0.93,
    d: 1.135,
  });
}
function install(g, sites, sheet) {
  const frame = place(g.group, 0, 0, 0),
    foliage = place(frame, 0, 0, 0),
    slots = [];
  sites.forEach((table, i) => {
    const { x, y, z, yaw } = table;
    const stand = place(frame, x, y, z, yaw),
      grow = place(foliage, x, y, z, yaw);
    g.block(x, z, 3.2, 1.15, yaw, y + 2.25);
    g.ao(x, z, 2.17, 4.14, y + 0.004);
    g.action({
      kind: "herbarium",
      id: `herbarium-${i + 1}`,
      label: "Open the Herbarium",
      x,
      y: y + 2.048,
      z,
      yaw,
      w: 1.438,
      h: 0.394,
      d: 1.135,
    });
    bench(stand, i, (sign) => sheet.label(sign, 1.338, 0.248, 0, 0, 2));
    for (let col = 0; col < 3; col++) {
      const bed = place(stand, col - 1, 0, 0);
      const slot = { root: place(grow, col - 1, 1.25, 0), col, row: i + 1, index: slots.length };
      planter(bed, slot.index, (tag) => sheet.label(tag, 0.895, 0.335, col, i + 1));
      slots.push(slot);
      action(g, table, slot);
    }
  });
  batch(frame);
  return { slots, foliage };
}
// Keep an idea on its bench across edits and reordering. Only the newest
// edition for each idea gets a pot; its history remains in the Herbarium.
function editions(rows, limit) {
  const ideas = new Map();
  for (const card of rows) {
    if (card.subtitle?.startsWith("Earlier")) continue;
    const slug = card.ref.split("@")[0];
    if (!ideas.has(slug)) ideas.set(slug, card);
    if (ideas.size === limit) break;
  }
  return ideas;
}
function arrange(slots, ideas) {
  const empty = [];
  for (const slot of slots) {
    if (ideas.has(slot.slug)) {
      slot.card = ideas.get(slot.slug);
      ideas.delete(slot.slug);
    } else empty.push(slot);
  }
  const incoming = ideas.entries();
  for (const slot of empty) [slot.slug, slot.card] = incoming.next().value ?? [];
}
// Batch plants independently of the woodwork: a new edition can change
// the lettering without rebuilding any plants. Keep the source meshes in
// their groups; only merged batches directly under foliage own their geometry.
function cuttings(foliage, slots) {
  const plants = new Map();
  return () => {
    const keys = slots.map((slot) => (slot.card ? species(slot.card) : varieties[slot.index % varieties.length]));
    if (slots.every((slot) => keys[slot.index] === slot.key)) return;
    for (const child of foliage.children.filter((node) => node.isMesh)) {
      child.removeFromParent();
      child.geometry.dispose();
    }
    for (const slot of slots) {
      const key = keys[slot.index];
      if (!plants.has(key)) plants.set(key, specimen(new T.Group(), key, 0.676));
      slot.root.clear().add(plants.get(key).clone());
      slot.key = key;
    }
    batch(foliage);
  };
}
export function potting(g, sites) {
  const sheet = tickets(sites.length),
    { slots, foliage } = install(g, sites, sheet),
    grow = cuttings(foliage, slots);
  let previous, offline;
  const empty = [];
  function update({ data }) {
    const failed = data?.errors?.ideas,
      rows = data?.ideas ?? empty;
    if (rows === previous && failed === offline) return;
    previous = rows;
    offline = failed;
    arrange(slots, editions(failed ? empty : rows, slots.length));
    grow();
    for (const slot of slots) sheet.print(slot, failed);
    sheet.texture.needsUpdate = true;
  }
  update({});
  return update;
}
