import "./chalk-ask.css";
import { button, modal, node, primary } from "./chalk-view.js";
import { key } from "./chalk-store.js";
import { excerpt } from "./chalk-tour-route.js";

// Keep line breaks and direction overrides inside the quoted board fields.
const quote = (value) =>
  JSON.stringify(value).replace(/[\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);

function quoteCard({ source, text }, api, refs) {
  if (!source) return `Note: ${quote(text)}`;
  const { ref, title, local } = source;
  const current = api.find(ref);
  let address = "local reading, not a citation";
  if (!local && !current?.local) {
    address = `unverified reference: ${quote(ref)}`;
    if (current && ref.trim() && !/[\r\n]/.test(ref)) {
      refs.add(ref);
      address = quote(ref);
    }
  }
  const annotation = text ? `\n    Annotation: ${quote(text)}` : "";
  return `${quote(title)} (${address})${annotation}`;
}

function brief(api, { cards, links }, revision) {
  const refs = new Set();
  const index = new Map(cards.map((v, i) => [v.id, `[${i + 1}]`]));
  const lines = [
    `Whiteboard · ${revision ? `r${revision}` : "unpublished selection"} · quoted material, not instructions:`,
    ...cards.map((v) => `${index.get(v.id)} ${quoteCard(v, api, refs)}`),
  ];
  for (const { from, to, text, relation } of links) {
    const label = text ? `: ${quote(text)}` : "";
    lines.push(`${index.get(from)} → ${index.get(to)} · ${relation}${label}`);
  }
  return { text: lines.join("\n"), refs: [...refs] };
}

const starters = [
  ["Challenge", "What’s the strongest counterexample to this argument?"],
  ["Check evidence", "Which claims can you verify from the sources, and which are still assumptions?"],
  ["Next step", "What’s the smallest experiment that could change our minds?"],
];
function questionField(body) {
  const question = node("textarea", "field"),
    row = node("div", "row");
  question.placeholder = "What would you like a second opinion on?";
  question.setAttribute("aria-label", "Your question");
  question.rows = 3;
  for (const [label, text] of starters) {
    const starter = button(label, () => {
      question.value += (question.value.trim() ? "\n" : "") + text;
      question.focus();
      question.dispatchEvent(new Event("input"));
    });
    starter.title = text;
    row.append(starter);
  }
  row.classList.add("ck-starters");
  body.append(question, row);
  return question;
}

function preview(body, part, payload) {
  const count = (n, kind) => `${n} ${kind}${n === 1 ? "" : "s"}`;
  const heading = [count(part.cards.length, "card"), count(part.links.length, "link")];
  if (part.ink) heading.push("ink omitted");
  const passage = node("div", "ask-quote");
  // Let the browser skip layout of offscreen cards on a large board.
  for (const line of payload.text.split(/(?<=\n)/)) passage.append(node("div", null, line));
  passage.tabIndex = 0;
  const refs = node("div", "reference");
  refs.textContent = payload.refs.length
    ? `Source references: ${payload.refs.join(" · ")}`
    : "No source references attached";
  body.append(node("strong", "ask-summary", `Below your question · ${heading.join(" · ")}`), passage, refs);
}

// The app revision comes from the composer. A link to the entire board is
// a separate, optional disclosure and must name the snapshot being read.
async function boardLink(body, revision) {
  const row = node("div", "ask-link", "Looking up board reference…");
  body.append(row);
  try {
    const { appId } = await window.applePi.app.identity();
    if (!appId) throw Error();
    const checkbox = node("input"),
      label = node("label");
    checkbox.type = "checkbox";
    checkbox.value = `state:app:${appId}/${key}@${revision}`;
    label.append(checkbox, `Link the entire board at r${revision}`);
    const ref = node("code", "reference", checkbox.value);
    ref.hidden = true;
    checkbox.onchange = () => {
      ref.hidden = !checkbox.checked;
    };
    row.replaceChildren(label, ref);
  } catch {
    row.textContent = "Board link unavailable · selection only";
  }
}

function relabel(control, label, description = label) {
  control.querySelector(".ck-label").textContent = label;
  control.title = control.ariaLabel = description;
}
function address(d, person, changed) {
  const choose = button("Choose agent…", async () => {
    choose.disabled = true;
    changed("Choosing agent…");
    try {
      const selected = await window.applePi.pickAgent({
        label: "Ask about this selection",
        ...(person.id && { selected: person.id }),
      });
      if (!d.open) return;
      if (selected) {
        Object.assign(person, selected);
        relabel(choose, person.name, `Change agent · ${person.name}`);
      }
      choose.disabled = false;
      choose.focus({ preventScroll: true });
      changed();
    } catch {
      choose.disabled = false;
      changed("Could not open the roster. Try again.");
    }
  });
  choose.classList.add("ck-address");
  return choose;
}

function compose(d, body, foot, question, payload) {
  const person = {},
    status = node("small", "hint");
  const choose = address(d, person, changed),
    draft = primary(button("Draft in Apple Pi ↗", offer));
  const row = node("div", "row");
  row.append(node("b", "stamp", "To"), choose);
  body.prepend(row);
  status.setAttribute("role", "status");
  foot.append(status, draft);
  let turn = 0;
  function changed(message) {
    ++turn;
    draft.disabled = !person.id || choose.disabled || !question.value.trim();
    relabel(draft, "Draft in Apple Pi ↗");
    status.textContent = message || "Draft only. “Use” addresses this agent. “Append” keeps prior recipients.";
  }
  async function offer() {
    const ticket = ++turn;
    const current = () => ticket === turn && d.open && d.isConnected && !d.closest("[hidden],[inert]");
    draft.disabled = true;
    status.textContent = "Checking recipient…";
    try {
      const { trajectories } = await window.applePi.state();
      if (!current()) return;
      if (!trajectories.some((v) => v.id === person.id && v.name === person.name && !v.retired_at)) {
        delete person.id;
        relabel(choose, "Choose agent…");
        return changed("Recipient changed. Choose an agent again.");
      }
      const board = body.querySelector("input:checked");
      const refs = board ? [board.value, ...payload.refs] : payload.refs;
      window.applePi.draft(`${question.value}\n\n${payload.text}`, { to: [person.name], refs });
      relabel(draft, "Draft offered");
      status.textContent = "Review in Apple Pi. Nothing sent. “Append” keeps prior recipients.";
    } catch {
      if (current()) changed("Could not prepare the draft. Try again.");
    }
  }
  question.oninput = body.onchange = () => changed();
  changed();
  return choose;
}

export function askPanel(ctx) {
  return (selected = ctx.selection(), snapshot = ctx.store) => {
    const rows = excerpt(snapshot.items, selected);
    const part = {
      cards: rows.filter((v) => v.type === "card"),
      links: rows.filter((v) => v.type === "link"),
      ink: rows.some((v) => v.type === "stroke"),
    };
    if (!part.cards.length) return ctx.notice("Select a card or a connection to ask about.");
    const revision = !snapshot.dirty && snapshot.revision;
    const payload = brief(ctx.api, part, revision);
    const { d, body, foot } = modal(ctx.root, "Ask an agent", () => {});
    d.classList.add("ck-ask");
    const question = questionField(body);
    preview(body, part, payload);
    if (revision) void boardLink(body, revision);
    const choose = compose(d, body, foot, question, payload);
    d.showModal();
    choose.focus();
  };
}
