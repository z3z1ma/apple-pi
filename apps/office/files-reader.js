import { lines } from "./files-review-lines.js";
import { el, button } from "./panes.js";
import { digest, titleOf } from "./files-project.js";

export function action(label, hint, click, cls) {
  const b = button(label, click, cls);
  b.title = hint;
  b.type = "button";
  return b;
}
export function sheet(path) {
  const symbol = el("span", "fi-page", path.includes(".") ? path.split(".").at(-1).slice(0, 4).toUpperCase() : "TXT");
  if (/\.(md|markdown|txt|rst)$/i.test(path)) symbol.classList.add("fi-story");
  return symbol;
}
export function address(path) {
  const name = el("div", "fi-name");
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  name.append(el("strong", "", titleOf(path)), el("small", "", dir || "Project root"));
  name.title = path;
  return name;
}
export function heldCopy(state, ref) {
  return state.copies.get(ref) ?? state.marks.find((m) => m.card.ref === ref)?.card;
}
export function versions(state, path) {
  const editions = new Map(state.recorded.get(path));
  for (const { ref } of [...state.copies.values(), ...state.marks.map((m) => m.card)]) {
    if (ref.startsWith(`file:${state.root}/${path}@`) && !editions.has(ref))
      editions.set(ref, { path, ref, revision: ref.split("@")[1], edges: [] });
  }
  const item = state.selected;
  if (item?.path === path && item.revision && !editions.has(item.ref)) editions.set(item.ref, { ...item, edges: [] });
  return [...editions.values()];
}
function detail(row, edges) {
  const list = el("div", "fi-links");
  for (const { label, source, stamp } of edges) {
    const line = el("div", "");
    const when = stamp ? ` · ${new Date(stamp).toLocaleString()}` : "";
    line.append(el("b", "", label + when), el("code", "", source));
    list.append(line);
  }
  row.append(list);
}
export function history(state, ctx) {
  const { path, ref } = state.selected;
  const box = el("div", "fi-history");
  box.append(
    el("h3", "", "Revisions"),
    el(
      "p",
      "",
      "Links and citations record references, not copies. Files keeps the last 24 opened copies and any marked revisions in this Space until Office reloads.",
    ),
  );
  box.append(action("Read working copy", "Read this path without a revision constraint", ctx.latest, "fi-primary"));
  for (const pin of versions(state, path)) {
    const row = el("div", "fi-event");
    const held = heldCopy(state, pin.ref);
    const line = el("div", "fi-row");
    const short = pin.revision ? digest(pin.revision) : "Path only";
    const choice = action(held ? "View copy" : pin.revision ? "Check disk" : "Read disk", pin.ref, () =>
      ctx.open(pin.ref),
    );
    line.append(el("b", "", short), choice);
    const metadata = {
      title: titleOf(path),
      ref: pin.ref,
      body: pin.ref,
      subtitle: "File reference",
      kind: "artifacts",
      agents: [],
    };
    line.append(
      action("Cite", "Add this exact reference to Chat, without reading", () => ctx.api.showCard(metadata, "chat")),
    );
    if (ref === pin.ref) line.append(el("small", "", "Selected"));
    row.append(line, el("code", "", pin.ref));
    detail(row, pin.edges);
    box.append(row);
  }

  return box;
}
function drag(node, api, card) {
  node.draggable = true;
  node.ondragstart = (e) => api.dragCard(e, card);
  node.title = "Drag to the Dock · " + card.ref;
}
export function commands(state, card, ctx) {
  const strip = el("div", "fi-commands");
  const { api } = ctx;
  const carry = action("", "Keep this exact copy in your bag", () => {
    api.carry(card);
    sync();
  });
  function sync() {
    carry.textContent = api.getBag().some((c) => c.ref === card.ref) ? "Put away" : "Carry";
  }
  sync();
  strip.onpointerenter = sync;
  const origin = action("Sources", "Read, format or quote passages", () => api.showCard(card, "sources"), "fi-primary");
  drag(origin, api, card);
  strip.append(
    origin,
    action("Cite", "Add reference to Chat draft", () => api.showCard(card, "chat")),
    carry,
    action("Notes", "Add contents to this Space’s note", () => api.showCard(card, "notes")),
  );
  const before = state.base;
  if (!before) strip.append(action("Compare…", "Keep this version and open another to compare", () => ctx.base(card)));
  else if (before.ref !== card.ref)
    strip.append(
      action("Show diff", "Compare these two exact copies in Sources", () => api.compare(before, card), "fi-primary"),
    );
  else strip.append(action("Check disk", "Read the path again for comparison", ctx.latest));
  return strip;
}
export function comparison(state, ctx) {
  const row = el("div", "fi-before");
  if (!state.base) {
    row.hidden = true;
    return row;
  }
  const card = state.base;
  const pending = state.selected?.ref === card.ref;
  const name = action("A · " + card.title + " · " + digest(card.ref.split("@")[1]), card.ref, () => ctx.open(card.ref));
  row.append(
    name,
    el("span", "", pending ? "Choose another copy" : "Compare in Sources"),
    action("Cancel", "Clear comparison", () => ctx.base(null)),
  );
  return row;
}
// Keep source inert and selectable. Only the active hit needs a mark, even for
// a very common search term. A separate gutter keeps line numbers out of copy.
export function reader(card, memory, ctx) {
  const node = el("div", "fi-reader"),
    bar = el("div", "fi-find");
  const search = el("input", "");
  search.type = "search";
  search.placeholder = "Find in file";
  search.maxLength = 500;
  search.setAttribute("aria-label", "Find in file");
  search.value = memory.q ?? "";
  const prev = action("▲", "Previous match", () => step(-1)),
    next = action("▼", "Next match", () => step(1));
  const count = el("span", "");
  const text = card.body.replace(/\r\n?/g, "\n");
  const n = text.split("\n").length;
  const paper = el("div", "fi-code");
  paper.tabIndex = 0;
  const gutter = el("pre", "fi-gutter", Array.from({ length: n }, (_, i) => i + 1).join("\n"));
  gutter.setAttribute("aria-hidden", "true");
  const body = el("pre", "fi-text", text);
  paper.append(gutter, body);
  bar.append(search, count, prev, next, el("small", "", `${n.toLocaleString()} ${n === 1 ? "line" : "lines"}`));
  const selection = lines({ paper, body, gutter }, card, memory, ctx);
  node.append(bar, paper, selection.row);
  let hits = [];
  function step(delta, move = true) {
    if (!hits.length) return;
    const at = (memory.index + delta + hits.length) % hits.length;
    memory.index = at;
    const hit = hits[at];
    const mark = el("mark", "", hit[0]);
    body.replaceChildren(text.slice(0, hit.index), mark, text.slice(hit.index + hit[0].length));
    count.textContent = `${at + 1}/${hits.length}`;
    if (move) {
      paper.scrollTop = mark.offsetTop - paper.clientHeight / 2;
      paper.scrollLeft = Math.max(0, mark.offsetLeft - paper.clientWidth / 2);
    }
  }
  function find(move) {
    const q = search.value;
    memory.q = q;
    memory.index = move ? 0 : (memory.index ?? 0);
    hits = q ? [...text.matchAll(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"))] : [];
    prev.disabled = next.disabled = !hits.length;
    count.textContent = q ? "0/0" : "";
    if (hits.length) step(0, move);
    else body.textContent = text;
  }
  search.oninput = () => find(true);
  search.onkeydown = (e) => {
    if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
  };
  find(false);
  paper.onscroll = () => {
    if (!paper.clientHeight) return;
    memory.top = paper.scrollTop;
    memory.left = paper.scrollLeft;
  };
  return {
    node,
    restore() {
      paper.scrollTop = memory.top ?? 0;
      paper.scrollLeft = memory.left ?? 0;
      selection.restore();
    },
  };
}
