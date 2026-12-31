import "./reading.css";
import { research } from "./study.js";
import { deskMaterials, lampSwitch } from "./reading-art.js";
import { titles } from "./places.js";
import { captureQuote, locateQuote, renderQuotes } from "./marginalia.js";

const label = (c) => titles[c.kind] || c.kind;
const title = (c) => c.title || c.ref;
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = `rd-${cls}`;
  if (text) n.textContent = text;
  return n;
}
function row(cls, ...children) {
  const n = el("div", cls);
  n.append(...children);
  return n;
}
function button(text, onclick, cls, hint) {
  const b = el("button", cls, text);
  b.type = "button";
  b.onclick = onclick;
  if (hint) {
    b.title = hint;
    b.setAttribute("aria-label", hint);
  }
  return b;
}
function search(hint, oninput) {
  const b = el("input", "search");
  b.type = "search";
  b.placeholder = hint;
  b.setAttribute("aria-label", hint);
  b.oninput = oninput;
  return b;
}
function match(input, ...values) {
  const haystack = values.join(" ").toLowerCase();
  return input.value
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((term) => haystack.includes(term));
}
function catalogue(api, refs, choose, side) {
  const cards = api.shelf(),
    bag = new Set(api.getBag().map((c) => c.ref));
  const tabs = row("tabs"),
    list = row("list"),
    input = search("Search titles, text or references…", refresh);
  let filter = "All";
  const labels = ["All", "Bag", ...new Set(cards.filter((c) => !bag.has(c.ref)).map(label))];
  const target = row("tabs");
  function sync() {
    [...tabs.children].forEach((b, i) => b.setAttribute("aria-pressed", String(labels[i] === filter)));
    [...target.children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === side)));
  }
  function entry(card, held) {
    const b = button("", () => choose(card, side), "entry", `${title(card)} · ${card.ref}`);
    const here = refs.indexOf(card.ref);
    const line = [label(card), held && "Bag", here >= 0 && ["I", "II"][here]].filter(Boolean).join(" · ");
    b.append(el("small", "caps", line), el("strong", null, title(card)), el("span", null, card.subtitle || card.ref));
    if (here >= 0) b.setAttribute("aria-current", "true");
    return b;
  }
  function refresh() {
    sync();
    list.replaceChildren();
    for (const card of cards) {
      const held = bag.has(card.ref);
      if (filter === "Bag" ? !held : filter !== "All" && label(card) !== filter) continue;
      if (!match(input, label(card), card.title, card.subtitle, card.ref, card.body)) continue;
      list.append(entry(card, held));
    }
    if (!list.childElementCount)
      list.append(
        el(
          "p",
          null,
          filter === "Bag" && !bag.size ? "Your bag is empty. Choose Carry on either page." : "No matching papers.",
        ),
      );
    list.scrollTop = 0;
  }
  for (const item of labels)
    tabs.append(
      button(item, () => {
        filter = item;
        refresh();
      }),
    );
  ["Page I", "Page II"].forEach((name, i) =>
    target.append(
      button(name, () => {
        side = i;
        sync();
      }),
    ),
  );
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) list.querySelector("button")?.click();
  };
  refresh();
  return [input, tabs, row("between", el("span", "caption", "Open on"), target), list];
}

