import "./tea-letter.css";
import { correspondence, handoff } from "./tea-letter-data.js";
import { brush, valley } from "./tea-valley.js";
import { catalogue, openable } from "./sources-library.js";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = `tl-${cls}`;
  if (text != null) el.textContent = text;
  return el;
}
function button(label, act, cls) {
  const el = node("button", cls, label);
  el.type = "button";
  el.onclick = act;
  return el;
}
function address(name, label) {
  const row = node("header", "address");
  const recipient = node("bdi", "recipient", name);
  recipient.title = name;
  row.append(node("span", "kicker", label), recipient, node("span", "maple"));
  return row;
}
function source(ref) {
  return window.applePi?.open
    ? button(`${ref} ↗`, () => window.applePi.open(ref), "source")
    : node("span", "source", ref);
}

// A reference can be found in more than one place. Keep the exact address,
// not the title, card body, note or an ambient selection from the bag.
function references(api, person, selected, label) {
  const panel = node("section", "refs");
  panel.contentEditable = "false";
  const { bag, mine } = catalogue(api, person.id);
  const seen = new Set(),
    choices = [];
  function mark({ control, ref }) {
    const on = selected.has(ref);
    control.setAttribute("aria-pressed", String(on));
    control.title = on ? "Remove this reference" : "Enclose this reference";
    control.textContent = on ? "Enclosed" : "Enclose";
  }
  function refresh() {
    label.textContent = `Refs · ${selected.size}`;
    choices.forEach(mark);
  }
  function choose({ ref, title }) {
    const control = button(
      "Enclose",
      () => {
        if (selected.has(ref)) selected.delete(ref);
        else selected.set(ref, title);
        refresh();
      },
      "choose",
    );
    control.setAttribute("aria-label", `Enclose ${ref}`);
    const item = { control, ref };
    choices.push(item);
    mark(item);
    return control;
  }
  function group(title, items) {
    const block = node("div");
    for (const card of items) {
      if (card.local || !openable(card.ref) || seen.has(card.ref)) continue;
      seen.add(card.ref);
      const row = node("div", "option");
      row.append(node("bdi", null, card.title), source(card.ref), choose(card));
      block.append(row);
    }
    if (block.childElementCount) panel.append(node("h3", "kicker", title), block);
  }
  panel.append(node("p", "hint", "Enclose a reference, not a copy. Open its address to check the source."));
  group(
    "From this draft",
    Array.from(selected, ([ref, title]) => ({ ref, title })),
  );
  group("In your bag", bag);
  group("Recent work", mine.slice(0, 12));
  group("Directory", [{ ref: `agent:${person.id}`, title: person.name }]);
  refresh();
  return { panel, choose, add: (rows) => group("Correspondence", rows) };
}
function note(row, choose) {
  const article = node("article", "note");
  const body = node("div", "note-body", row.body || "(No text)");
  body.dir = "auto";
  const details = [date.format(new Date(row.at))];
  if (row.excerpt) details.push("Excerpt");
  if (row.files) details.push("Files in source");
  const tools = node("div", "tools");
  tools.append(source(row.ref), choose(row));
  article.append(node("bdi", "sender", row.title), node("time", "time", details.join(" · ")), body, tools);
  return article;
}
async function read(panel, person, refs) {
  panel.replaceChildren(node("p", "hint", "Unfolding the letters…"));
  try {
    const rows = await correspondence(person.id);
    if (!panel.isConnected) return;
    panel.replaceChildren(node("h3", "kicker", `Latest · ${person.name}`));
    if (!rows.length) panel.append(node("p", "empty", "No direct mail or chat reply yet. You can start a new letter."));
    panel.append(...rows.map((row) => note(row, refs.choose)));
    refs.add(rows);
  } catch {
    panel.replaceChildren(
      node("p", "hint", "Couldn’t read the correspondence."),
      button("Try again", () => read(panel, person, refs)),
    );
  }
}
function review(api, payload, edit) {
  const { person, text, refs } = payload;
  const sheet = node("section", "review");
  sheet.classList.toggle("tl-still", api.getReduced());
  const content = node("div", "proof");
  // The host strips editor fields from saved gallery previews. Treat the
  // proof and reading panes as read-only fields, not ordinary page copy.
  content.contentEditable = "false";
  content.tabIndex = 0;
  content.setAttribute("aria-label", "Review letter and references");
  const message = node("div", "message", text);
  message.dir = "auto";
  content.append(message, node("h3", "kicker", refs.length ? "Enclosed references" : "No references enclosed"));
  for (const ref of refs) content.append(node("div", "ref", ref));
  const footer = node("footer", "actions");
  const status = node("div", "hint", "Draft only. “Use” addresses this agent. “Append” keeps prior recipients.");
  status.setAttribute("role", "status");
  status.tabIndex = -1;
  const offer = button(
    "Draft in Apple Pi ↗",
    async () => {
      if (offer.disabled) return;
      status.textContent = "Checking address…";
      status.focus({ preventScroll: true });
      offer.disabled = true;
      try {
        if (!(await handoff(api, sheet, payload))) {
          status.textContent = "Draft paused. Review the address and try again.";
          offer.disabled = false;
          return;
        }
      } catch {
        status.textContent = "Couldn’t prepare a draft. Check the address and try again.";
        offer.disabled = false;
        return;
      }
      offer.textContent = "Draft offered";
      status.textContent = "Nothing sent. Check the recipients in Apple Pi.";
      sheet.classList.add("tl-offered");
      api.sound("seal");
    },
    "primary",
  );
  footer.append(button("← Edit", edit), status, offer);
  sheet.append(address(person.name, "Review · To"), content, footer);
  return sheet;
}

