import { cast } from "./motion-cast.js";
import { props, scenes } from "./motion-scenery.js";

// Keep joined emoji and combining marks together. Prefer a nearby word
// break over cutting a word in half; long unbroken strings still fit.
function takeLine(chars, rows) {
  let count = Math.ceil(chars.length / rows);
  if (rows > 1) {
    const radius = Math.floor(count / 3);
    for (let d = 0; d <= radius; d++) {
      if (chars[count + d] === " ") {
        count += d;
        break;
      }
      if (chars[count - d] === " ") {
        count -= d;
        break;
      }
    }
  }
  return chars.splice(0, count).join("").trim();
}

function lettering(copy, ink) {
  // The same string goes onto the stage and the shared reel's review screen.
  // Keep user lettering in text nodes and color strictly in the RGB grammar.
  const color = /^#[\da-f]{6}$/i.test(ink) ? ink : "#fff1cc";
  const chars = Array.from(new Intl.Segmenter().segment(copy.trim()), (part) => part.segment);
  const rows = Math.max(1, Math.min(3, Math.ceil(chars.length / 22)));
  const size = [0, 42, 27, 18][rows];
  let parts = "";
  for (let i = 0; i < rows; i++) {
    const line = takeLine(chars, rows - i);
    const text = line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const fit = Array.from(line).length * size > 480 ? ' textLength="350" lengthAdjust="spacingAndGlyphs"' : "";
    const y = (i - (rows - 1) / 2) * size * 1.14 + size * 0.32;
    parts += `<text y="${y}"${fit}>${text}</text>`;
  }
  return `<g font-family="Georgia,serif" text-anchor="middle" font-size="${size}" font-weight="bold" fill="${color}" stroke="#17253b" stroke-width="${size * 0.1}" stroke-linejoin="round" paint-order="stroke">${parts}</g>`;
}
const type = { id: "text", label: "Title", w: 360, h: 70, static: true, svg: () => lettering("Title", "#fff1cc") };
const assets = [...cast, ...props, type];
export const asset = (id) => assets.find((entry) => entry.id === id);
export const scene = (id) => scenes.find((entry) => entry.id === id);
export const art = (object, t = 0) =>
  object.asset === "text" ? lettering(object.text, object.color) : asset(object.asset).svg(t);