function citation(p) {
  const c = row("citation", el("strong", null, p.title), el("blockquote", null, p.quote), el("code", null, p.ref));
  return c;
}
function journal(notes, edit, visit) {
  const list = row("list"),
    input = search("Find a passage or note…", refresh);
  function refresh() {
    list.replaceChildren();
    for (const n of notes) {
      const other = n.other ?? {};
      if (!match(input, n.title, n.quote, n.note, n.ref, other.title, other.quote, other.ref)) continue;
      const entry = row("slip", citation(n));
      if (n.other) entry.append(citation(n.other));
      if (n.note) entry.append(el("p", null, n.note));
      entry.append(
        row(
          "between",
          button("Edit", () => edit(n)),
          button(n.other ? "Read both →" : "Read passage →", () => visit(n), "primary"),
        ),
      );
      list.append(entry);
    }
    if (!list.childElementCount)
      list.append(
        el(
          "p",
          null,
          notes.length
            ? "No matching notes."
            : "Select text on either page to annotate it, or compare it with a second passage.",
        ),
      );
  }
  refresh();
  return [input, list];
}
function editor(n, save, remove) {
  const box = row("quotes", citation(n));
  if (n.other) box.append(citation(n.other));
  const text = el("textarea");
  text.placeholder = "Write a note, or just keep the highlight…";
  text.defaultValue = n.note ?? "";
  text.maxLength = 4000;
  text.setAttribute("aria-label", "Note");
  const actions = row("between");
  if (remove) {
    const del = button(
      "Delete",
      () => {
        del.textContent = "Confirm delete";
        del.onclick = remove;
      },
      "delete",
    );
    actions.append(del);
  }
  const submit = button("Save note", () => save({ ...n, note: text.value }), "primary");
  actions.append(submit);
  text.onkeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.isComposing) submit.click();
  };
  return [box, text, actions];
}

