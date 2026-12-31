import "./paper.css";
import { drawProof } from "./gallery-prints.js";
import { place, titles } from "./places.js";
const labels = { ...titles, print: "Gallery print", bag: "Bag", table: "Table" };
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = `pf-${cls}`;
  if (text) n.textContent = text;
  return n;
};
function button(text, click, cls) {
  const b = el("button", cls, text);
  b.type = "button";
  b.onclick = click;
  return b;
}
function field(tag, hint) {
  const input = el(tag);
  input.placeholder = hint;
  input.setAttribute("aria-label", hint);
  if (tag === "input") input.type = "search";
  return input;
}
function filter(input, rows) {
  const terms = input.value.trim().toLowerCase().split(/\s+/);
  return rows.filter((row) => terms.every((term) => row.search.includes(term)));
}
const same = (a, b) => a.ref === b.ref && a.body === b.body && a.title === b.title && a.subtitle === b.subtitle;
const title = (c) => c.title || c.ref;
const source = (c) => labels[c.kind] || c.kind;
function indexEntry(card, choose) {
  const b = button("", () => choose(card), "entry");
  b.append(
    el("small", "caption", source(card)),
    el("strong", null, title(card)),
    el("span", null, card.note || card.subtitle),
  );
  b.title = `${title(card)} · ${card.ref}`;
  return b;
}
function catalog(cards, choose, empty, current) {
  const rows = cards.map((card) => ({
    card,
    search: [card.ref, source(card), card.title, card.subtitle, card.body, card.note].join(" ").toLowerCase(),
  }));
  const box = el("section", "index"),
    input = field("input", "Find in these papers"),
    list = el("div", "results");
  function refresh() {
    const matches = filter(input, rows);
    list.replaceChildren();
    if (!matches.length) list.append(el("p", null, rows.length ? "No papers match." : empty));
    for (const { card } of matches) {
      const b = indexEntry(card, () => {
        current = card;
        list.querySelector("[aria-current]")?.removeAttribute("aria-current");
        b.setAttribute("aria-current", "true");
        choose(card);
      });
      if (sameEntry(current, card)) b.setAttribute("aria-current", "true");
      list.append(b);
    }
    list.scrollTop = 0;
  }
  input.oninput = refresh;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) list.querySelector("button")?.click();
  };
  box.append(input, list);
  refresh();
  return box;
}
function proof(page, card) {
  if (card.coffeePrint instanceof HTMLCanvasElement) {
    const copy = el("canvas", "proof");
    copy.width = card.coffeePrint.width;
    copy.height = card.coffeePrint.height;
    copy.setAttribute("aria-label", title(card));
    copy.getContext("2d").drawImage(card.coffeePrint, 0, 0);
    page.append(copy);
    return;
  }
  if (!card.ref.startsWith("gallery:waterline:")) return;
  const canvas = el("canvas", "proof");
  canvas.width = 480;
  canvas.height = 640;
  canvas.setAttribute("aria-label", title(card));
  if (drawProof(canvas.getContext("2d"), card.ref)) page.append(canvas);
}
// A shared note carries ordinary quoted text. Only jump to a passage if
// exactly one matching span survives in the visible source excerpt.
function annotation(card, text, comparing) {
  const slip = el("aside", null, card.note);
  if (comparing) return slip;
  const quote = card.note.match(/^> [^\n]*(?:\n> [^\n]*)*/m)?.[0].replace(/^> /gm, "");
  if (!quote?.trim()) return slip;
  const body = text.textContent;
  const offset = body.indexOf(quote);
  if (offset < 0 || offset !== body.lastIndexOf(quote)) {
    slip.append(
      el("small", null, offset < 0 ? "Quote not found in this excerpt." : "Multiple matches in this excerpt."),
    );
    return slip;
  }
  const mark = el("mark", null, quote);
  text.replaceChildren(body.slice(0, offset), mark, body.slice(offset + quote.length));
  slip.append(button("Find quote ↓", () => mark.scrollIntoView({ block: "center" }), "link"));
  return slip;
}
function sourceLinks(head, card, ctx) {
  if (card.local) return;
  const decision = /^decision:(\d+)@(\d+)$/.exec(card.ref);
  if (decision) head.append(button("Decision table", () => ctx.decision(+decision[1], +decision[2]), "link"));
  if (window.applePi?.open) head.append(button("Open source ↗", () => window.applePi.open(card.ref), "link"));
}
function leaf(card, ctx, comparing) {
  const page = el("article", "page");
  const head = el("header");
  head.append(el("span", "caption", source(card)));
  sourceLinks(head, card, ctx);
  const text = el("div", "body", card.body);
  page.tabIndex = 0;
  const warning = ctx.getData().errors?.[card.kind];
  if (warning) page.append(el("strong", "warning", warning));
  page.append(head, el("h2", null, title(card)), el("div", "sub", card.subtitle), el("code", null, card.ref));
  proof(page, card);
  if (card.note) page.append(annotation(card, text, comparing));
  page.append(text);
  const people = el("footer");
  for (const id of card.agents) {
    const p = ctx.getPeople().get(id);
    if (p) people.append(button(`Visit ${p.name}`, () => ctx.visit(id), "link"));
  }
  if (people.childElementCount) page.append(people);
  return page;
}

