import "./chalk-trace-art.css";
import { sketch } from "./chalk-trace-art-sketch.js";

const glyphs = {
  trace: "M2 8 12 3l10 5-10 5z M2 12l10 5 10-5M2 16l10 5 10-5",
  peel: "M4 3h16v10q-1 7-9 8H4Z M11 21q4-3 1-8 6 1 8-3",
  overlay: "M3 7h14v14H3zM7 7V3h14v14h-4M7 11v6h6",
  compare: "M12 2v20M8 5H3v14h5M16 5h5v14h-5",
  fork: "M12 21v-4C12 9 5 13 5 4M2 7l3-3 3 3M12 17C12 9 19 13 19 4M16 7l3-3 3 3",
};
export function traceMark(id, size = 40) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "ct-art-mark");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", glyphs[id]);
  svg.append(path);
  return svg;
}

export function traceGuide(kind = "empty") {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 540;
  canvas.setAttribute("aria-hidden", "true");
  sketch(canvas.getContext("2d"));
  if (kind === "mini") return canvas;
  const guide = document.createElement("div");
  guide.className = "ct-art-guide";
  const caption = document.createElement("p");
  caption.textContent = "Start a sheet to draw on a private copy of your draft. Bring back only the changes you like.";
  guide.append(canvas, caption);
  return guide;
}