function nativeText(card, plain, refresh) {
  const pi = window.applePi;
  const idea = /^state:workspace\/ideas\/[a-z0-9-]+@\d+$/.test(card.ref);
  if (!pi?.render || !card.body) return;
  const rich = el("div", "rich");
  const toggle = button(
    "Source",
    () => setSource(!rich.hidden),
    "mode",
    "Switch between formatted reading and source text",
  );
  toggle.hidden = true;
  rich.hidden = true;
  plain.before(rich);
  let source = false;
  function setSource(value) {
    source = value;
    rich.hidden = source || !rich.querySelector(".view-md");
    plain.hidden = !rich.hidden;
    toggle.hidden = !rich.querySelector(".view-md");
    toggle.textContent = source ? "Read" : "Source";
    refresh();
  }
  const observer = new MutationObserver(() => setSource(source));
  observer.observe(rich, { childList: true, subtree: true, characterData: true });
  // The host unmounts native components automatically when their enclosing
  // desk leaves the document. A return must restore the selected mode too.
  function resume() {
    if (rich.hasChildNodes()) return;
    try {
      pi.render(rich, { type: "Markdown", props: { text: card.body, external: !idea || !!card.external } });
    } catch {
      toggle.hidden = rich.hidden = true;
      plain.hidden = false;
    }
  }
  resume();
  return {
    resume,
    toggle,
    rich,
    setSource,
    destroy() {
      observer.disconnect();
      try {
        pi.render(rich, null);
      } catch {
        /* the source stays usable even if the bridge was lost */
      }
    },
  };
}
function sheetTools(api, card, head) {
  const carry = button("", async () => {
    carry.disabled = true;
    try {
      await api.carry(card);
      sync();
    } finally {
      carry.disabled = false;
    }
  });
  function sync() {
    const held = api.getBag().some((c) => c.ref === card.ref);
    carry.textContent = held ? "In bag" : "Carry";
    carry.title = held ? "Put away" : "Carry in bag";
    carry.setAttribute("aria-pressed", String(held));
  }
  sync();
  head.append(carry);
  if (!card.local && window.applePi?.open)
    head.append(button("↗", () => window.applePi.open(card.ref), "open", `Open original · ${card.ref}`));
}
function page(card, index, ctx) {
  const { session, api, choose, edit } = ctx;
  const sheet = el("section", "sheet");
  const numeral = ["I", "II"][index];
  const head = row(
    "running",
    button(`${numeral}　${label(card)} ▾`, choose, "kind", `Choose paper for page ${numeral}`),
  );
  const plain = el("div", "plain", card.body),
    sub = el("div", "sub", card.subtitle);
  const body = el("article", "scroll");
  body.tabIndex = 0;
  body.setAttribute("aria-label", title(card));
  const progress = el("span", "progress"),
    ref = el("span", "ref", card.ref);
  ref.title = card.ref;
  const footer = row("colophon", ref, progress);
  const heading = el("h1", null, title(card));
  const content = row("content", heading, sub);
  if (card.note) content.append(el("aside", "pinned", card.note));
  content.append(plain);
  body.append(content);
  sheet.append(head, body, footer);
  let marks, timer, frame;
  let position = session.scroll[card.ref] || 0;
  const native = nativeText(card, plain, () => {
    mark();
    restore();
  });
  if (native) head.append(native.toggle);
  sheetTools(api, card, head);
  const root = () => (plain.hidden ? native.rich : plain);
  function mark() {
    marks?.destroy();
    const notes = session.notes.flatMap((n) => (n.other ? [n, n.other] : [n])).filter((n) => n.ref === card.ref);
    marks = renderQuotes(root(), notes, card.body, (p) => edit(session.notes.find((n) => n === p || n.other === p)));
  }
  function meter() {
    const fraction = body.scrollHeight <= body.clientHeight ? 1 : position;
    progress.textContent = `${Math.round(fraction * 100)}%`;
    footer.style.setProperty("--rd-read", `${fraction * 100}%`);
  }
  function restore() {
    body.scrollTop = position * (body.scrollHeight - body.clientHeight);
    meter();
  }
  body.onscroll = () => {
    const distance = body.scrollHeight - body.clientHeight;
    if (distance <= 0) return;
    position = body.scrollTop / distance;
    session.scroll[card.ref] = position;
    meter();
    clearTimeout(timer);
    timer = setTimeout(() => session.save(), 250);
  };
  const resize = new ResizeObserver(restore);
  resize.observe(content);
  resize.observe(body);
  function find(p) {
    let result = locateQuote(root(), p, card.body);
    if (!result.range && plain.hidden) {
      native.setSource(true);
      result = locateQuote(plain, p, card.body);
    }
    if (!result.range) return result.reason || "Passage no longer found in this edition.";
    const r = result.range.getBoundingClientRect();
    body.scrollTop += r.top - body.getBoundingClientRect().top - Math.max(10, (body.clientHeight - r.height) / 2);
  }
  function jump(p) {
    // A late native mount must not displace a jump made on source text.
    if (native?.toggle.hidden) native.setSource(true);
    return find(p);
  }
  frame = requestAnimationFrame(() => {
    mark();
    restore();
  });
  return {
    card,
    sheet,
    body,
    mark,
    root,
    jump,
    destroy() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      resize.disconnect();
      marks?.destroy();
      native?.destroy();
    },
  };
}
function capture(pages) {
  const s = window.getSelection();
  if (!s?.rangeCount || s.isCollapsed) return;
  const node = s.getRangeAt(0).commonAncestorContainer;
  const leaf = pages.find((p) => p.root().contains(node));
  if (!leaf) return;
  const { card } = leaf;
  const quote = captureQuote(leaf.root(), card.body, s);
  if (!quote) return { error: "Choose source text to select this passage exactly." };
  if (quote.quote.length > 4000) return { error: "Select a shorter passage (4,000 characters or fewer)." };
  return { ref: card.ref, title: title(card), ...quote };
}