// A pin can supply its own kind. Only the immutable workspace manuscript is
// trusted to embed views; correspondence and carried transcripts are inert.
function formatPaper(page, card, status) {
  const idea = /^state:workspace\/ideas\/[a-z0-9-]+@\d+$/.test(card.ref);
  const prose = idea || card.ref.startsWith("message:") || (card.ref.startsWith("entry:") && card.markdown === true);
  const pi = window.applePi;
  if (!prose || !pi?.render || !card.body) return;
  const source = page.querySelector(".pf-body");
  let rich;
  const toggle = button(
    "Formatted",
    () => {
      status.textContent = "";
      if (rich) plain();
      else format();
    },
    "format",
  );
  toggle.title = "Switch between original text and formatted reading";
  function plain() {
    if (!rich) return;
    const mount = rich;
    rich = null;
    toggle.textContent = "Formatted";
    mount.remove();
    try {
      pi.render(mount, null);
    } catch {
      // Even a broken bridge must not strand the reader or block navigation.
      toggle.hidden = true;
    }
  }
  function format() {
    rich = el("div", "rich");
    source.before(rich);
    toggle.textContent = "Source text";
    try {
      pi.render(rich, { type: "Markdown", props: { text: card.body, external: !idea || card.external === true } });
    } catch {
      plain();
      toggle.hidden = true;
    }
  }
  // A matched quotation opens on the highlighted original. If the reader
  // subsequently switches modes, restore it before scrolling to the mark.
  const jump = page.querySelector("aside button");
  if (jump) jump.addEventListener("click", plain, true);
  else format();
  return { toggle, plain };
}