// Print the same hillside the reader just saw through the window.
function watermark() {
  const print = node("canvas", "watermark");
  print.setAttribute("aria-hidden", "true");
  print.width = 800;
  print.height = 355;
  const b = brush(print.getContext("2d"));
  b.c.translate(-43, -52);
  valley(b, { sky: "day", rain: false });
  return print;
}
function writing(person, draft, preview, print) {
  const sheet = node("section", "sheet");
  const field = node("textarea", "field");
  field.setAttribute("aria-label", `Letter to ${person.name}`);
  field.autocomplete = "off";
  field.placeholder = "What stayed with you?";
  field.dir = "auto";
  field.value = draft.text;
  const next = button("Review letter →", preview, "primary");
  field.oninput = () => {
    draft.text = field.value;
    next.disabled = !draft.text.trim();
  };
  next.disabled = !draft.text.trim();
  const footer = node("footer", "actions");
  footer.append(node("span", "hint", "Unsent · kept in this window"), next);
  sheet.append(address(person.name, "To"), print, field, footer);
  return { sheet, field };
}

function sitting(root, api, person, draft, print) {
  const desk = node("div", "desk"),
    nav = node("nav", "nav"),
    mail = node("section", "mail");
  const letters = button("Read", () => page("read"));
  const enclosures = button("", () => page("refs"));
  const write = button("Write", () => page("write"), "write");
  const refs = references(api, person, draft.refs, enclosures);
  const { sheet, field } = writing(person, draft, preview, print);
  const table = button("← Table", api.returnToTable, "table");
  nav.append(table, letters, enclosures, write);
  mail.contentEditable = "false";
  desk.append(nav, sheet, mail, refs.panel);
  root.replaceChildren(desk);
  function page(name) {
    desk.dataset.page = name;
    for (const [key, b] of Object.entries({ read: letters, refs: enclosures, write }))
      b.setAttribute("aria-pressed", String(name === key));
    if (name === "write") field.focus();
  }
  page("read");
  letters.focus({ preventScroll: true });
  void read(mail, person, refs);
  let proof;
  function edit() {
    proof.remove();
    proof = null;
    desk.hidden = false;
    if (!field.getClientRects().length) page("write");
    else field.focus();
    api.sound("paper");
  }
  function preview() {
    if (proof || !draft.text.trim()) return;
    proof = review(api, { person, text: draft.text, refs: [...draft.refs.keys()] }, edit);
    desk.hidden = true;
    root.append(proof);
    proof.querySelector(".tl-proof").focus({ preventScroll: true });
    api.sound("paper");
  }
  return () => {
    if (proof) edit();
    else if (desk.dataset.page === "refs") {
      page("read");
      letters.focus();
    } else return false;
    return true;
  };
}

export function createLetter(api) {
  const drafts = new Map();
  let mount, back, print;
  function close() {
    print?.remove();
    mount?.replaceChildren();
    mount = back = null;
  }
  function open(root, { id, name }) {
    close();
    mount = root;
    if (!drafts.has(id)) drafts.set(id, { text: "", refs: new Map() });
    print ??= watermark();
    back = sitting(root, api, { id, name }, drafts.get(id), print);
  }
  return { open, close, back: () => back?.() ?? false };
}
