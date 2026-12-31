import { panorama, uplands } from "./atlas-mountain.js";
import { places, mountain } from "./places.js";
import { trails, basins, grove } from "./garden-plan.js";
import { sections } from "./promenade-plan.js";
import { printAtlas, market } from "./guide.js";

// A pocket plan at six pixels/metre. Making the large print on a cold
// keystroke can stall WebKit for seconds. Until the atlas is opened, use
// the same survey points to draw a lightweight locator at this scale.
const colors = {
  cafe: "#d97959",
  library: "#498c7b",
  atelier: "#ba673f",
  forum: "#ae4f3f",
  ops: "#546b83",
  gallery: "#739697",
};
function roof(c, { x, z, id }) {
  const color = colors[id];
  c.fillStyle = "#2e4c4740";
  c.fillRect(x - 8, z - 6, 18, 14);
  c.lineWidth = 0.44;
  c.strokeStyle = "#394d43";
  c.fillStyle = color;
  c.fillRect(x - 9, z - 7, 18, 14);
  c.strokeRect(x - 9, z - 7, 18, 14);
  c.fillStyle = "#fff9d557";
  c.fillRect(x - 8.7, z - 6.7, 17.4, 6.7);
  c.lineWidth = 0.28;
  c.beginPath();
  for (let i = -8; i < 9; i += 2) {
    c.moveTo(x + i, z - 7);
    c.lineTo(x + i, z + 7);
  }
  c.moveTo(x - 9, z);
  c.lineTo(x + 9, z);
  c.stroke();
  c.fillStyle = "#fff2bd";
  c.fillRect(x - 2, z - Math.sign(z) * 7 - 1, 4, 2);
}
function plan(c) {
  c.fillStyle = "#c3d195";
  c.fillRect(-60, -30, 132, 60);
  c.fillStyle = "#6ea5a1";
  c.fillRect(-60, -30, 19, 60);
  for (const { outline } of basins) {
    c.beginPath();
    for (const [x, z] of outline) c.lineTo(x, z);
    c.fill();
  }
  c.lineJoin = c.lineCap = "round";
  for (const { points, cedar, width } of trails) {
    c.beginPath();
    for (const [x, z] of points) c.lineTo(x, z);
    c.lineWidth = width;
    c.strokeStyle = cedar ? "#ba744e" : "#ffefc7";
    c.stroke();
  }
  landmarks(c);
}
function landmarks(c) {
  c.fillStyle = "#f6d29c";
  c.beginPath();
  for (const [z, x] of sections) c.lineTo(x, z);
  for (const [z, , x] of sections.toReversed()) c.lineTo(x, z);
  c.fill();
  c.fillStyle = "#ac5c43";
  for (const { x, z } of market) c.fillRect(x - 1, z - 1, 2, 2);
  for (const [x, z, r, kind] of grove) {
    c.fillStyle = { green: "#547a50", pink: "#e38a80", red: "#ae553e" }[kind];
    c.beginPath();
    c.arc(x, z, r * 1.9, 0, Math.PI * 2);
    c.fill();
  }
  for (const hall of places) if (hall.z) roof(c, hall);
  c.fillStyle = "#488a77";
  c.fillRect(47, -14, 16, 28);
  c.fillStyle = "#b1dbbd";
  for (let z = -13; z < 14; z += 3) c.fillRect(48, z, 14, 2);
}
// Centre the crop on the chosen bend without ever panning past the
// edge of the sheet. The long climb won't fit in one wide preview.
let pocket;
function trailPreview(c, pin, point) {
  let source = printAtlas(false, true);
  if (!source) {
    if (!pocket) {
      pocket = document.createElement("canvas");
      panorama(pocket, true);
    }
    source = pocket;
  }
  const { width, height } = c.canvas;
  const dy = (uplands.width * height) / width;
  const top = Math.max(0, Math.min(uplands.height - dy, point.z - uplands.top - dy / 2));
  const scale = source.width / uplands.width;
  c.drawImage(source, 0, top * scale, source.width, dy * scale, 0, 0, width, height);
  pin.style.left = `${((point.x - uplands.left) * 100) / uplands.width}%`;
  pin.style.top = `${((point.z - uplands.top - top) * 100) / dy}%`;
}
export function chart(point) {
  const tile = document.createElement("div"),
    canvas = document.createElement("canvas"),
    pin = document.createElement("i");
  tile.className = "sp-tile";
  canvas.width = 792;
  canvas.height = 352;
  const c = canvas.getContext("2d");
  tile.append(canvas, pin);
  if (mountain.includes(point)) {
    trailPreview(c, pin, point);
    return tile;
  }
  const sheet = printAtlas(false);
  if (sheet?.width === 2640) c.drawImage(sheet, 0, 840 - (176 * 20) / 6, 2640, (352 * 20) / 6, 0, 0, 792, 352);
  else {
    c.translate(360, 176);
    c.scale(6, 6);
    plan(c);
  }
  pin.style.left = `${((point.x + 60) * 100) / 132}%`;
  pin.style.top = `${50 + (point.z * 600) / 352}%`;
  return tile;
}