// Mark differing runs in the displayed text, never in the source. Bound the
// comparison matrix even if two very large documents were picked.
const wordsOf = (text) => text.match(/\s+|[\p{L}\p{N}_]+|./gu) ?? [];
const linesOf = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
function matches(left, right) {
  const n = left.length,
    m = right.length;
  if ((n + 1) * (m + 1) > 1_000_000 || n + m > 10_000) return;
  const size = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      size[i][j] = left[i] === right[j] ? 1 + size[i + 1][j + 1] : Math.max(size[i + 1][j], size[i][j + 1]);
    }
  }
  const pairs = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (left[i] === right[j]) pairs.push([i++, j++]);
    else if (size[i + 1][j] >= size[i][j + 1]) i++;
    else j++;
  }
  pairs.push([n, m]);
  return pairs;
}
function changes(bodies, tokenize) {
  const words = bodies.map((b) => tokenize(b.textContent));
  const pairs = matches(...words);
  if (!pairs) return;
  const parts = bodies.map(() => document.createDocumentFragment());
  const stops = [];
  let from = [0, 0];
  for (const pair of pairs) {
    if (pair.some((end, k) => end !== from[k])) {
      stops.push(
        parts.map((part, k) => {
          const mark = el("mark", null, words[k].slice(from[k], pair[k]).join(""));
          part.append(mark);
          return mark;
        }),
      );
    }
    pair.forEach((end, k) => {
      if (end < words[k].length) parts[k].append(words[k][end]);
    });
    from = pair.map((n) => n + 1);
  }
  bodies.forEach((body, k) => {
    parts[k].normalize();
    body.replaceChildren(parts[k]);
  });
  return stops;
}
export function markChanges(bodies) {
  return changes(bodies, wordsOf) ?? changes(bodies, linesOf);
}
function markComparison(pages, actions, status) {
  const bodies = pages.map((p) => p.querySelector(".pf-body"));
  const stops = markChanges(bodies);
  if (!stops?.length) {
    status.textContent = stops ? "Same body text" : "Text too long to mark changes";
    return;
  }
  let current = -1;
  const next = button(`Changes · ${stops.length}`, () => {
    for (const mark of stops[current] ?? []) mark.classList.remove("pf-here");
    current = (current + 1) % stops.length;
    for (const mark of stops[current]) {
      mark.classList.add("pf-here");
      mark.scrollIntoView({ block: "center" });
    }
    next.textContent = `Next · ${current + 1}/${stops.length}`;
  });
  next.title = "Jump to the next change in body text";
  actions.insertBefore(next, actions.lastChild);
}

function addressBook(ctx, cards, refresh) {
  const chosen = new Map(),
    people = ctx.getPeople();
  const involved = new Set(cards.flatMap((c) => c.agents));
  const rows = Array.from(people.values(), (p) => ({ id: p.id, name: p.name, search: p.name.toLowerCase() }));
  rows.sort((a, b) => Number(involved.has(b.id)) - Number(involved.has(a.id)) || a.name.localeCompare(b.name));
  const box = el("div", "addresses"),
    input = field("input", "Find a recipient"),
    list = el("div", "names"),
    to = el("strong");
  function update() {
    list.replaceChildren();
    const matches = filter(input, rows);
    if (!matches.length) list.append(el("p", null, "No matching people."));
    for (const { id, name } of matches) {
      const label = el("label"),
        check = el("input");
      check.type = "checkbox";
      check.checked = chosen.has(id);
      check.onchange = () => {
        if (check.checked) chosen.set(id, name);
        else chosen.delete(id);
        to.textContent = `To: ${[...chosen.values()].join(", ") || "Choose people"}`;
        refresh();
      };
      label.append(check, el("span", null, name));
      if (involved.has(id)) label.append(el("small", null, "On paper"));
      list.append(label);
    }
  }
  to.textContent = "To: Choose people";
  input.oninput = update;
  update();
  box.append(to, input, list);
  return { box, chosen };
}
function describe(card) {
  const content = card.local ? [title(card), card.ref, card.body] : [title(card), card.ref];
  return `${card.local ? "Office snapshot" : "Reference"}:\n${content.join("\n").replace(/^/gm, "> ")}`;
}
function letter(ctx, cards, quote, drafts) {
  const key = JSON.stringify(cards.map((c) => c.ref));
  const input = field("textarea", "What would you like to ask?"),
    status = el("div", "status");
  const submit = button("Offer draft", offer, "primary");
  const { box, chosen } = addressBook(ctx, cards, refresh);
  let version = 0;
  function refresh() {
    version++;
    status.textContent = "";
    submit.disabled = !chosen.size;
  }
  async function offer() {
    const attempt = ++version;
    submit.disabled = true;
    status.textContent = "Checking recipients…";
    try {
      const { trajectories } = await window.applePi.state();
      if (attempt !== version || !submit.isConnected || submit.closest("[hidden],[inert]")) return;
      const names = new Map(trajectories.map((p) => [p.id, p.name]));
      for (const [id, name] of chosen) {
        if (names.get(id) !== name) throw new Error(`${name} changed. Reopen the draft and choose again.`);
      }
      const text = [input.value.trim(), ...cards.map(describe)].filter(Boolean).join("\n\n");
      const refs = [...new Set(cards.filter((c) => !c.local).map((c) => c.ref))];
      window.applePi.draft(text, { to: [...chosen.values()], refs });
      status.textContent = "Check recipients before sending. Append keeps your composer’s previous recipients.";
    } catch (error) {
      if (attempt === version) status.textContent = error.message;
    } finally {
      if (attempt === version) submit.disabled = false;
    }
  }
  const prior = drafts.get(key) ?? "";
  input.value = prior.endsWith(quote) ? prior : [prior, quote].filter(Boolean).join("\n\n");
  input.oninput = () => {
    if (input.value) drafts.set(key, input.value);
    else drafts.delete(key);
    refresh();
  };
  status.role = "status";
  refresh();
  const preview = el("details");
  preview.append(
    el("summary", null, "Included below your message"),
    el("div", "body", cards.map(describe).join("\n\n")),
  );
  return [box, input, preview, submit, status];
}

