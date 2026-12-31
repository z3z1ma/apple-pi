const paths = {
  select: "M5 3l15 10-7 1 4 6-3 2-4-7-5 5Z",
  note: "M4 3h16v11l-6 6H4Z M14 20v-6h6M8 8h8M8 11h4",
  evidence: "M6 6h15v15H6Z M3 17V3h14 M10 10h7m-7 4h7m-7 4h4",
  pen: "M3 21l2-6L17 3q1-1 3 1t1 3L9 19Z M5 15l4 4M14 6l4 4",
  marker: "M2 21h10M4 18l3-5 4 4-5 2Z M6 12l10-10 6 6-10 10Z",
  link: "M2 5h6v6H2ZM16 13h6v6h-6ZM8 8q7 0 4 6t4 2",
  undo: "M9 5L3 11l6 6M4 11h10q7 0 7 8",
  redo: "M15 5l6 6-6 6M20 11H10q-7 0-7 8",
  fit: "M3 9V3h6M15 3h6v6M21 15v6h-6m-6 0H3v-6M8 8h8v8H8Z",
  trash: "M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7",
  help: "M22 12a10 10 0 1 1-20 0a10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2Q12 12 12 14M12 17v.1",
  close: "M6 6l12 12M18 6 6 18",
  back: "M10 5l-7 7 7 7M3 12h18",
  publish: "M6 9l6-6 6 6M12 3v12M4 15v5h16v-5",
  grid: "M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z",
  minus: "M5 12h14",
  plus: "M5 12h14M12 5v14",
};
export function node(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = `ck-${cls}`;
  if (text != null) n.textContent = text;
  return n;
}
export function button(label, fn, icon, compact = false) {
  const b = node("button", "btn");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  if (icon) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", paths[icon]);
    svg.append(path);
    b.append(svg);
  }
  if (!compact) b.append(node("span", "label", label));
  b.onclick = fn;
  return b;
}
export const id = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join("");
export const inks = ["#1a3939", "#c44e32", "#155db2", "#198564", "#894996", "#e6a01f"];
export const papers = ["#ffe68f", "#ffb69a", "#a6dccc", "#c6dfff", "#e5d4f6", "#fffdf4"];
export function palette(colors, current, set) {
  const row = node("div", "palette");
  const names =
    colors === inks
      ? ["Charcoal", "Vermilion", "Cobalt", "Jade", "Plum", "Honey"]
      : ["Butter", "Peach", "Mint", "Sky", "Lilac", "Ivory"];
  colors.forEach((c, i) => {
    const b = button(names[i], () => set(c), null, true);
    b.classList.add("ck-chip");
    b.style.setProperty("--tint", c);
    b.setAttribute("aria-pressed", String(c === current));
    row.append(b);
  });
  return row;
}
export function cardFace(item, active) {
  const { source: s, x, y, w, h, text, color } = item;
  const face = node("button", "paper");
  face.type = "button";
  face.tabIndex = -1;
  Object.assign(face.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${x}px,${y}px)` });
  face.style.setProperty("--tint", color);
  face.setAttribute("aria-pressed", String(active));
  if (s) {
    face.classList.add("ck-evidence");
    face.append(
      node("small", "stamp", s.local ? "Local reading" : s.kind),
      node("b", "title", s.title),
      node("code", "ref", s.ref),
    );
  }
  const writing = node("div", "writing", text || "Double-click to annotate");
  if (!text) writing.classList.add("ck-faint");
  if (text.length > 70 || s) writing.classList.add("ck-dense");
  face.append(writing);
  face.title = [s?.title, s?.ref, text].filter(Boolean).join("\n");
  if (active) face.append(node("i", "grip"));
  return face;
}
export function modal(root, title, done) {
  const d = node("dialog", "modal");
  d.setAttribute("aria-label", title);
  const bar = node("header", "row");
  bar.append(
    node("h2", "head", title),
    button("Cancel", () => d.close(), "close", true),
  );
  const body = node("section", "fields"),
    foot = node("footer", "row");
  d.append(bar, body, foot);
  root.append(d);
  d.onclose = () => {
    d.remove();
    done();
  };
  return { d, body, foot };
}
export function primary(b) {
  b.classList.add("ck-primary");
  return b;
}
export function help(root) {
  const { d, body, foot } = modal(root, "At the whiteboard", () => {});
  const rows = [
    ["Double-click", "Write on empty space or edit a card or arrow."],
    ["Drag", "Move a selection, its corner to resize, or empty space to pan."],
    ["Shift", "Add to a selection or drag a box around several items."],
    ["Scroll · Pinch", "Zoom at the pointer. Hold Space while dragging to pan."],
    ["V  N  E  P  H  L", "Select, note, evidence, pen, highlighter, link."],
    ["⌘ / Ctrl", "Z to undo, Shift Z to redo, D to duplicate, A to select all."],
    ["Arrow keys", "Nudge the selection. Hold Shift for larger steps."],
    ["Enter · Delete", "Edit or remove a selection. F fits the board."],
    ["Publish", "Share the board with this office. Unpublished drafts stay in this window until reload."],
  ];
  for (const [key, desc] of rows) {
    const row = node("div", "legend");
    row.append(node("strong", null, key), node("span", null, desc));
    body.append(row);
  }
  foot.append(primary(button("Got it", () => d.close())));
  d.showModal();
}
