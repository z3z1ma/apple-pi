import * as T from "./graphics.js";
import { panel } from "./forum-art.js";
import { part, brass, dark, wood, linen } from "./forum-craft.js";

const wine = 0x943e36;

function cover(c) {
  c.fillStyle = "#943e36";
  c.fillRect(0, 0, 768, 560);
  c.strokeStyle = "#edbe70";
  c.lineWidth = 4;
  c.strokeRect(14, 14, 740, 532);
  c.lineWidth = 1;
  c.strokeRect(23, 23, 722, 514);
  // Six speech marks around a common centre, like the petals of a seal.
  c.save();
  c.translate(384, 178);
  c.fillStyle = "#edbe70";
  for (let i = 0; i < 6; i++) {
    c.rotate(Math.PI / 3);
    c.beginPath();
    c.arc(0, -79, 32, 2.27, 1.58);
    c.lineTo(-8, -24);
    c.fill();
  }
  c.restore();
  c.fillStyle = "#fff8ea";
  c.font = "bold 118px Georgia,serif";
  c.textAlign = "center";
  c.fillText("Roundtable", 384, 404, 672);
  c.fillStyle = "#edbe70";
  c.font = "bold 34px system-ui";
  c.fillText("F  O  R  U  M", 384, 491);
}

// A brass flip pad facing the aisle. Keep its spine and feet outside
// the six pinned sheets and its cover above the collection hit box.
export function roundtablePad(k) {
  const x = 2.36,
    z = -3.54,
    yaw = -0.47;
  const stand = part(k.root, x, 0.76, z, yaw);
  k.shadow(stand, 0, 0, 0, 0.96, 0.74);
  k.slab(stand, dark, 0, 0.018, 0, 0.738, 0.036, 0.44, 0.066);
  k.slab(stand, brass, 0, 0.04, 0, 0.721, 0.009, 0.42, 0.055);
  k.slab(stand, wood, 0, 0.056, 0, 0.72, 0.024, 0.419, 0.055);
  for (const side of [-1, 1]) k.rod(stand, brass, [0.265 * side, 0.064, -0.165], [0.265 * side, 0.565, -0.087], 0.016);
  const book = part(stand, 0, 0.349, 0);
  book.rotation.x = -0.31;
  k.box(book, dark, 0, 0, -0.04, 0.789, 0.584, 0.032, 0.009);
  k.box(book, linen, 0, 0, 0.008, 0.774, 0.566, 0.064);
  k.box(book, wine, 0, 0, 0.05, 0.79, 0.582, 0.02, 0.009);
  panel(book, 0, 0, 0.061, 0.768, 0.56, cover, null, 768, 560);
  for (const side of [-1, 1]) {
    for (let i = -1; i <= 1; i++) {
      const ring = k.shape(
        book,
        brass,
        side * 0.26 + i * 0.041,
        0.279,
        0.004,
        new T.TorusGeometry(0.066, 0.008, 6, 18),
      );
      ring.rotation.y = Math.PI / 2;
    }
  }
  k.block(x, z, 0.8, 0.334, yaw, 1.44);
  k.action({
    id: "roundtable",
    kind: "roundtable",
    label: "Roundtable",
    x,
    y: 1.13,
    z,
    yaw,
    w: 0.8,
    h: 0.616,
    d: 0.334,
  });
}
