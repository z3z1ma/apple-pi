import { button, el, gesture } from "./panes.js";
import { avatar } from "./projects-people.js";
import { addressable } from "./desk-team.js";
import { clipping } from "./desk-clippings.js";
import "./projects-brief.css";

function blank() {
  return { to: [], items: [], plan: "" };
}
function recipient({ id, name }) {
  return { id, name };
}
function passage(item, index) {
  const { card, quote, lead, note } = item;
  const ref = quote ? clipping([card], [quote]) : card.ref;
  const header = `${index + 1}. ${lead ? `${lead.name} · ` : ""}${ref}`;
  return [header, note].filter(Boolean).join(quote ? "\n\n" : "\n");
}
// Never blend an upstream title or excerpt into the director's voice.
// Only explicit quotations appear in the text. A ref can support several instructions.
function compose({ plan, items, to }) {
  const cards = new Map(items.map(({ card: { ref, title } }) => [ref, { ref, title }]));
  const text = [plan, ...items.map(passage)].filter(Boolean).join("\n\n");
  return { text, to: to.map(recipient), cards: [...cards.values()] };
}
function problem(draft, items) {
  if (!draft.to.length) return "Choose at least one recipient.";
  if (items.some(({ lead }) => lead && !draft.to.some((p) => p.id === lead.id && p.name === lead.name)))
    return "Change the missing lead or add them back.";
  if (!draft.text.trim()) return "Write instructions or attach a record.";
  if (draft.text.length > 32000) return `Shorten by ${draft.text.length - 32000} characters.`;
  return "";
}
function validQuote(card, quote) {
  return typeof quote === "string" && quote.trim() && quote.length <= 4000 && card.body?.includes(quote);
}
function shareable(card) {
  return (
    !card?.local &&
    typeof card?.ref === "string" &&
    !!card.ref &&
    card.ref.trim() === card.ref &&
    !/[\r\n]/.test(card.ref)
  );
}
function validate({ card, quote }, items) {
  if (!shareable(card)) return "This record has no shareable reference.";
  if (quote && !validQuote(card, quote)) return "Select up to 4,000 characters in the record again.";
  if (items.some((i) => i.card.ref === card.ref && i.quote === quote)) return "Already in the brief.";
  if (items.length >= 12) return "Remove a record first. Limit: 12.";
  return "";
}
function name(node, label) {
  node.title = label;
  node.setAttribute("aria-label", label);
  return node;
}
function field(value, label, placeholder, change) {
  const box = name(el("textarea", ""), label);
  box.value = value;
  box.placeholder = placeholder;
  box.oninput = () => change(box.value);
  return box;
}
function choose(label, placeholder, people, fn) {
  const select = name(el("select", ""), label);
  select.append(new Option(placeholder, ""));
  for (const person of people) {
    const option = new Option(person.name, person.id);
    option.title = person.id;
    select.append(option);
  }
  select.onchange = () => fn(people.find((p) => p.id === select.value));
  return select;
}
function leadership(item, to, update) {
  const select = choose("Lead for this record · all recipients see the full brief", "No lead", to, (p) => {
    item.lead = p;
    select.querySelector("option:disabled")?.remove();
    select.classList.remove("pjb-missing");
    select.disabled = !to.length;
    update();
  });
  const lead = item.lead;
  if (lead && !to.some((p) => p.id === lead.id && p.name === lead.name)) {
    const missing = new Option(`Missing: ${lead.name}`, "missing", true, true);
    missing.disabled = true;
    select.prepend(missing);
    select.className = "pjb-missing";
  } else select.value = lead?.id ?? "";
  select.disabled = !lead && !to.length;
  return select;
}
function handle(index, list, move) {
  const grip = name(el("span", "pjb-grip", String(index + 1)), "Drag to reorder or use the arrow buttons");
  gesture(grip, () => {
    const rows = [...list.children];
    let target = index;
    const drag = (_dx, _dy, event) => {
      if (!grip.isConnected) return;
      const bounds = list.parentElement.getBoundingClientRect();
      if (event.clientY < bounds.top + 25) list.parentElement.scrollTop -= 12;
      if (event.clientY > bounds.bottom - 25) list.parentElement.scrollTop += 12;
      rows[target].removeAttribute("data-insert");
      const hit = rows.findIndex((row) => event.clientY < row.getBoundingClientRect().bottom);
      target = hit < 0 ? rows.length - 1 : hit;
      if (target !== index) rows[target].dataset.insert = target < index ? "above" : "below";
    };
    drag.end = (ok) => {
      rows[target].removeAttribute("data-insert");
      if (ok && grip.isConnected && target !== index) move(target);
    };
    return drag;
  });
  return grip;
}
function recordLine(item, index, list, move, remove, api) {
  const { card, quote, label } = item;
  const line = el("div", "pjb-line");
  const source = name(
    button("", () => api.showCard(card, "sources"), "pjb-link"),
    `Read in Sources · ${card.ref}`,
  );
  const latest = /^task:\d+$/.test(card.ref);
  source.append(
    el("strong", "", label || card.title),
    el("code", "", `${card.ref}${latest ? " · live task" : ""}${quote ? " · quote" : ""}`),
  );
  const up = name(
    button("▲", () => move(index - 1)),
    `Move record ${index + 1} up`,
  );
  const down = name(
    button("▼", () => move(index + 1)),
    `Move record ${index + 1} down`,
  );
  up.disabled = index === 0;
  down.disabled = index === list.childElementCount - 1;
  line.append(
    handle(index, list, move),
    source,
    up,
    down,
    name(button("×", remove, "pjb-x"), `Remove record ${index + 1}`),
  );
  return line;
}
function proof(draft) {
  const sheet = el("div", "pjb-proof");
  sheet.append(el("strong", "", "All recipients see the entire brief"));
  for (const p of draft.to) sheet.append(el("div", "pjb-destination", p.name), el("code", "", p.id));
  sheet.append(el("div", "pjb-label", "Message"), el("div", "pjb-message", draft.text));
  if (draft.cards.length) sheet.append(el("div", "pjb-label", "Attached references"));
  for (const card of draft.cards) sheet.append(el("code", "", card.ref));
  sheet.append(
    el(
      "p",
      "",
      "This copies the reviewed version to a private Team Draft in Chat. Nothing is sent or offered to the host.",
    ),
  );
  return sheet;
}

