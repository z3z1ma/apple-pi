import "./desk-look.css";
import { el, button } from "./panes.js";
import { prepared } from "./desk-clippings.js";
import "./desk-team.css";

const pi = window.applePi;
const blank = () => ({ cards: [], text: "", to: [] });
const address = ({ id, name }) => ({ id, name });

// Apple Pi accepts names at the page boundary. Never resolve a saved name to
// a different person, drop a failed recipient or fall back to the open desk.
export function addressable(p) {
  return (
    typeof p?.id === "string" &&
    !!p.id.trim() &&
    p.id !== "workspace" &&
    !p.retired_at &&
    !p.retired &&
    typeof p.name === "string" &&
    /^[\p{L}\p{N}_.-]+$/u.test(p.name) &&
    !/^(human|workspace)$/i.test(p.name)
  );
}
export function matches(people, { id, name }) {
  const found = people.filter((p) => p.id === id || p.name === name);
  return found.length === 1 && found[0].id === id && found[0].name === name;
}
function contents({ cards, text }) {
  const draft = prepared({ cards, text });
  if (!draft) return;
  const refs = draft.cards.map(({ ref, title }) => ({ ref, title: String(title).slice(0, 240) }));
  if (refs.some((c) => c.ref !== c.ref.trim()) || new Set(refs.map((c) => c.ref)).size !== refs.length) return;
  return { cards: refs, text: text.replace(/\r\n?/g, "\n") };
}
function snapshot({ cards, text, to }) {
  if (!Array.isArray(to) || !to.length || to.length > 12) return;
  const people = Array.from(to);
  if (!people.every((p) => addressable(p) && matches(people, p))) return;
  const draft = contents({ cards, text });
  if (draft) return { ...draft, to: people.map(address) };
}
async function roster() {
  return (await pi.state()).trajectories.filter(addressable);
}
function checkAudience(people, draft) {
  for (const person of draft.to)
    if (!matches(people, person))
      throw Error(`Check ${person.name} — address changed or unavailable. Remove and choose again.`);
}
function remove(label, fn) {
  const b = button("×", fn, "dk-delete");
  b.title = `Remove ${label}`;
  b.setAttribute("aria-label", b.title);
  return b;
}
function directory(draft, edit) {
  const panel = el("div", "dk-directory"),
    list = el("div", "dk-directory-list"),
    input = el("input", "");
  input.type = "search";
  input.placeholder = "Find agent by name or ID";
  input.setAttribute("aria-label", input.placeholder);
  panel.append(input, button("Done", edit), list);
  list.textContent = "Reading addresses…";
  function load(people) {
    function render() {
      const q = input.value.trim().toLowerCase();
      const rows = people.filter((p) => p.name.toLowerCase().includes(q) || p.id.includes(q));
      list.replaceChildren();
      for (const person of rows.slice(0, 50)) {
        const used = draft.to.some((p) => p.id === person.id || p.name === person.name);
        const b = button("", () => {
          draft.to.push(address(person));
          edit();
        });
        b.disabled = used || !matches(people, person);
        b.append(el("b", "", person.name), el("code", "", person.id), el("span", "", used ? "In draft" : "Add"));
        list.append(b);
      }
      if (!rows.length) list.textContent = "No matching agents";
      if (rows.length > 50) list.append(el("small", "", `First 50 of ${rows.length} · narrow your search`));
    }
    input.oninput = render;
    render();
  }
  void roster().then(load, () => {
    list.textContent = "Can’t read addresses. Close and try again.";
  });
  return panel;
}
function fields(draft, edit, add) {
  const rows = el("div", "dk-fields"),
    people = el("div", ""),
    refs = el("div", "");
  for (const [i, person] of draft.to.entries()) {
    const chip = el("span", "dk-person", person.name);
    chip.title = `${person.name} · ${person.id}`;
    chip.append(
      remove(person.name, () => {
        draft.to.splice(i, 1);
        edit();
      }),
    );
    people.append(chip);
  }
  if (draft.to.length < 12) people.append(button("+ Add Person", add, "dk-add"));
  rows.append(el("label", "", `To${draft.to.length ? ` (${draft.to.length})` : ""}:`), people);
  for (const [i, card] of draft.cards.entries()) {
    const chip = el("span", "dk-source");
    chip.title = `${card.title}\n${card.ref}`;
    chip.append(
      el("span", "", card.ref),
      remove(card.ref, () => {
        draft.cards.splice(i, 1);
        edit();
      }),
    );
    refs.append(chip);
  }
  if (draft.cards.length) rows.append(el("label", "", `Refs (${draft.cards.length}):`), refs);
  return rows;
}
function visible(desk) {
  return desk.isConnected && !document.hidden && !desk.closest("[hidden],[inert],.os-pane:not(.os-front)");
}
function review(draft, desk, close, edit) {
  const sheet = el("section", "dk-confirm"),
    envelope = el("div", "dk-envelope");
  envelope.tabIndex = 0;
  const heading = el("strong", "dk-destinations", `To ${draft.to.length} · ${draft.to.map((p) => p.name).join(", ")}`);
  heading.tabIndex = 0;
  for (const { name, id } of draft.to) {
    const line = el("div", "");
    line.append(el("b", "", name), el("code", "", id));
    envelope.append(line);
  }
  for (const { title, ref } of draft.cards) {
    const line = el("div", "");
    line.append(el("span", "", title), el("code", "", ref));
    envelope.append(line);
  }
  envelope.append(el("article", "", draft.text));
  const foot = el("footer", ""),
    status = el("span", ""),
    offer = button("Offer to Apple Pi", give, "dk-primary");
  status.setAttribute("role", "status");
  const warning = el(
    "div",
    "dk-warning",
    "Draft only. Check recipients and task sharing in Apple Pi before sending. Choose Use if asked — Append keeps the old audience instead.",
  );
  // Never put the host action under Review: a double-click must not offer.
  foot.append(offer, status, button("Edit", edit));
  sheet.append(heading, envelope, warning, foot);
  async function give() {
    if (offer.disabled) return;
    offer.disabled = true;
    status.textContent = "Checking addresses…";
    try {
      checkAudience(await roster(), draft);
      if (!sheet.isConnected || !sheet.closest("dialog[open]")) return;
      if (!visible(desk) || !document.hasFocus()) throw Error("Return to Chat and try again.");
      pi.draft(draft.text, { to: draft.to.map((p) => p.name), refs: draft.cards.map((c) => c.ref) });
      status.textContent = "Offered · Check Apple Pi’s composer. Nothing sent here.";
      offer.replaceWith(button("Done", close, "dk-primary"));
    } catch (e) {
      status.textContent = e.message || "Couldn’t check addresses. Try again.";
      offer.disabled = false;
    }
  }
  return sheet;
}
function editor(draft, confirm, close, saved, label) {
  const sheet = el("section", "dk-edit"),
    text = el("textarea", ""),
    foot = el("footer", ""),
    status = el("span", "");
  const next = button(
    "Review…",
    () => {
      const copy = snapshot(draft);
      if (copy) confirm(copy);
    },
    "dk-primary",
  );
  const copy = button("Copy Chat text & refs", () => {
    try {
      const fromChat = contents({ text: saved.text, cards: [...saved.refs.values()] });
      if (!fromChat) throw Error();
      Object.assign(draft, fromChat);
      text.value = draft.text;
      edit();
    } catch {
      status.textContent = "Copy needs text, ≤32,000 characters and ≤12 shareable references.";
    }
  });
  copy.title = "Copy this desk’s private Chat text and references here. No recipients are added.";
  function edit() {
    const rows = fields(draft, edit, () => {
      const panel = directory(draft, edit);
      sheet.replaceChildren(panel);
      panel.firstChild.focus();
    });
    sheet.replaceChildren(rows, text, foot);
    sync();
  }
  function sync() {
    label();
    copy.hidden = !!draft.text || !!draft.cards.length || !saved.text.trim();
    next.disabled = !draft.to.length || !draft.text.trim() || draft.text.length > 32000;
    status.textContent = !draft.to.length
      ? "Choose recipients"
      : `${draft.text.length.toLocaleString()} / 32,000 characters${draft.cards.length ? ` · ${draft.cards.length} refs` : ""}`;
  }
  text.value = draft.text;
  text.placeholder = "Write one message for everyone listed above…";
  text.setAttribute("aria-label", "Team draft text");
  text.oninput = () => {
    draft.text = text.value;
    sync();
  };
  foot.append(status, copy, button("Keep & Close", close), next);
  edit();
  return sheet;
}
function describe(index, d) {
  return `${index + 1}. ${d.to.map((p) => p.name).join(", ") || "Unaddressed"} — ${d.text.trim().slice(0, 60) || "No text"}`;
}
function mark(launch, stack) {
  launch.classList.toggle(
    "dk-kept",
    stack.some((d) => d.to.length || d.text || d.cards.length),
  );
}
function compose(desk, saved, launch, name) {
  const dialog = el("dialog", "dk-team private-surface"),
    header = el("header", ""),
    title = el("b", "", `Team Draft — ${name}’s desk`);
  const stack = saved.team;
  dialog.setAttribute("aria-label", title.textContent);
  function close() {
    mark(launch, stack);
    dialog.close();
    dialog.remove();
  }
  const x = button("×", close, "dk-close");
  x.setAttribute("aria-label", "Keep & Close");
  header.append(x, title, el("span", "", "Private · This session"));
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  function select(index) {
    saved.teamIndex = index;
    dialog.scrollTop = 0;
    mark(launch, stack);
    const draft = stack[index];
    const shelf = el("div", "dk-folder"),
      pick = el("select", "");
    pick.setAttribute("aria-label", "Team drafts on this desk");
    for (const [i, d] of stack.entries()) pick.add(new Option(describe(i, d), String(i)));
    const label = () => {
      pick.options[index].text = describe(index, draft);
    };
    pick.selectedIndex = index;
    pick.onchange = () => select(pick.selectedIndex);
    const discard = button("Discard…", () => {
      shelf.replaceChildren(
        el("b", "", "Discard this draft?"),
        button("Cancel", () => select(index)),
        button("Discard", () => {
          stack.splice(index, 1);
          if (!stack.length) stack.push(blank());
          select(Math.min(index, stack.length - 1));
        }),
      );
    });
    shelf.append(
      pick,
      button("New", () => {
        stack.push(blank());
        select(stack.length - 1);
      }),
      discard,
    );
    function confirm(copy) {
      const page = review(copy, desk, close, () => select(index));
      dialog.replaceChildren(header, page);
      page.firstChild.focus();
    }
    dialog.replaceChildren(header, shelf, editor(draft, confirm, close, saved, label));
  }
  select(saved.teamIndex);
  document.body.append(dialog);
  dialog.showModal();
  return close;
}
export function teamDrafts(desk, saved, name) {
  let close;
  let request = 0;
  const launch = desk.querySelector(".dk-team-open");
  saved.team ??= [blank()];
  saved.teamIndex ??= 0;
  mark(launch, saved.team);
  function open() {
    request++;
    close = compose(desk, saved, launch, name);
  }
  launch.onclick = open;
  return {
    close: () => close?.(),
    async brief(value) {
      const visit = saved.visit,
        current = ++request;
      try {
        const draft = snapshot(value);
        if (!draft || !desk.isConnected) return false;
        checkAudience(await roster(), draft);
        if (current !== request || saved.visit !== visit || !visible(desk) || document.querySelector("dialog[open]"))
          return false;
        const stack = saved.team;
        let index = stack.findIndex((d) => !d.text && !d.to.length && !d.cards.length);
        if (index < 0) index = stack.length;
        stack[index] = draft;
        saved.teamIndex = index;
        open();
        return true;
      } catch {
        return false;
      }
    },
  };
}
