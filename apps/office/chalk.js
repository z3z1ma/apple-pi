import "./chalk.css";
import { createTraceStore } from "./chalk-trace-store.js";
import { tracing } from "./chalk-trace.js";
import { boardChanges } from "./chalk-store.js";
import { space, translated, frame, overlaps } from "./chalk-space.js";
import {
  node,
  button,
  modal,
  help,
  primary,
  id,
  papers,
  inks,
  palette,
  findOnBoard,
  changeList,
} from "./chalk-view.js";
import { sources, write } from "./chalk-sources.js";
import { historyPanel } from "./chalk-history.js";
import { tourPanel } from "./chalk-tour.js";
import { askPanel } from "./chalk-ask.js";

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
function safeReview(store, revision, draft) {
  return store.ready && !store.busy && store.revision === revision && store.items === draft;
}
function review(root, store, notice) {
  const { d, body, foot } = modal(root, "Publish to this office?", () => {});
  const { revision, items, base } = store;
  d.classList.add("ck-review");
  const changes = boardChanges(base, items);
  body.append(
    changeList(revision ? `Since r${revision}` : "First publication", changes, base, items),
    node(
      "p",
      null,
      "Everyone in this office can see and edit the published board. Earlier versions remain in history. Publishing won’t send messages or change your sources.",
    ),
  );
  const refs = items.filter((v) => v.source);
  if (refs.length) {
    const list = node("details", "revisions");
    list.append(
      node(
        "summary",
        null,
        `Sharing ${refs.length} evidence ${refs.length === 1 ? "title" : "titles"} and ${refs.length === 1 ? "reference" : "references"}`,
      ),
    );
    for (const { source } of refs) list.append(node("p", null, source.title), node("code", "reference", source.ref));
    body.append(list);
  }
  if (base.length && !items.length) body.append(node("strong", "warning", "This will clear the shared board."));
  async function publish() {
    d.close();
    if (!safeReview(store, revision, items) || store.remote)
      return notice("Board changed. Review the latest edits before publishing.");
    if (await store.save()) notice("Board published.");
    else notice(store.error || "New shared edits arrived. Review before publishing.");
  }
  foot.append(
    button("Keep editing", () => d.close()),
    primary(button("Publish board", publish, "publish")),
  );
  d.showModal();
}
function reconcile(root, store, notice) {
  const { d, body, foot } = modal(root, "The board changed", () => {});
  d.classList.add("ck-review");
  const { incoming, items, base, revision, conflict } = store;
  body.append(
    node(
      "p",
      null,
      conflict
        ? "Some edits overlap. Keep both to retain the shared version and copy your conflicting changes. This may restore deleted cards needed by connections."
        : "Your edits are separate from the new shared edits. Combine them in this window and review before publishing.",
    ),
    changeList(
      incoming.revision ? `Shared · r${incoming.revision}` : "Shared board removed",
      boardChanges(base, incoming.items),
      base,
      incoming.items,
    ),
    changeList("This window", boardChanges(base, items), base, items),
    node("small", "hint", "Combining starts a new undo history. Nothing will be posted."),
  );
  function combine() {
    d.close();
    if (!safeReview(store, revision, items) || store.incoming !== incoming)
      return notice("A newer board arrived. Review edits again.");
    const ok = conflict ? store.keepBoth() : store.merge();
    if (!ok) notice("Could not combine. Your draft is unchanged.");
    else if (store.dirty) notice("Combined in this window. Review before publishing.");
  }
  foot.append(
    button("Cancel", () => d.close()),
    primary(button(conflict ? "Keep both" : "Combine drafts", combine)),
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
function welcome(note, bring, trace) {
  const box = node("section", "welcome");
  const row = node("div", "row");
  row.append(primary(button("Write a note", note, "note")), button("Bring evidence", bring, "evidence"));
  const heading = node("h2", "head"),
    copy = node("p");
  box.append(trace.art, heading, copy, row, trace.invite);
  function update(store, tool) {
    const sheet = store.active;
    box.hidden = !!store.items.length || tool !== "select" || store.busy || (sheet ? trace.backed() : store.dirty);
    if (box.hidden) return;
    heading.textContent = sheet ? "Try a different path." : "Start with a question.";
    copy.textContent = sheet
      ? "Sketch or write on this private sheet. Compare to bring just the parts you like into your draft."
      : "Sketch a thought, lay out papers from your bag, or connect two sides of an argument.";
    trace.invite.hidden = trace.art.hidden = !!sheet;
    if (!sheet) trace.illustrate();
  }
  return { box, update };
}
function withEnds(rows) {
  const ids = new Set();
  for (const row of rows) {
    ids.add(row.id);
    if (row.type === "link") {
      ids.add(row.from);
      ids.add(row.to);
    }
  }
  return ids;
}
function withNeighbors(items, rows) {
  const ids = withEnds(rows);
  const links = items.filter((v) => v.type === "link" && (ids.has(v.from) || ids.has(v.to)));
  return withEnds([...rows, ...links]);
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
  const toolshelf = node("div", "toolshelf");
  toolshelf.append(rack);
  root.append(head, toolshelf, view, footer, flash);
  const store = createTraceStore(refresh),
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
  const undo = button("Undo", () => history(store.past, store.future), "undo", true),
    redo = button("Redo", () => history(store.future, store.past), "redo", true);
  const publish = button("Publish", share, "publish"),
    revert = button("Discard draft", () => discard(root, store), "trash", true);
  const assist = button("Shortcuts", () => help(root), "help", true),
    exit = button("Campus", api.close, "back");
  const percent = button("100%", () => trace.fit());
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
  const trace = tracing({
    root,
    view,
    store,
    board,
    notice,
    onReference: () => {
      contextual();
      trace.fit();
    },
  });
  toolshelf.append(trace.strip);
  const intro = welcome(() => edit(), bring, trace);
  view.after(intro.box);
  const context = { root, api, store, board, notice, selection, pick, locate, restore };
  const ask = askPanel(context);
  const revisions = historyPanel(context),
    tour = tourPanel({ ...context, ask });
  const archive = button("History", () => revisions(), "history");
  archive.title = "Explore published boards (R)";
  const present = button("Tour", () => tour(), "tour");
  present.title = "Walk through the board from your selection (T)";
  const find = button(
    "Find",
    () => {
      if (tool === "link") findOnBoard(context, { connect, start: selection()[0] });
      else findOnBoard(context);
    },
    "search",
  );
  find.title = "Find a card, connection or drawing (/)";
  const sessions = node("div", "sessions");
  sessions.append(trace.entry, archive, present, trace.back);
  publish.classList.add("ck-share");
  head.append(exit, title, status, sessions, revert, assist, publish, trace.compare);
  for (const [key, label] of Object.entries(tools)) {
    const b = button(label, () => choose(key), key);
    const hot = Object.keys(shortcuts).find((k) => shortcuts[k] === key);
    b.title = `${label} (${hot.toUpperCase()})`;
    modes.set(key, b);
    rack.append(b);
  }
  rack.append(node("i", "divider"), undo, redo, find);
  zoom.append(
    button("Zoom out", () => board.scale(0.8), "minus", true),
    percent,
    button("Zoom in", () => board.scale(1.25), "plus", true),
    button("Fit board", () => trace.fit(), "fit", true),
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
    if (store.active) return trace.open();
    if (!store.ready) return store.show();
    if (store.remote) return reconcile(root, store, notice);
    if (store.dirty) review(root, store, notice);
  }
  function statusLine() {
    if (store.active) return "Private · Cleared on reload";
    if (store.busy) return "Publishing…";
    if (store.error) return store.error;
    if (store.remote) return "Shared edits waiting";
    if (store.dirty) return "Draft · this window only";
    if (!store.ready) return "Reading…";
    return store.revision ? `Shared · r${store.revision}` : "Not yet published";
  }
  function updateStatus() {
    const focused = document.activeElement;
    status.textContent = status.title = statusLine();
    status.classList.toggle("ck-alert", !!store.error || store.remote);
    trace.refresh();
    archive.hidden = present.hidden = publish.hidden = !!store.active;
    archive.disabled = store.busy || archive.hidden;
    find.disabled = store.busy || !store.items.length;
    present.disabled = find.disabled || present.hidden;
    undo.disabled = store.busy || !store.past.length;
    redo.disabled = store.busy || !store.future.length;
    publishStatus();
    for (const [key, b] of modes) {
      b.disabled = store.busy;
      b.setAttribute("aria-pressed", String(key === tool));
    }
    if (head.contains(focused) && focused.disabled) board.focused();
  }
  function publishStatus() {
    revert.hidden = !!store.active || !store.dirty;
    revert.disabled = store.busy;
    const label = !store.ready ? "Retry" : store.remote ? "Review edits" : "Publish";
    publish.querySelector("span").textContent = label;
    publish.title = publish.ariaLabel = label;
    publish.disabled = store.busy || (store.ready && !store.remote && !store.dirty);
  }
  function contextual() {
    if (actions.contains(document.activeElement)) board.focused();
    actions.replaceChildren();
    view.dataset.tool = tool;
    intro.update(store, tool);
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
        node(
          "span",
          "hint",
          selected.size ? "Choose the destination card · / to find" : "Choose the starting card · / to find",
        ),
        button("Cancel", () => choose("select")),
      );
    if (!selected.size) return actions.append(node("span", "hint", hint()));
    selectionActions();
  }
  function hint() {
    if (!store.items.length) return "Double-click to write　·　Drag to pan　·　Scroll to zoom";
    if (store.active) return "Edit this sheet freely　·　Compare to bring changes back";
    return "Select a card to ask an agent　·　Shift-drag to group";
  }
  function hasNeighbors(card) {
    return card.type === "card" && store.items.some((v) => v.from === card.id || v.to === card.id);
  }
  function singleActions(item) {
    if (item.type === "stroke") return;
    actions.append(button(item.source ? "Read & annotate" : "Edit", () => edit(item), "pen"));
    if (item.type === "card") actions.append(button("Connect", () => choose("link"), "link"));
  }
  function selectionActions() {
    const rows = selection(),
      first = rows[0];
    if (rows.length === 1) singleActions(first);
    else actions.append(node("small", "selection-count", `${rows.length} selected`));
    if (rows.filter((v) => v.type === "card").length > 1) actions.append(button("Tidy", tidy, "grid"));
    if (!store.active && rows.some((v) => v.type !== "stroke")) {
      const inquire = button("Ask", () => ask(), "ask");
      inquire.title = "Draft a question for an agent (A)";
      inquire.classList.add("ck-inquire");
      actions.append(inquire);
    }
    if (rows.length === 1 && hasNeighbors(first)) {
      const group = button("Select connected cards", () => locate([first.id], true), "neighborhood", true);
      group.title = "Select this card, its neighbors and their links (G)";
      actions.append(group);
    }
    if (rows.some((v) => v.type !== "link")) actions.append(button("Duplicate", duplicate, "evidence", true));
    actions.append(button(`Delete ${rows.length}`, remove, "trash", true));
  }
  function refresh(reset = false) {
    if (reset) {
      flash.textContent = "";
      board.cancel();
      selected.clear();
      tool = "select";
    }
    if (!visible) return;
    updateStatus();
    contextual();
    board.draw();
    if (reset || initial) {
      trace.fit();
      initial = false;
    }
    if (store.remote && !stale) notice("A new version is available. Review edits to combine.");
    stale = store.remote;
  }
  function restore(items, revision) {
    if (!visible || board.dragging() || store.busy || store.remote || !store.ready || items.length > 1000) return false;
    tool = "select";
    commit(items, []);
    trace.fit();
    notice(`From r${revision} · ${store.dirty ? "Draft only" : "Same as the shared board"} · Undo to return`);
    return true;
  }
  function locate(ids, neighbors = false) {
    const desired = new Set(ids),
      rows = store.items.filter((v) => desired.has(v.id));
    if (!rows.length || rows.length !== desired.size) return notice("The board changed. Find the item again.");
    tool = "select";
    pick(neighbors ? withNeighbors(store.items, rows) : desired);
    const scope = withEnds(selection());
    board.fit(
      store.items.filter((v) => scope.has(v.id)),
      1.35,
    );
    updateStatus();
    board.focused();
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
    const { past, future } = store;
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
    trace.fit();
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
        if (automatic) trace.fit();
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
      z: () => (shift ? history(store.future, store.past) : history(store.past, store.future)),
      y: () => history(store.future, store.past),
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
      "/": () => find.click(),
      r: () => archive.click(),
      t: () => present.click(),
      g: () => (selected.size ? locate(selected, true) : notice("Select a card or connection first.")),
      i: trace.open,
      a: askSelected,
      "?": () => help(root),
      " ": () => board.space(true),
      f: () => trace.fit(),
      delete: remove,
      backspace: remove,
      enter: () => edit(selection()[0]),
      escape: cancel,
    };
    return Object.hasOwn(misc, key) ? misc[key] : null;
  }
  function askSelected() {
    if (store.active) return notice("Return to your draft to ask an agent.");
    if (!selection().some((v) => v.type !== "stroke")) return notice("Choose a card or connection to ask about.");
    ask();
  }
  function nudge([x, y], amount) {
    commit(store.items.map((v) => (selected.has(v.id) ? translated(v, x * amount, y * amount) : v)));
  }
  root.onkeydown = (e) => {
    e.stopPropagation();
    if (e.target.closest("dialog, select, input") || e.isComposing || e.altKey) return;
    if (e.key === " " && e.target.closest("button")) return;
    if (e.key !== "Escape" && (board.dragging() || store.busy)) return;
    const fn = keyAction(e.key.toLowerCase(), e);
    if (fn) {
      e.preventDefault();
      fn();
    }
  };
  // WebKit pointer clicks need not focus buttons. A live refresh can
  // also remove the originating control while a dialog is open.
  function returnFocus(e) {
    const lost =
      document.activeElement === document.body || (e.type === "close" && e.target.contains(document.activeElement));
    if (visible && !root.inert && lost && !root.querySelector("dialog[open]")) board.focused();
  }
  root.addEventListener("close", returnFocus, true);
  root.addEventListener("click", returnFocus);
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
      trace.close();
      root.querySelectorAll("dialog[open]").forEach((d) => d.close());
      store.hide();
      return;
    }
    refresh();
    store.show();
    if (Array.isArray(cards) && cards.length) {
      if (store.active && !store.switchTo(null)) return notice("Finish editing before bringing papers to the draft.");
      place(cards);
    }
    board.focused();
  };
}
