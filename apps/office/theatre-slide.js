import "./theatre-slide.css";
import { el } from "./theatre-ui.js";
import { localId, album } from "./workspace.js";
import { plate } from "./theatre-slide-art.js";
import { draw, label, story } from "./theatre-slide-type.js";

export const themes = [
  { id: "folio", name: "Folio", background: "#f5edd8", ink: "#202e29", accent: "#d44724" },
  { id: "eclipse", name: "Eclipse", background: "#111322", ink: "#f8f9ea", accent: "#d4fa61" },
  { id: "tide", name: "Tide", background: "#0931a1", ink: "#fffbe8", accent: "#7fdbff" },
  { id: "orchard", name: "Orchard", background: "#f8d7cb", ink: "#58152e", accent: "#b7214a" },
];
export const layouts = [
  { id: "auto", name: "Auto" },
  { id: "title", name: "Title" },
  { id: "chapter", name: "Chapter" },
  { id: "quote", name: "Quote" },
  { id: "split", name: "Split" },
  { id: "photo", name: "Photo" },
];
const photoIds = new WeakMap();
export function photoId(photo) {
  if (!photoIds.has(photo)) photoIds.set(photo, `photo:${localId()}`);
  return photoIds.get(photo);
}

const positions = {
  title: { figure: [900, 0, 700, 900], copy: [90, 143, 730, 614] },
  split: { figure: [72, 72, 576, 756], copy: [730, 145, 792, 610] },
  photo: { figure: [68, 72, 848, 756], copy: [980, 145, 552, 610] },
  essay: { figure: [1370, 0, 230, 900], copy: [92, 145, 1195, 610] },
  chapter: { figure: [0, 0, 1600, 256], copy: [480, 296, 1040, 484] },
  quote: { copy: [137, 215, 1326, 530] },
};
const pad = (n) => String(n).padStart(2, "0");
function arrangement(slide, index) {
  if (Object.hasOwn(positions, slide.layout)) return slide.layout;
  if (slide.photo) return "photo";
  if (!index) return "title";
  if (!slide.body?.trim()) return "chapter";
  if (slide.body.length > 220) return "essay";
  return index % 2 ? "split" : "title";
}

function placement(layout, photo) {
  if (!photo) return positions[layout];
  if (layout === "quote") return { figure: [75, 160, 460, 580], copy: [605, 215, 915, 530] };
  if (layout !== "photo") return positions[layout];
  // Fit the entire exposure. A portrait leaves more room for a caption,
  // while a panoramic photograph gets the wider mat.
  const width = Math.max(505, Math.min(955, (photo.width / photo.height) * 756));
  return { figure: [68, 72, width, 756], copy: [132 + width, 145, 1400 - width, 610] };
}

function photoCopy(source, thumb) {
  const canvas = el("canvas", "th-slide-art");
  const scale = Math.min(1, (thumb ? 400 : 2400) / Math.max(source.width, source.height));
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  canvas.style.objectFit = "contain";
  return canvas;
}
function picture(frame, rect, theme, photo, thumb) {
  const image = photo ? photoCopy(photo, thumb) : el("img", "th-slide-art");
  if (!photo) {
    image.alt = "";
    image.src = plate(theme.id);
  }
  const [x, y, w, h] = rect;
  Object.assign(image.style, { left: `${x / 16}%`, top: `${y / 9}%`, width: `${w / 16}%`, height: `${h / 9}%` });
  frame.append(image);
}

// The small printer's device belongs to the theme, never to the source.
const stamps = {
  folio: "M0-20L6-7L18-11L12 0L18 11L6 7L0 20L-6 7L-18 11L-12 0L-18-11L-6-7Z",
  eclipse: "M0-23Q1-1 23 0Q1 1 0 23Q-1 1-23 0Q-1-1 0-23Z",
  tide: "M-20 0Q-9-14 0-5Q9 3 20-11V0Q9 14 0 5Q-9-3-20 11Z",
  orchard: "M0-3C-24-36-33 2-7 0C-36 12-5 35 0 6C5 35 36 12 7 0C33 2 24-36 0-3Z",
};
function runningHead(root, theme, box, deck, page) {
  const [x, , width] = box;
  draw(root, "path", { d: stamps[theme.id], transform: `translate(${x + 20} 85)`, fill: theme.accent });
  label(root, deck.title || "", x + 64, 93, width - 207, 23);
  label(root, `${page} / ${pad(deck.slides?.length || 1)}`, x + width - 105, 93, 116);
}
function foot(root, theme, box, source) {
  const [x, , width] = box;
  draw(root, "path", { d: `M${x} 814h${width}`, opacity: 0.35, stroke: theme.ink, "stroke-width": 2 });
  draw(root, "path", { d: `M${x} 814h84`, stroke: theme.accent, "stroke-width": 8 });
  if (source && !source.local) label(root, `${source.kind}  ·  ${source.title}`, x, 858, width, 21);
}
function opening(root, theme, layout, box, deck, page) {
  if (layout === "chapter") {
    const number = draw(root, "text", { x: 256, y: 617, "text-anchor": "middle", fill: theme.accent });
    number.style.font = "italic 256px Georgia,serif";
    number.textContent = page;
    label(root, deck.title || "", 80, 823, 355, 22);
    return;
  }
  runningHead(root, theme, box, deck, page);
  if (layout === "quote") {
    const quote = draw(root, "text", { x: box[0] + box[2] / 2, y: 305, "text-anchor": "middle", fill: theme.accent });
    quote.style.font = "bold 225px Georgia,serif";
    quote.textContent = "“";
  }
}

function content(slide, deck, index) {
  const body = slide.body?.trim() || "";
  const fallback = !body && !index && !slide.photo ? deck.title : "";
  return { title: slide.title?.trim() || fallback || "", body };
}

function localPhoto(id) {
  // Only resolve an ID that was issued for this exact album item.
  if (!id) return;
  return album.find((item) => !item.deleted && photoIds.get(item) === id)?.canvas;
}

export function hasPhoto(id) {
  return Boolean(localPhoto(id));
}

export function renderSlide(slide, { deck, index = 0, thumb = false }) {
  const theme = themes.find((t) => t.id === deck.theme) ?? themes[0];
  const layout = arrangement(slide, index);
  const photo = localPhoto(slide.photo);
  const { figure, copy } = placement(layout, photo);
  const frame = el("div", `th-slide th-slide-as-${layout}`);
  frame.style.backgroundColor = theme.background;
  frame.setAttribute("role", "img");
  const { title, body } = content(slide, deck, index);
  frame.setAttribute(
    "aria-label",
    [`Slide ${index + 1}`, title, body, photo ? "Photograph" : ""].filter(Boolean).join(". "),
  );
  if (photo && !title && !body) {
    picture(frame, [0, 0, 1600, 900], theme, photo, thumb);
    return frame;
  }
  if (figure) picture(frame, figure, theme, photo, thumb);
  const root = draw(frame, "svg", { viewBox: "0 0 1600 900", fill: theme.ink, "aria-hidden": true });
  opening(root, theme, layout, copy, deck, pad(index + 1));
  story(root, theme.id, copy, title, body, layout === "quote");
  foot(root, theme, copy, slide.source);
  return frame;
}