function changedPin(a, b) {
  return ["note", "title", "kind", "local"].some((key) => a?.[key] !== b?.[key]);
}
function pinSlip(ctx, card, quote, room, saved) {
  const pin = ctx.getPins().find((p) => p.ref === card.ref);
  const note = field("textarea", "Write a note for the table…");
  const count = el("span"),
    row = el("footer"),
    status = el("div", "status");
  const put = button(pin ? "Update pin" : "Pin here", () => save(false), "primary");
  const remove = button("Remove pin", () => save(true));
  status.role = "status";
  note.value = [pin?.note, quote].filter(Boolean).join("\n\n");
  function sync() {
    count.textContent = `${note.value.length} / 2000`;
    put.disabled = note.value.length > 2000;
  }
  note.oninput = sync;
  sync();
  async function save(removing) {
    put.disabled = remove.disabled = note.readOnly = true;
    status.textContent = "Saving…";
    try {
      const current = ctx.getPins().find((p) => p.ref === card.ref);
      if (changedPin(current, pin)) throw new Error("The pin changed. Copy your note and reopen it to review.");
      if (removing) await ctx.remove(pin);
      else await ctx.put(card, note.value);
      if (put.isConnected) saved(removing ? "Removed pin" : `Pinned in ${room}`);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      remove.disabled = note.readOnly = false;
      sync();
    }
  }
  row.append(put);
  if (pin) row.append(remove);
  return [
    el("strong", null, title(card)),
    el(
      "div",
      null,
      `Shared with the workspace. The ${room} table keeps this title, reference and note. The source can change.`,
    ),
    note,
    count,
    row,
    status,
  ];
}
function pick(ctx, card, choose) {
  const cards = [...ctx.getBag(), ...ctx.getPins(), ...Object.values(ctx.getData()).filter(Array.isArray).flat()];
  const seen = new Map();
  const choices = cards.filter((c) => {
    if (same(c, card) || sameEntry(seen.get(c.ref), c)) return false;
    seen.set(c.ref, c);
    return true;
  });
  const path = card.ref.replace(/@\d+$/, "");
  const edition = (c) => c.ref.replace(/@\d+$/, "") === path;
  choices.sort((a, b) => Number(edition(b)) - Number(edition(a)));
  return catalog(choices, choose, "No other papers available.");
}
function sameEntry(a, b) {
  return a && same(a, b);
}
function selection(pages) {
  const s = window.getSelection();
  if (!s?.rangeCount || s.isCollapsed) return "";
  const node = s.getRangeAt(0).commonAncestorContainer;
  const page = pages.find(
    (p) => p.querySelector(".pf-body").contains(node) || p.querySelector(".pf-rich")?.contains(node),
  );
  if (!page) return "";
  // Never present a reformatted passage or a live view's output as source.
  const body = page.querySelector(".pf-body");
  const value = body.contains(node) ? s.getRangeAt(0).toString() : s.toString();
  if (!body.textContent.includes(value)) return null;
  const quote = value.replace(/^/gm, "> ");
  return pages.length === 1 ? quote : `From ${page.querySelector("code").textContent}:\n${quote}`;
}
const empty = {
  bag: "Your bag is empty. Choose Carry on a paper to bring it here.",
  table: "Nothing pinned here yet. Open a paper from your bag and choose Pin.",
};

