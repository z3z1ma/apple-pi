const paths = {
  history: "M3 4v6h6M3 10a9 9 0 1 1 .4 5M12 7v5l4 2",
  tour: "M3 4h18v13H3ZM12 17v4m-4 0h8M10 7.5l5 3-5 3Z",
  ask: "M7 18H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7l-6 4ZM7 9h10M7 13h6",
  search: "M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 15.5l5.5 5.5",
  next: "M14 5l7 7-7 7M21 12H3",
  neighborhood: "M6 12h5l3-6h4M11 12l3 6h4M2 10h4v4H2ZM18 4h4v4h-4ZM18 16h4v4h-4Z",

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
    ["/  ·  G", "Find a card or connection. G selects neighboring cards with their links."],
    ["L then /", "Choose a destination by name to connect distant cards."],
    ["T  ·  A", "Tour from your selection, or ask an agent about it. A question opens as a draft for review."],
    ["I", "Tracing paper. Try private alternatives and compare them before bringing changes to your draft."],
    ["R", "Compare published versions. Restoring makes a local draft, not a new publication."],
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

// A textual route through the spatial board. A link is searchable by both
// endpoints, not just its usually short (or completely empty) label.
const compactLine = (text) => text.replace(/\s+/g, " ").trim();
const short = (value) => (value.length > 72 ? value.slice(0, 71) + "…" : value);
function nameOf(card) {
  return card.source?.title || compactLine(card.text) || "Untitled note";
}
function connectionEntry(item, byId) {
  const from = byId.get(item.from),
    to = byId.get(item.to);
  const pair = `${short(nameOf(from))} → ${short(nameOf(to))}`;
  return {
    kind: item.relation,
    title: item.text || pair,
    detail: item.text ? pair : "",
    color: item.relation === "disputes" ? "#bd4e37" : "#3c786c",
    extra: [nameOf(from), nameOf(to), from.text, to.text, from.source?.ref, to.source?.ref].join(" "),
  };
}
function catalogEntry(item, byId) {
  if (item.type === "stroke")
    return {
      kind: item.marker ? "Highlight" : "Pen stroke",
      title: `${item.points.length} samples`,
      detail: `Position ${Math.round(item.x)}, ${Math.round(item.y)}`,
      color: item.color,
    };
  if (item.type === "link") return connectionEntry(item, byId);
  const source = item.source;
  return {
    kind: source ? "Evidence" : "Note",
    title: nameOf(item),
    detail: source ? [source.kind, source.ref, item.text].filter(Boolean).join(" · ") : "",
    color: item.color,
  };
}
function indexBoard(items) {
  const byId = new Map(items.map((v) => [v.id, v]));
  return items.map((item) => {
    const entry = catalogEntry(item, byId);
    const search = [entry.kind, entry.title, entry.detail, entry.extra].join(" ").toLowerCase();
    return { ...entry, item, search };
  });
}
function indexRow(row, go) {
  const b = node("button", "match");
  b.type = "button";
  b.style.setProperty("--tint", row.color);
  const text = node("span", "summary");
  text.append(node("small", "stamp", row.kind), node("strong", null, row.title));
  if (row.detail) text.append(node("span", "hint", row.detail));
  b.append(text, node("span", "arrive", "↗"));
  b.onclick = () => go(row);
  return b;
}
function pickKeys(e, list, input) {
  if (e.isComposing) return;
  const first = list.querySelector("button");
  if (!first) return;
  if (e.target === input && e.key === "Enter") {
    e.preventDefault();
    first.click();
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
  const next = e.key === "ArrowDown";
  const target =
    e.target === input
      ? next
        ? first
        : list.lastElementChild
      : next
        ? e.target.nextElementSibling
        : e.target.previousElementSibling;
  e.preventDefault();
  (target || input).focus();
}
export function findOnBoard({ root, store, locate, notice }, linking) {
  const title = linking ? (linking.start ? "Connect to…" : "Connect from…") : "Find on board";
  const { d, body, foot } = modal(root, title, () => {});
  d.classList.add("ck-finder");
  const input = node("input", "field"),
    filter = node("select", "field"),
    list = node("div", "index"),
    row = node("div", "row");
  input.placeholder = "Words, references or labels";
  input.setAttribute("aria-label", "Search board");
  filter.setAttribute("aria-label", "Show items");
  const items = store.items;
  const rows = indexBoard(linking ? items.filter((v) => v.type === "card" && v !== linking.start) : items);
  const categories = {
    All: () => true,
    Cards: (r) => r.item.type === "card",
    Evidence: (r) => !!r.item.source,
    Connections: (r) => r.item.type === "link",
    Disputes: (r) => r.item.relation === "disputes",
    Ink: (r) => r.item.type === "stroke",
  };
  for (const [name, test] of Object.entries(categories)) {
    const n = rows.filter(test).length;
    const choice = new Option(`${name} · ${n}`, name);
    choice.disabled = name !== "All" && !n;
    filter.add(choice);
  }
  const count = node("small", "hint");
  count.setAttribute("role", "status");
  const scope = node("label", "scope"),
    linked = node("input");
  linked.type = "checkbox";
  scope.append(linked, "Include connected cards");
  filter.hidden = scope.hidden = !!linking;
  if (linking?.start) body.append(node("strong", "hint", `From: ${short(nameOf(linking.start))}`));
  row.append(input, filter);
  body.append(row, list);
  foot.append(count, scope);
  function go({ item }) {
    d.close();
    if (store.items !== items) return notice("This board changed. Find the item again.");
    if (linking) linking.connect(item);
    else locate([item.id], linked.checked);
  }
  function search() {
    const terms = input.value.toLowerCase().trim().split(/\s+/);
    const hits = rows.filter(categories[filter.value]).filter((r) => terms.every((word) => r.search.includes(word)));
    count.textContent = `${hits.length} of ${rows.length} items`;
    list.replaceChildren(...hits.map((r) => indexRow(r, go)));
    list.scrollTop = 0;
    if (!rows.length) list.append(node("p", "hint", "Add another card to make a connection."));
    else if (!hits.length) list.append(node("p", "hint", "No matches. Try a different filter or fewer words."));
  }
  input.oninput = filter.onchange = search;
  list.onkeydown = input.onkeydown = (e) => pickKeys(e, list, input);
  search();
  d.showModal();
  input.focus();
}

export function versionLine(item, byId) {
  const line = node("div", "version-line");
  const entry = catalogEntry(item, byId);
  line.style.setProperty("--tint", entry.color);
  line.append(node("small", "stamp", entry.kind), node("span", null, entry.title));
  if (entry.detail) line.append(node("small", "hint", entry.detail));
  if (item.type === "card")
    line.append(
      node(
        "small",
        "hint",
        `${Math.round(item.x)}, ${Math.round(item.y)} · ${Math.round(item.w)} × ${Math.round(item.h)}`,
      ),
    );
  return line;
}
// Expand only on demand: a drawing can contain a thousand independent strokes.
export function changeList(title, changes, before, after) {
  const list = node("details", "revisions");
  const n = (kind) => changes.filter((c) => c.kind === kind).length;
  const summary = node("summary");
  summary.append(
    node("b", null, title),
    node("span", "hint", `${n("added")} added · ${n("changed")} changed · ${n("removed")} removed`),
  );
  list.append(summary);
  list.ontoggle = () => {
    if (!list.open || list.childElementCount > 1) return;
    const prior = new Map(before.map((v) => [v.id, v])),
      next = new Map(after.map((v) => [v.id, v]));
    for (const change of changes) {
      const group = node("div", "revision-item");
      group.append(node("strong", "stamp", change.kind));
      const pair = node("div", "pair");
      if (change.before) pair.append(versionLine(change.before, prior));
      if (change.before && change.after) pair.append(node("span", "change-arrow", "→"));
      if (change.after) pair.append(versionLine(change.after, next));
      group.append(pair);
      list.append(group);
    }
    if (!changes.length) list.append(node("p", "hint", "No individual items changed."));
  };
  return list;
}
