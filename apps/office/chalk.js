import "./chalk.css";
import { createChalkStore } from "./chalk-store.js";
import { space, translated, frame, overlaps } from "./chalk-space.js";
import { node, button, modal, help, primary, id, papers, inks, palette } from "./chalk-view.js";
import { sources, write } from "./chalk-sources.js";

function newCard(at, source) {
  const w = source ? 280 : 240,
    h = source ? 210 : 166;
  const card = {
    type: "card",
    id: id(),
    x: Math.round(at.x - w / 2),
    y: Math.round(at.y - h / 2),
    w,
    h,
    text: "",
    color: source ? papers[5] : papers[0],
  };
  if (source)
    card.source = { ref: source.ref, title: source.title.slice(0, 250), kind: source.kind, local: !!source.local };
  return card;
}
function grid(cards, at) {
  const cols = Math.ceil(Math.sqrt(cards.length)),
    rows = Math.ceil(cards.length / cols);
  const dw = Math.max(...cards.map((c) => c.w)) + 110,
    dh = Math.max(...cards.map((c) => c.h)) + 98;
  return cards.map((c, i) => ({
    ...c,
    x: Math.round(at.x + ((i % cols) - (cols - 1) / 2) * dw - c.w / 2),
    y: Math.round(at.y + (Math.floor(i / cols) - (rows - 1) / 2) * dh - c.h / 2),
  }));
}
function clones(items, selection) {
  const copies = new Map();
  for (const v of items)
    if (selection.has(v.id) && v.type !== "link") copies.set(v.id, { ...translated(v, 32, 32), id: id() });
  for (const v of items)
    if (v.type === "link" && copies.has(v.from) && copies.has(v.to))
      copies.set(v.id, { ...v, id: id(), from: copies.get(v.from).id, to: copies.get(v.to).id });
  return [...copies.values()];
}
function diff(before, after) {
  const old = new Map(before.map((v) => [v.id, v]));
  let added = 0,
    edited = 0;
  for (const v of after) {
    const prev = old.get(v.id);
    if (!prev) added++;
    else if (prev !== v && JSON.stringify(prev) !== JSON.stringify(v)) edited++;
    old.delete(v.id);
  }
  return `${added} added · ${edited} changed · ${old.size} removed`;
}
function review(root, store, shared) {
  const { d, body, foot } = modal(root, "Publish to this office?", () => {});
  body.append(
    node("strong", null, diff(store.base, store.items)),
    node(
      "p",
      null,
      "Everyone in this office can see and edit the board. This shares the drawing, all notes and links, and evidence titles and references. It won’t post messages or change the sources.",
    ),
  );
  const refs = store.items.filter((v) => v.source);
  if (refs.length) {
    const list = node("details");
    list.append(node("summary", null, `Review ${refs.length} evidence titles`));
    for (const { source } of refs) list.append(node("p", null, source.title), node("code", "reference", source.ref));
    body.append(list);
  }
  foot.append(
    button("Keep editing", () => d.close()),
    primary(
      button(
        "Publish board",
        async () => {
          d.close();
          if (await store.save()) shared();
        },
        "publish",
      ),
    ),
  );
  d.showModal();
}
function reconcile(root, store) {
  const { d, body, foot } = modal(root, "The board changed", () => {});
  const conflict = store.conflict;
  body.append(
    node(
      "p",
      null,
      conflict
        ? "Some edits overlap. Keep both to retain the shared version and copy your conflicting changes. This may restore deleted cards needed by connections."
        : "Your edits are separate from the new shared edits. Combine them in this window and review before publishing.",
    ),
    node("small", "hint", "Combining starts a new undo history. Nothing will be posted."),
  );
  foot.append(
    button("Cancel", () => d.close()),
    primary(
      button(conflict ? "Keep both" : "Combine drafts", () => {
        d.close();
        if (conflict) store.keepBoth();
        else store.merge();
      }),
    ),
  );
  d.showModal();
}
function discard(root, store) {
  const { d, body, foot } = modal(root, "Discard your draft?", () => {});
  body.append(node("p", null, "Return to the last shared board. Local changes and undo history will be lost."));
  foot.append(
    button("Keep editing", () => d.close()),
    button("Discard draft", () => {
      d.close();
      store.discard();
    }),
  );
  d.showModal();
}
function welcome(note, bring) {
  const box = node("section", "welcome"),
    sketch = node("div", "sketch");
  sketch.setAttribute("aria-hidden", "true");
  sketch.append(node("i", "sheet"), node("i", "sheet"), node("i", "sheet", "?"));
  const row = node("div", "row");
  row.append(primary(button("Write a note", note, "note")), button("Bring evidence", bring, "evidence"));
  box.append(
    sketch,
    node("h2", "head", "Start with a question."),
    node("p", null, "Sketch a thought, lay out papers from your bag, or connect two sides of an argument."),
    row,
  );
  return box;
}
const pens = new Set(["pen", "marker"]);
const shortcuts = { v: "select", e: "evidence", n: "note", p: "pen", h: "marker", l: "link" };
const tools = {
  select: "Select",
  note: "Note",
  evidence: "Evidence",
  pen: "Pen",
  marker: "Highlight",
  link: "Connect",
};
const shifts = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
export function chalk(root, api) {
  const head = node("header", "bar"),
    title = node("strong", "brand", "Whiteboard"),
    status = node("span", "status"),
    rack = node("div", "rack"),
    view = node("div", "view"),
    footer = node("div", "footer"),
    actions = node("div", "actions"),
    zoom = node("div", "zoom"),
    flash = node("div", "flash");
  view.tabIndex = 0;
  view.setAttribute("aria-label", "Whiteboard canvas. Press question mark for shortcuts.");
  flash.setAttribute("role", "status");
  root.append(head, rack, view, footer, flash);
  const store = createChalkStore(refresh),
    past = [],
    future = [],
    modes = new Map();
  let tool = "select",
    selected = new Set(),
    editing = false,
    visible = false,
    timer,
    initial = true,
    stale = false;
  const colors = { pen: inks[0], marker: inks[5] };
  const selection = () => store.items.filter((v) => selected.has(v.id));
  const undo = button("Undo", () => history(past, future), "undo", true),
    redo = button("Redo", () => history(future, past), "redo", true);
  const publish = button("Publish", share, "publish"),
    revert = button("Discard draft", () => discard(root, store), "trash", true);
  const assist = button("Shortcuts", () => help(root), "help", true),
    exit = button("Campus", api.close, "back");
  const percent = button("100%", () => board.fit());
  percent.title = "Fit board (F)";
  const board = space(view, {
    items: () => store.items,
    selected: () => selected,
    busy: () => store.busy,
    tool: () => tool,
    color: () => colors[tool],
    lock: (v) => store.lock(v || editing),
    commit,
    pick,
    toggle,
    connect,
    edit,
    scaled: (n) => {
      percent.textContent = n + "%";
      percent.setAttribute("aria-label", `Fit board · ${n}%`);
    },
  });
  const bring = sources(root, api, place);
  const intro = welcome(() => edit(), bring);
  view.after(intro);
  head.append(exit, title, status, revert, assist, publish);
  for (const [key, label] of Object.entries(tools)) {
    const b = button(label, () => choose(key), key);
    const hot = Object.keys(shortcuts).find((k) => shortcuts[k] === key);
    b.title = `${label} (${hot.toUpperCase()})`;
    modes.set(key, b);
    rack.append(b);
  }
  rack.append(node("i", "divider"), undo, redo);
  zoom.append(
    button("Zoom out", () => board.scale(0.8), "minus", true),
    percent,
    button("Zoom in", () => board.scale(1.25), "plus", true),
    button("Fit board", () => board.fit(), "fit", true),
  );
  footer.append(actions, zoom);
  function notice(msg) {
    clearTimeout(timer);
    flash.textContent = msg;
    timer = setTimeout(() => {
      flash.textContent = "";
    }, 4200);
  }
  function share() {
    if (store.busy) return;
    if (!store.ready) return store.show();
    if (store.remote) return reconcile(root, store);
    if (store.dirty) review(root, store, () => notice("Board published."));
  }
  function statusLine() {
    if (store.busy) return "Publishing…";
    if (store.error) return store.error;
    if (store.remote) return "Shared edits waiting";
    if (store.dirty) return "Draft · this window only";
    if (!store.ready) return "Reading…";
    return store.revision ? `Shared · r${store.revision}` : "Not yet published";
  }
  function updateStatus() {
    status.textContent = status.title = statusLine();
    status.classList.toggle("ck-alert", !!store.error || store.remote);
    undo.disabled = store.busy || !past.length;
    redo.disabled = store.busy || !future.length;
    revert.hidden = !store.dirty;
    revert.disabled = store.busy;
    const label = !store.ready ? "Retry" : store.remote ? "Review edits" : "Publish";
    publish.querySelector("span").textContent = label;
    publish.title = publish.ariaLabel = label;
    publish.disabled = store.busy || (store.ready && !store.remote && !store.dirty);
    for (const [key, b] of modes) {
      b.disabled = store.busy;
      b.setAttribute("aria-pressed", String(key === tool));
    }
  }
  function contextual() {
    actions.replaceChildren();
    view.dataset.tool = tool;
    intro.hidden = !!store.items.length || tool !== "select" || store.busy || store.dirty;
    if (pens.has(tool))
      return actions.append(
        palette(inks, colors[tool], (c) => {
          colors[tool] = c;
          contextual();
        }),
        button("Done", () => choose("select")),
      );
    if (tool === "link")
      return actions.append(
        node("span", "hint", selected.size ? "Choose the destination card" : "Choose the starting card"),
        button("Cancel", () => choose("select")),
      );
    if (!selected.size)
      return actions.append(node("span", "hint", "Double-click to write　·　Drag to pan　·　Scroll to zoom"));
    selectionActions();
  }
  function selectionActions() {
    const rows = selection(),
      first = rows[0];
    if (rows.length === 1 && first.type !== "stroke")
      actions.append(button(first.source ? "Read & annotate" : "Edit", () => edit(first), "pen"));
    if (rows.length === 1 && first.type === "card") actions.append(button("Connect", () => choose("link"), "link"));
    if (rows.filter((v) => v.type === "card").length > 1) actions.append(button("Tidy", tidy, "grid"));
    if (rows.some((v) => v.type !== "link")) actions.append(button("Duplicate", duplicate, "evidence", true));
    actions.append(button(`Delete ${rows.length}`, remove, "trash", true));
  }
  function refresh(reset = false) {
    if (reset) {
      past.length = 0;
      future.length = 0;
      selected.clear();
      tool = "select";
    }
    if (!visible) return;
    updateStatus();
    contextual();
    board.draw();
    if (reset || initial) {
      board.fit();
      initial = false;
    }
    if (store.remote && !stale) notice("A new version is available. Review edits to combine.");
    stale = store.remote;
  }
  function pick(ids) {
    selected = new Set(ids);
    contextual();
    board.draw();
  }
  function toggle(key) {
    const ids = new Set(selected);
    if (ids.has(key)) ids.delete(key);
    else ids.add(key);
    pick(ids);
  }
  function choose(key) {
    if (store.busy) return;
    if (key === "note") return edit();
    if (key === "evidence") return bring();
    tool = key;
    if (key !== "link" || selected.size !== 1 || selection()[0]?.type !== "card") selected.clear();
    refresh();
    board.focused();
  }
  function commit(next, ids = selected) {
    if (store.busy) return;
    if (next.length > 1000 && next.length > store.items.length) {
      notice("Board full · remove a few items first.");
      board.draw();
      return;
    }
    past.push(store.items);
    if (past.length > 100) past.shift();
    future.length = 0;
    selected = new Set(ids);
    store.edit(next);
  }
  function history(from, to) {
    if (!from.length || store.busy) return;
    selected.clear();
    tool = "select";
    to.push(store.items);
    store.edit(from.pop());
    board.focused();
  }
  function remove() {
    if (!selected.size) return;
    commit(
      store.items.filter((v) => !selected.has(v.id) && !selected.has(v.from) && !selected.has(v.to)),
      [],
    );
    board.focused();
  }
  function duplicate() {
    const copies = clones(store.items, selected);
    if (!copies.length) return;
    commit(
      [...store.items, ...copies],
      copies.map((v) => v.id),
    );
  }
  function tidy() {
    const cards = selection().filter((v) => v.type === "card"),
      b = frame(cards);
    const arranged = grid(cards, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const moved = new Map(arranged.map((v) => [v.id, v]));
    commit(store.items.map((v) => moved.get(v.id) ?? v));
    board.fit(arranged);
  }
  function place(cards) {
    if (store.busy) return notice("Publishing in progress. Bring evidence again after it finishes.");
    if (
      cards.some((c) => !c?.ref || c.ref.length > 2048 || !c.kind || c.kind.length > 64 || typeof c.title !== "string")
    )
      return notice("This paper needs a shorter reference or a title.");
    tool = "select";
    const entries = cards.map((c) => newCard(board.center(), c));
    const batch = grid(entries, board.center()),
      b = frame(batch),
      existing = store.items.filter((v) => v.type === "card");
    // Keep bundles together and leave room around existing cards.
    while (existing.some((c) => overlaps(c, b))) b.x += b.w + 70;
    const dx = b.x - frame(batch).x,
      arranged = batch.map((v) => translated(v, dx, 0));
    commit(
      [...store.items, ...arranged],
      arranged.map((v) => v.id),
    );
    board.fit();
  }
  function connect(item) {
    if (item?.type !== "card") return notice("Pick a note or evidence card.");
    const [from] = selected;
    if (!from) return pick([item.id]);
    if (from === item.id) return pick([]);
    const prev = store.items.find((v) => v.from === from && v.to === item.id);
    edit(prev ?? { type: "link", id: id(), from, to: item.id, text: "", relation: "related" });
  }
  function makeRoom(card) {
    const existing = store.items.filter((v) => v.type === "card");
    const { x, y } = card;
    let radius = 0;
    while (existing.some((c) => overlaps(c, card))) {
      radius++;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
      ]) {
        card.x = x + dx * radius * (card.w + 110);
        card.y = y + dy * radius * (card.h + 98);
        if (!existing.some((c) => overlaps(c, card))) return;
      }
    }
  }
  function edit(item, at) {
    if (item?.type === "stroke" || store.busy) return;
    const draft = item ?? newCard(at ?? board.center());
    const automatic = !item && !at;
    if (automatic) makeRoom(draft);
    editing = true;
    store.lock(true);
    write(
      root,
      api,
      draft,
      (updated) => {
        tool = "select";
        const known = store.items.includes(item);
        commit(known ? store.items.map((v) => (v === item ? updated : v)) : [...store.items, updated], [updated.id]);
        if (automatic) board.fit();
      },
      () => {
        editing = false;
        store.lock(false);
        board.focused();
      },
    );
  }
  function cancel() {
    if (board.dragging()) return board.cancel();
    if (selected.size || tool !== "select") return choose("select");
    api.close();
  }
  function command(key, shift) {
    const shortcuts = {
      z: () => (shift ? history(future, past) : history(past, future)),
      y: () => history(future, past),
      a: () => {
        tool = "select";
        pick(store.items.map((v) => v.id));
        updateStatus();
      },
      d: duplicate,
      s: share,
    };
    return Object.hasOwn(shortcuts, key) ? shortcuts[key] : null;
  }
  function keyAction(key, e) {
    if (e.ctrlKey || e.metaKey) return command(key, e.shiftKey);
    if (Object.hasOwn(shortcuts, key)) return () => choose(shortcuts[key]);
    if (Object.hasOwn(shifts, key) && selected.size) return () => nudge(shifts[key], e.shiftKey ? 20 : 2);
    if (key === "enter" && e.target.closest("button")) return;
    const misc = {
      "?": () => help(root),
      " ": () => board.space(true),
      f: () => board.fit(),
      delete: remove,
      backspace: remove,
      enter: () => edit(selection()[0]),
      escape: cancel,
    };
    return Object.hasOwn(misc, key) ? misc[key] : null;
  }
  function nudge([x, y], amount) {
    commit(store.items.map((v) => (selected.has(v.id) ? translated(v, x * amount, y * amount) : v)));
  }
  root.onkeydown = (e) => {
    e.stopPropagation();
    if (e.target.closest("dialog") || e.isComposing || e.altKey) return;
    if (e.key === " " && e.target.closest("button")) return;
    if (e.key !== "Escape" && (board.dragging() || store.busy)) return;
    const fn = keyAction(e.key.toLowerCase(), e);
    if (fn) {
      e.preventDefault();
      fn();
    }
  };
  root.onkeyup = (e) => {
    if (e.key === " ") board.space(false);
  };
  window.addEventListener("blur", () => {
    if (visible) board.cancel();
  });
  return (on, cards) => {
    visible = !!on;
    if (!on) {
      board.cancel();
      root.querySelectorAll("dialog[open]").forEach((d) => d.close());
      store.hide();
      return;
    }
    refresh();
    store.show();
    if (Array.isArray(cards) && cards.length) place(cards);
    board.focused();
  };
}
