import "./study-notes.css";

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = `sn-${cls}`;
  if (text) n.textContent = text;
  return n;
}
function button(text, act, cls, label) {
  const b = el("button", cls, text);
  b.type = "button";
  b.onclick = act;
  if (label) {
    b.title = label;
    b.setAttribute("aria-label", label);
  }
  return b;
}
const locator = ({ field, start, end }) => `${field} [${start}, ${end})`;
const cite = (n) => `[§${n}]`;
function citation({ n, q }) {
  const quoted = q.text.replace(/(\r\n|[\r\n\u2028\u2029])/g, "$1> ");
  return `${cite(n)} ${q.ref} · ${locator(q)}\n> ${quoted}`;
}
// One immutable proof. The exact field and range disambiguate repeated text;
// several extracts from one edition require only one reference in Chat.
function packet(words, items) {
  const refs = [...new Set(items.map(({ q }) => q.ref))];
  const markers = new Set(items.map(({ n }) => cite(n)));
  const missing = [...new Set(words.match(/\[§\d+\]/g))].filter((m) => !markers.has(m));
  const text = [words, items.length ? "Extracts · UTF-16 offsets, end exclusive" : "", ...items.map(citation)]
    .filter(Boolean)
    .join("\n\n");
  return { text, refs, missing };
}
function proof({ text, refs, missing }, edit) {
  const page = el("section", "proof"),
    body = el("div", "body"),
    message = el("div", "message", text),
    status = el("div", "hint", "Unsent. Check recipients in Chat."),
    foot = el("footer", "foot");
  body.tabIndex = 0;
  body.setAttribute("aria-label", "Draft and attached references");
  // The gallery strips editor fields, including these read-only pages.
  body.contentEditable = "false";
  message.dir = "auto";
  if (missing.length) body.append(el("div", "warning", `Not attached: ${missing.join(" ")}`));
  body.append(message, el("h3", "caps", `Source references · ${refs.length}`));
  for (const ref of refs) body.append(el("div", "ref", ref));
  status.role = "status";
  status.tabIndex = -1;
  const offer = button(
    "Draft in Chat ↗",
    () => {
      if (offer.disabled || !page.isConnected || page.closest("[hidden],[inert]")) return;
      try {
        window.applePi.draft(text, { refs });
        offer.disabled = true;
        offer.textContent = "Offered";
        status.textContent = "Nothing sent. Check Chat.";
      } catch {
        status.textContent = "Can’t open a draft. Select the text to copy.";
      }
      status.focus();
    },
    "primary",
  );
  if (!window.applePi?.draft) {
    status.textContent = "Chat unavailable. Select the text to copy.";
    offer.hidden = true;
  }
  foot.append(button("← Edit", edit), status, offer);
  page.append(body, foot);
  return page;
}
function excerpt(value) {
  const full = el("blockquote", "excerpt", value);
  full.dir = "auto";
  if (value.length <= 170 && value.split(/\r\n|[\r\n]/).length <= 4) return full;
  const fold = el("details", "fold");
  const summary = el("summary", null, "Full extract");
  const lead = el("span", "excerpt", value);
  lead.dir = "auto";
  summary.append(lead);
  fold.append(summary, full);
  return fold;
}
function slip(item, { reopen, update, insert, remove }) {
  const { n, q } = item;
  const sheet = el("article", "slip"),
    top = el("div", "row"),
    bottom = el("div", "row"),
    take = el("label", "take", cite(n)),
    include = el("input");
  include.type = "checkbox";
  include.checked = true;
  include.setAttribute("aria-label", `Include extract ${n} in draft`);
  include.onchange = () => {
    item.included = include.checked;
    update();
  };
  take.prepend(include);
  const source = button(q.title, () => reopen(q), "source", `Return to ${q.title} · ${q.ref}`);
  source.dir = "auto";
  const discard = button("×", () => remove(item, sheet), "discard", `Remove extract ${n}`);
  top.append(take, source, discard);
  const place = el("code", "place", locator(q));
  place.title = "UTF-16 offsets · end exclusive";
  bottom.append(
    place,
    button(
      `Cite ${cite(n)}`,
      () => {
        include.checked = item.included = true;
        insert(cite(n));
      },
      "cite",
      `Cite ${cite(n)} at cursor and include extract`,
    ),
  );
  sheet.append(top, excerpt(q.text), el("div", "ref", q.ref), bottom);
  return sheet;
}
function notebook(page, reopen, preview) {
  const field = el("textarea", "field"),
    band = el("div", "band"),
    list = el("div", "list"),
    help = el("div", "hint", "Select a passage, then choose Quote."),
    next = button("Review draft →", () => preview(packet(field.value, selected())), "primary"),
    foot = el("footer", "foot");
  field.dir = "auto";
  field.autocomplete = "off";
  field.spellcheck = false;
  field.setAttribute("aria-label", "Synthesis");
  field.placeholder = "What do the sources tell you?";
  field.oninput = update;
  list.contentEditable = "false";
  const items = [];
  const selected = () => items.filter((item) => item.included);
  const expand = button(
    "",
    () => {
      list.hidden = !list.hidden;
      update();
    },
    "expand",
  );
  const undo = button("Undo", null, "undo", "Undo removal");
  undo.hidden = true;
  band.append(expand, undo);
  foot.append(el("div", "hint", "This visit only · Not saved"), next);
  page.append(field, band, list, help, foot);
  function update() {
    const count = selected().length;
    expand.textContent = items.length ? `Extracts · ${count}/${items.length} included` : "Extracts";
    expand.disabled = !items.length;
    expand.setAttribute("aria-expanded", String(items.length > 0 && !list.hidden));
    help.hidden = !!items.length;
    next.disabled = !field.value.trim() && !count;
  }
  function insert(marker) {
    const end = field.selectionEnd;
    const gap = end && !/\s/.test(field.value[end - 1]) ? " " : "";
    field.focus();
    field.setSelectionRange(end, end);
    // Native insertion leaves the writer’s undo history intact. Do not
    // replace any selected prose when the citation goes at its end.
    if (!document.execCommand("insertText", false, gap + marker)) field.setRangeText(gap + marker, end, end, "end");
    update();
  }
  function put(item) {
    const sheet = slip(item, { reopen, update, insert, remove });
    items.push(item);
    list.append(sheet);
    return sheet;
  }
  function remove(item, sheet) {
    const index = items.indexOf(item);
    items.splice(index, 1);
    sheet.remove();
    update();
    undo.hidden = false;
    undo.onclick = () => {
      items.splice(index, 0, item);
      list.insertBefore(sheet, list.children.item(index));
      reveal(sheet);
      undo.hidden = true;
      undo.onclick = null;
    };
    undo.focus();
  }
  function reveal(sheet) {
    list.hidden = false;
    update();
    sheet.querySelector(".sn-source").focus({ preventScroll: true });
    list.scrollTop += sheet.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }
  let serial = 0;
  function add(q) {
    for (const [index, item] of items.entries()) {
      if (q.ref === item.q.ref && q.field === item.q.field && q.start === item.q.start && q.end === item.q.end) {
        reveal(list.children[index]);
        return;
      }
    }
    undo.hidden = true;
    undo.onclick = null;
    reveal(put({ q, n: ++serial, included: true }));
  }
  update();
  return { add, focus: () => field.focus() };
}
export function createNotes(root, api, { reopen }) {
  const pad = el("div", "pad"),
    head = el("header", "head"),
    title = el("h2", "title", "Synthesis"),
    page = el("section", "write");
  let review;
  const book = notebook(page, reopen, (draft) => {
    title.textContent = "Review draft";
    page.hidden = true;
    review = proof(draft, () => edit(true));
    pad.append(review);
    review.firstChild.focus();
  });
  function edit(focus) {
    review?.remove();
    review = null;
    page.hidden = false;
    title.textContent = "Synthesis";
    if (focus) book.focus();
  }
  pad.onkeydown = (e) => {
    if (review && e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      edit(true);
    }
  };
  head.append(title, button("×", api.closeNotes, "close", "Close notes"));
  pad.append(head, page);
  root.append(pad);
  return {
    add(q) {
      if (review) edit();
      book.add(q);
    },
    focus() {
      if (review) review.firstChild.focus();
      else book.focus();
    },
  };
}