export function projectsBrief(root, a, api, state, actions) {
  const saved = (state.brief ??= {});
  let draft = (saved.draft ??= blank()),
    people = [],
    pending = false,
    review,
    alive = true;
  const pad = el("div", "pjb-pad private-surface");
  const paper = el("div", "pjb-paper");
  const footer = el("div", "pjb-foot");
  const status = el("span", "pjb-info");
  status.role = "status";
  const reset = button("Clear", () => {
    saved.undo = draft;
    draft = saved.draft = blank();
    edit();
  });
  const undo = button("Undo", () => {
    draft = saved.draft = saved.undo;
    saved.undo = null;
    edit();
  });
  const back = button("Edit", () => edit());
  const next = button("Review…", () => (review ? transfer() : preview()), "pjb-next");
  const chips = el("div", "pjb-address");
  const plan = field(draft.plan, "Next shift instructions", "What should the next shift do?", (value) => {
    draft.plan = value;
    changed();
  });
  const list = el("div", "pjb-list");
  const heading = el("div", "pjb-heading");
  heading.append(el("strong", "", "Next shift"), el("span", "", "Private · this session"));
  footer.append(reset, undo, back, status, next);
  pad.append(paper, footer);
  root.append(pad);
  function changed(message = "") {
    saved.undo = null;
    check(message);
  }
  function check(message = "") {
    const data = review ?? compose(draft);
    const error = problem(data, draft.items);
    next.disabled = !!error || pending;
    reset.disabled = !draft.items.length && !draft.to.length && !draft.plan;
    undo.hidden = !saved.undo || !!review;
    status.textContent = message || error || `${data.text.length.toLocaleString()} characters · unsent`;
    status.classList.toggle("pjb-alert", !!message);
  }
  function forget(fn) {
    saved.undo = { ...draft, to: [...draft.to], items: [...draft.items] };
    fn();
    edit();
  }
  function address(person) {
    if (pending) return;
    if (!person || !addressable(person)) return check("This recipient is unavailable.");
    if (draft.to.some((p) => p.id === person.id || p.name === person.name))
      return check("Name or ID already addressed.");
    if (draft.to.length >= 12) return check("Limit: 12 recipients.");
    draft.to.push(recipient(person));
    saved.undo = null;
    edit();
    paper.scrollTop = 0;
  }
  function addresses() {
    chips.replaceChildren(el("span", "", "To:"));
    draft.to.forEach((person, i) => {
      const chip = name(
        button("", () => forget(() => draft.to.splice(i, 1)), "pjb-chip"),
        `Remove ${person.name} · ${person.id}`,
      );
      chip.append(avatar(person, 18, api), el("span", "", person.name), "×");
      chips.append(chip);
    });
    const choices = people.filter(addressable);
    if (addressable(a) && !choices.some((p) => p.id === a.id)) choices.push(a);
    const available = choices.filter((p) => !draft.to.some((q) => p.id === q.id));
    const picker = choose("Address a participant or choose another agent", "Add recipient…", available, (p) =>
      p ? address(p) : other(picker),
    );
    if (window.applePi.pickAgent) picker.append(new Option("Other agent…", "other"));
    picker.firstChild.disabled = true;
    picker.selectedIndex = 0;
    picker.disabled = picker.options.length === 1 || draft.to.length === 12;
    chips.append(picker);
  }
  async function other(picker) {
    picker.selectedIndex = 0;
    picker.disabled = true;
    try {
      const person = await window.applePi.pickAgent({ label: "Add recipient to Shift Brief" });
      if (person && picker.isConnected && alive) address(person);
    } catch {
      if (picker.isConnected && alive) check("Couldn’t open the roster. Try again.");
    } finally {
      picker.disabled = false;
    }
  }
  function renderRecord(row, i) {
    const item = draft.items[i];
    function move(target) {
      draft.items.splice(i, 1);
      draft.items.splice(target, 0, item);
      edit(target);
    }
    row.append(recordLine(item, i, list, move, () => forget(() => draft.items.splice(i, 1)), api));
    if (item.quote) row.append(el("div", "pjb-quote", item.quote));
    const request = el("div", "pjb-request");
    const note = field(item.note, "Instruction for record " + (i + 1), "Add a next step…", (value) => {
      item.note = value;
      changed();
    });
    request.append(leadership(item, draft.to, changed), note);
    row.append(request);
  }
  function edit(index) {
    const top = review ? 0 : paper.scrollTop;
    review = null;
    back.hidden = true;
    reset.hidden = false;
    next.textContent = "Review…";
    plan.value = draft.plan;
    addresses();
    list.replaceChildren(...draft.items.map(() => el("div", "pjb-record")));
    [...list.children].forEach(renderRecord);
    const sub = el("div", "pjb-label", draft.items.length ? `Records · ${draft.items.length}` : "Records");
    if (!draft.items.length) list.append(el("div", "pjb-empty", "Add a task, result or passage from the Inspector."));
    paper.replaceChildren(heading, chips, plan, sub, list);
    paper.scrollTop = top;
    if (index != null) list.children[index].querySelector("button").focus();
    check();
    actions.status();
  }
  function add({ card, quote = "", label }) {
    if (pending) return check("Wait for Chat, then try again.");
    const error = validate({ card, quote }, draft.items);
    if (error) return check(error);
    draft.items.push({ card: { ...card }, quote, label, note: "" });
    saved.undo = null;
    edit(draft.items.length - 1);
    paper.scrollTop = paper.scrollHeight;
  }
  function preview() {
    review = compose(draft);
    paper.replaceChildren(proof(review));
    paper.scrollTop = 0;
    reset.hidden = true;
    back.hidden = false;
    next.textContent = "Copy to Chat";
    check();
  }
  async function transfer() {
    if (pending) return;
    pending = back.disabled = next.disabled = true;
    status.textContent = "Checking recipients…";
    let accepted = false;
    try {
      accepted = await api.brief(review);
    } catch {
      /* Desk closed while opening Chat. */
    }
    if (!alive) return;
    pending = back.disabled = false;
    if (!accepted) return check("Couldn’t open Team Draft. Check names, connection and desk.");
    edit();
    status.textContent = "Copied to Chat · unsent";
  }
  edit();
  return {
    count: () => draft.items.length,
    add,
    address,
    update() {},
    show(_task, detail) {
      people = detail.people;
      addresses();
    },
    clear() {
      people = [];
      addresses();
    },
    destroy() {
      alive = false;
      pad.remove();
    },
  };
}