function study(root, api, session) {
  const stage = row("stage"),
    book = row("book"),
    tray = row("tray");
  const drawer = el("aside", "drawer");
  drawer.hidden = true;
  const veil = row("veil", drawer);
  veil.hidden = true;
  root.append(stage, veil);
  const status = el("div", "status");
  status.role = "status";
  stage.append(status);
  let timer, origin, first, selection, frame;
  let pages = [];
  function warn(message) {
    status.textContent = message;
    clearTimeout(timer);
    timer = setTimeout(() => (status.textContent = ""), 5000);
  }
  function dismiss() {
    drawer.hidden = veil.hidden = true;
    drawer.replaceChildren();
    stage.inert = false;
    origin?.focus({ preventScroll: true });
    origin = null;
  }
  function cancelPanel() {
    const draft = drawer.querySelector("textarea");
    if (draft && draft.value !== draft.defaultValue) {
      const close = button("Discard edits", dismiss, "delete");
      const head = drawer.firstChild;
      if (head.lastChild.classList.contains("rd-delete")) {
        draft.focus();
        return;
      }
      const original = [...head.children];
      head.replaceChildren(
        button("Keep editing", () => {
          head.replaceChildren(...original);
          draft.focus();
        }),
        close,
      );
      function reset() {
        head.replaceChildren(...original);
      }
      draft.oninput = reset;
      close.focus();
      return;
    }
    dismiss();
  }
  function panel(name, ...nodes) {
    origin ??= document.activeElement;
    stage.inert = true;
    drawer.hidden = veil.hidden = false;
    drawer.replaceChildren(
      row("between", el("h2", null, name), button("×", cancelPanel, "close", "Close drawer")),
      ...nodes,
    );
    drawer.scrollTop = 0;
    drawer.querySelector("input,textarea")?.focus();
  }
  veil.onclick = (e) => {
    if (e.target === veil) cancelPanel();
  };
  function choose(index = 0) {
    panel(
      "Catalogue",
      ...catalogue(
        api,
        session.refs,
        (card, side) => {
          const cards = pages.map((p) => p.card);
          const here = cards.findIndex((c) => c.ref === card.ref);
          if (here >= 0 && here !== side) cards.reverse();
          else cards[side] = card;
          dismiss();
          show(cards.filter(Boolean));
          pages[side]?.body.focus({ preventScroll: true });
        },
        index,
      ),
    );
  }
  function refresh() {
    for (const p of pages) p.mark();
    session.save();
    count();
  }
  function edit(note) {
    const index = session.notes.indexOf(note);
    panel(
      note.other ? "Comparison" : "Marginalia",
      ...editor(
        note,
        (n) => {
          if (index < 0) session.notes.unshift(n);
          else session.notes[index] = n;
          first = null;
          dismiss();
          refresh();
          update();
        },
        index < 0
          ? null
          : () => {
              session.notes.splice(index, 1);
              refresh();
              notes();
            },
      ),
    );
  }
  function visit(n) {
    const refs = n.other ? [n, n.other] : [n];
    const source = [...pages.map((p) => p.card), ...api.shelf()];
    const cards = refs.map((r) => source.find((c) => c.ref === r.ref));
    dismiss();
    if (cards.some((c) => !c)) {
      warn("A source is no longer on the shelf. Its quotation remains in Notes.");
      return;
    }
    if (!n.other) {
      const match = pages.find((p) => p.card.ref === n.ref);
      if (match) {
        const reason = match.jump(n);
        if (reason) warn(reason);
        return;
      }
      if (pages.length) cards.push(pages[0].card);
    }
    show(cards);
    requestAnimationFrame(() => {
      const errors = refs.map((r, i) => pages[i]?.jump(r)).filter(Boolean);
      if (errors.length) warn(errors.join(" "));
    });
  }
  function notes() {
    panel(
      "Notebook",
      el("span", "caption", "Private to this window · Use Keep to take a copy."),
      ...journal(session.notes, edit, visit),
    );
  }
  function show(cards) {
    pages.forEach((p) => p.destroy());
    session.refs = cards.map((c) => c.ref);
    pages = cards.map((card, i) => page(card, i, { session, api, choose: () => choose(i), edit }));
    book.replaceChildren(...pages.map((p) => p.sheet));
    if (!pages.length)
      book.append(
        row(
          "empty",
          el("h1", null, "The reading room"),
          button("Choose a paper", () => choose(), "primary"),
        ),
      );
    book.classList.toggle("rd-single", pages.length < 2);
    if (cards.length) session.save();
    update();
  }
  function clear() {
    first = null;
    window.getSelection()?.removeAllRanges();
    update();
  }
  function begin() {
    first = selection;
    window.getSelection()?.removeAllRanges();
    update();
  }
  function update() {
    selection = capture(pages);
    tray.replaceChildren();
    if (first) tray.append(button("×", clear, "close", "Cancel comparison"));
    if (selection?.error) {
      tray.append(el("span", null, selection.error));
      return;
    }
    if (!first && !selection) {
      tray.append(el("span", "hint", "Select text to annotate or compare"));
      return;
    }
    if (!selection) {
      tray.append(el("span", "hint", `Select another passage · “${first.quote.slice(0, 34)}…”`));
      return;
    }
    if (!first) {
      tray.append(
        button("Annotate", () => edit(selection), "accent"),
        button("Compare", begin),
      );
      return;
    }
    if (selection.ref === first.ref) {
      tray.append(el("span", null, "Choose a passage on a different paper."));
      return;
    }
    tray.append(button("Compare passages", () => edit({ ...first, other: selection }), "accent"));
  }
  function changed() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(update);
  }
  tray.onmousedown = (e) => e.preventDefault();
  function textSize(delta) {
    session.size = Math.min(24, Math.max(14, (session.size ?? 18) + delta));
    root.style.setProperty("--rd-size", `${session.size}px`);
    if (delta) session.save();
  }
  const notebook = button("", notes, "notebook");
  function count() {
    notebook.textContent = `Notes${session.notes.length ? " · " + session.notes.length : ""}`;
  }
  count();
  textSize(0);
  const mast = row(
    "mast",
    lampSwitch(root, session),
    row("brand", el("small", "caps", "Library"), el("strong", null, "Reading Room")),
    button("Catalogue", () => choose(first && first.ref === pages[0]?.card.ref ? 1 : 0), "catalogue"),
    button("←", api.back, "leave", "Back to research table"),
  );
  const tools = row(
    "tools",
    row(
      "sizes",
      button("A−", () => textSize(-1), null, "Smaller text"),
      button("A+", () => textSize(1), null, "Larger text"),
    ),
    tray,
    notebook,
    button("Keep", () => session.keep(), "keep", "Keep or restore a reading slip"),
  );
  stage.append(mast, book, tools);
  const shelf = api.shelf();
  const resume = session.refs.map((ref) => shelf.find((c) => c.ref === ref)).filter(Boolean);
  const missing = resume.length < session.refs.length;
  show(resume.length ? resume : shelf.slice(0, 2));
  if (missing) warn("A bookmarked paper is no longer on the shelf. Saved quotations remain in Notes.");
  if (session.drawer) choose();
  else (pages[0]?.body ?? notebook).focus({ preventScroll: true });
  document.addEventListener("selectionchange", changed);
  root.onkeydown = (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    if (!drawer.hidden) cancelPanel();
    else if (first || selection) clear();
    else return;
    e.stopPropagation();
    e.preventDefault();
  };
  return () => {
    document.removeEventListener("selectionchange", changed);
    root.onkeydown = null;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    pages.forEach((p) => p.destroy());
    root.replaceChildren();
  };
}
// Research shares only the lamp and type size with the reading slip. Its
// text is always rendered as external Markdown, even on a pinned idea.
const researchText = (card, plain, refresh) => nativeText({ ...card, external: true }, plain, refresh);
export function reading(root, api, session) {
  root.classList.add("reading-room");
  root.hidden = true;
  let room, table;
  function hide() {
    if (room) room();
    else table?.detach();
    room = null;
    root.hidden = true;
  }
  function marginalia() {
    hide();
    root.hidden = false;
    room = study(root, { ...api, back: open }, session);
  }
  function open() {
    if (room) hide();
    root.hidden = false;
    if (!table) {
      deskMaterials(root);
      table = research(root, { ...api, nativeText: researchText }, session, marginalia);
    }
    table.attach();
  }
  function refresh(first) {
    if (root.hidden) return;
    if (room && !session.refs.length && first) marginalia();
    else if (!room) table?.refresh();
  }
  return { open, hide, marginalia, refresh };
}