export function paper(root, ctx) {
  root.classList.add("folio");
  // Keep edits when walking to a different desk. Never retain recipients.
  const drafts = new Map();
  let kind, first, second, index, collection, reading;
  const frame = el("div", "frame"),
    bar = el("div", "bar"),
    spread = el("div", "spread"),
    actions = el("div", "actions");
  const status = el("div", "status"),
    drawer = el("section", "drawer");
  status.role = "status";
  frame.append(bar, spread, actions, status);
  root.append(frame, drawer);
  let origin;
  function dismiss() {
    drawer.hidden = true;
    drawer.replaceChildren();
    frame.inert = false;
    origin?.focus();
    origin = null;
  }
  function panel(name, ...nodes) {
    origin = document.activeElement;
    frame.inert = true;
    const head = el("header");
    head.append(el("strong", null, name), button("Back", dismiss));
    drawer.hidden = false;
    drawer.replaceChildren(head, ...nodes);
    drawer.scrollTop = 0;
    drawer.querySelector("input,textarea")?.focus();
  }
  function inspecting() {
    return frame.classList.contains("pf-browse");
  }
  function browse() {
    frame.classList.add("pf-browse");
    index.querySelector("input").focus();
  }
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    if (!drawer.hidden) dismiss();
    else if (second) read(first);
    else if (inspecting() && first) read(first);
    else return;
    e.stopPropagation();
    e.preventDefault();
  });
  function navigation() {
    const room = place(ctx.zone()).name;
    const location = el("strong", "place", room);
    const sourceKind = collection || "bag";
    const buttons = [...new Set([sourceKind, "bag", "table"])].map((key) => {
      const b = button(labels[key] || key, () => show(key));
      b.setAttribute("aria-pressed", String(kind === key));
      return b;
    });
    const toggle = button("Index", browse, "browse-button");
    const close = button("×", ctx.close, "close");
    close.setAttribute("aria-label", "Close papers");
    bar.replaceChildren(location, ...buttons, toggle, close);
  }
  function pin(quote) {
    const room = place(ctx.zone()).name;
    panel(
      `${room} table`,
      ...pinSlip(ctx, first, quote, room, (message) => {
        dismiss();
        if (kind === "table")
          show(
            "table",
            ctx.getPins().find((p) => p.ref === first.ref),
          );
        else {
          tools();
          actions.children[1].focus();
        }
        status.textContent = message;
      }),
    );
  }
  function bag() {
    const held = ctx.getBag().some((c) => c.ref === first.ref);
    const b = button(
      held ? "Remove from bag" : "Carry",
      async () => {
        const card = first;
        b.disabled = true;
        try {
          if (ctx.getBag().some((c) => c.ref === card.ref) !== held)
            throw new Error("Your bag changed. Reopen the paper.");
          await ctx.carry(card);
          if (!b.isConnected) return;
          if (kind === "bag") show("bag");
          else {
            tools();
            actions.querySelector("button").focus();
          }
          status.textContent = held ? "Removed from bag." : "Added to bag.";
        } catch (error) {
          status.textContent = error.message;
        } finally {
          b.disabled = false;
        }
      },
      "primary",
    );
    return b;
  }
  function compare() {
    panel(
      "Choose a second paper",
      pick(ctx, first, (c) => {
        dismiss();
        read(first, c);
      }),
    );
  }
  function tools() {
    const pages = Array.from(spread.querySelectorAll(":scope > .pf-page"));
    const quote = () => selection(pages);
    function withQuote(open) {
      return () => {
        const value = quote();
        if (value === null) {
          status.textContent = "That selection differs from the original. Choose Source text to quote it exactly.";
          return;
        }
        status.textContent = "";
        open(value);
      };
    }
    const draft = button(
      second ? "Draft with both" : "Draft",
      withQuote((value) => panel("Message draft", ...letter(ctx, second ? [first, second] : [first], value, drafts))),
    );
    const bundle = second ? [first, second] : [first];
    const layOut = button(second ? "Lay out both" : "Whiteboard", () => ctx.layOut(bundle));
    layOut.title = "Place titles and references in a whiteboard draft · Not published";
    const pinLabel = ctx.getPins().some((p) => p.ref === first.ref) ? "Edit pin" : "Pin";
    const attach = button(pinLabel, withQuote(pin));
    for (const b of [attach, draft])
      b.onmousedown = (e) => {
        if (quote() !== "") e.preventDefault();
      };
    if (second) {
      actions.replaceChildren(
        button("Done", () => read(first)),
        button("Replace", compare),
        layOut,
        draft,
      );
      // Adjacent editions benefit from a diff. Unrelated sources deserve a
      // clean first read rather than a page full of highlighted punctuation.
      const edition = (c) => c.ref.replace(/@\d+$/, "");
      if (edition(first) === edition(second)) markComparison(pages, actions, status);
      else {
        const diff = button("Mark changes", () => {
          diff.remove();
          markComparison(pages, actions, status);
        });
        actions.insertBefore(diff, draft);
      }
    } else {
      actions.replaceChildren(
        bag(),
        attach,
        button("Compare", compare),
        button("Bindery", () => ctx.explore("bindery", null, first)),
        layOut,
        draft,
        ...(reading ? [reading.toggle] : []),
        el("span", "hint", "Select text to quote in a pin or draft."),
      );
    }
  }
  function read(a, b) {
    const previous = a === first ? spread.querySelector("article")?.scrollTop : 0;
    reading?.plain();
    reading = null;
    first = a;
    second = b;
    status.textContent = "";
    actions.replaceChildren();
    frame.classList.toggle("pf-compare", !!b);
    frame.classList.toggle("pf-browse", !a);
    if (!a) {
      spread.replaceChildren(index);
      return;
    }
    const page = leaf(a, ctx, !!b);
    if (b) {
      const pair = [page, leaf(b, ctx, true)];
      spread.replaceChildren(...pair);
    } else {
      spread.replaceChildren(index, page);
      reading = formatPaper(page, a, status);
    }
    tools();
    page.focus({ preventScroll: true });
    if (previous) page.scrollTop = previous;
  }
  function contents(key) {
    if (key === "bag") return ctx.getBag();
    if (key === "table") return ctx.getPins();
    return ctx.getData()[key] ?? [];
  }
  function show(key, card) {
    dismiss();
    root.hidden = !key;
    if (!key) {
      reading?.plain();
      reading = null;
      collection = first = second = index = null;
      spread.replaceChildren();
      actions.replaceChildren();
      return;
    }
    kind = key;
    if (key !== "bag" && key !== "table") collection = key;
    const cards = contents(key);
    const active = card ?? cards[0];
    navigation();
    index = catalog(cards, read, ctx.getData().errors?.[key] || empty[key] || "No papers available here.", active);
    read(active);
    if (!active) browse();
  }
  show(null);
  return show;
}
