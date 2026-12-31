import { cuts, inks } from "./press-art.js";

export const limit = (n, max, min = 0) => Math.max(min, Math.min(max, Math.round(n)));
const letter = (text, y, w, h, font = "slab", ink = 0, x = 450, angle = 0) => ({
  kind: "text",
  text,
  x,
  y,
  w,
  h,
  font,
  ink,
  angle,
  align: "center",
});
function cut(id, y, w, ink = 0, x = 450, angle = 0) {
  const h = Math.round(w / cuts.find((c) => c.id === id).ratio);
  return { kind: "cut", cut: id, x, y, w, h, angle, ink };
}
export function blockName(block) {
  if (block.kind === "text") return block.text.trim().replace(/\s+/g, " ") || "Empty type";
  if (block.kind === "photo") return block.title || "Photograph";
  return cuts.find((c) => c.id === block.cut).label;
}
export const titleOf = (doc) =>
  blockName(doc.blocks.find((b) => b.kind === "text" && b.text.trim()) ?? doc.blocks[0]).slice(0, 86);
function edition(paper, colors, ...blocks) {
  return { paper, inks: colors, blocks, dx: 2, dy: 1 };
}
const coast = () =>
  edition(
    "shell",
    ["#133f45", "#c33f24"],
    letter("SOUTH SHORE", 183, 774, 142),
    letter("S A L T W O R K S    •    N º   0 1", 71, 516, 31, "mono", 1),
    cut("star", 72, 36, 1, 103),
    cut("star", 72, 36, 1, 797),
    cut("lighthouse", 531, 796),
    letter("Keep a light", 866, 754, 152, "italic", 1),
    letter("IN THE WINDOW", 1005, 716, 102, "grotesk"),
    letter("L E T T E R P R E S S     /     B Y   T H E   S E A", 1122, 708, 31, "mono", 1),
  );
const tide = () =>
  edition(
    "mist",
    [inks[0].id, inks.at(-1).id],
    letter("TIDE", 184, 690, 229, "grotesk"),
    cut("sunfish", 600, 745, 1, 450, -12),
    letter("TABLE", 1008, 745, 203, "grotesk"),
    letter("Two highs, two lows", 345, 445, 60, "italic", 1, 262, -7),
    letter("and a day in between.", 837, 500, 60, "italic", 1, 593, -7),
  );
const bloom = () =>
  edition(
    "wheat",
    ["#c33f24", "#133f45"],
    letter("Field notes", 196, 632, 135, "roman"),
    cut("frame", 600, 850, 1),
    cut("poppy", 581, 557),
    letter("Papaver rhoeas", 945, 624, 114, "italic", 1),
    letter("T H E   C O M M O N   P O P P Y", 1060, 553, 37, "mono"),
  );
const designs = { coast, tide, bloom, blank: () => edition("shell", ["#133f45", "#c33f24"]) };

function fit(b) {
  const scale = Math.min(1, 800 / b.w, 950 / b.h);
  b.w = limit(scale * b.w, 900, 32);
  b.h = limit(scale * b.h, 1200, 32);
  return b;
}
function material(item) {
  if (item.photo)
    return fit({
      ...item,
      kind: "photo",
      x: 450,
      y: 600,
      w: 636,
      h: (636 * item.photo.height) / item.photo.width,
      angle: 0,
      ink: 0,
    });
  if (item.cut) return fit(cut(item.cut, 600, item.cut === "frame" ? 826 : 380));
  const text = item.text ?? "Your words";
  return {
    ...item,
    ...letter(
      text,
      600,
      720,
      Math.min(520, 115 + Math.floor(text.length / 24) * 69),
      text.length > 38 ? "roman" : "slab",
      1,
    ),
    originalText: item.ref ? text : undefined,
  };
}
// Keep the slot and its type style, not the old block’s source. A photo
// keeps its aspect ratio, even when the original slot is a line of type.
export function setBlock(item, slot) {
  const block = material(item);
  if (!slot) return block;
  const { x, y, w, h, angle, ink } = slot;
  Object.assign(block, { x, y, angle, ink });
  if (block.kind === "photo") {
    const scale = Math.min(w / block.w, h / block.h);
    block.w = limit(block.w * scale, 900, 32);
    block.h = limit(block.h * scale, 1200, 32);
    block.single = slot.single;
  } else {
    Object.assign(block, { w, h });
    if (slot.kind === "text") Object.assign(block, { font: slot.font, align: slot.align });
  }
  return block;
}
// Snapshot only the forme. A photograph is immutable and can be shared by every impression.
export function beater(update) {
  let doc = coast(),
    index = 0,
    group = null;
  const past = [],
    future = [];
  const selected = () => doc.blocks[index];
  const snapshot = () => ({
    doc: { ...doc, inks: doc.inks.slice(), blocks: doc.blocks.map((b) => ({ ...b })) },
    index,
  });
  function edit(run, continuous, changed = false) {
    if (!continuous || continuous !== group) {
      past.push(snapshot());
      if (past.length > 64) past.shift();
    }
    group = continuous;
    future.length = 0;
    run(selected(), doc);
    update(changed);
  }
  function move(from, to) {
    if (!from.length) return;
    to.push(snapshot());
    ({ doc, index } = from.pop());
    group = null;
    update(true);
  }
  function choose(i) {
    index = i;
    group = null;
    update(true);
  }
  function load(key) {
    edit(
      () => {
        doc = designs[key]();
        index = doc.blocks.length ? 0 : -1;
      },
      null,
      true,
    );
  }
  function place(block, replace) {
    edit(
      () => {
        if (replace) doc.blocks[index] = block;
        else index = doc.blocks.push(block) - 1;
      },
      null,
      true,
    );
  }
  function remove() {
    if (!selected()) return;
    edit(
      () => {
        doc.blocks.splice(index, 1);
        index = Math.min(doc.blocks.length - 1, index);
      },
      null,
      true,
    );
  }
  function reorder(by) {
    const next = limit(index + by, doc.blocks.length - 1);
    if (next === index) return;
    edit((b) => {
      doc.blocks.splice(index, 1);
      doc.blocks.splice(next, 0, b);
      index = next;
    });
  }
  return {
    get doc() {
      return doc;
    },
    get index() {
      return index;
    },
    past,
    future,
    snapshot,
    selected,
    choose,
    place,
    edit,
    remove,
    reorder,
    load,
    undo: () => move(past, future),
    redo: () => move(future, past),
    end: () => {
      group = null;
    },
  };
}
