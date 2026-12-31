import "./dispatch-compose.css";
import { el, btn } from "./dispatch-ui.js";

function line(label, value) {
  const row = el("div", "dp-wire-line");
  row.append(el("span", "dp-wire-key", label), el("bdi", "dp-wire-value", value));
  return row;
}
function addresses(all, current, choose, back) {
  const panel = el("section", "dp-wire-page");
  const search = el("input", "dp-wire-search");
  search.type = "search";
  search.placeholder = "Find by name, task or ID";
  search.setAttribute("aria-label", search.placeholder);
  const list = el("select", "dp-wire-list");
  list.size = 7;
  list.setAttribute("aria-label", "One recipient");
  const count = el("div", "dp-wire-note");
  count.setAttribute("role", "status");
  const use = btn(
    "Choose",
    () => {
      if (list.value) choose(people.get(list.value));
    },
    "dp-wire-primary",
  );
  const people = new Map(all.map((person) => [person.id, person]));
  const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const sorted = [...people.values()].sort((a, b) => names.compare(a.name, b.name));
  function filter() {
    const q = search.value.trim().toLowerCase();
    const options = [];
    for (const p of sorted) {
      const label = p.taskTitle ? `${p.name} · ${p.taskTitle}` : p.name;
      if (!label.toLowerCase().includes(q) && !p.id.includes(q) && !p.taskRef.includes(q)) continue;
      options.push(new Option(label, p.id, false, q ? p.name.toLowerCase() === q : p.id === current.id));
    }
    list.replaceChildren(...options);
    if (options.length === 1) list.selectedIndex = 0;
    use.disabled = !list.value;
    count.textContent = options.length
      ? `${options.length} of ${people.size} teammates`
      : "No match. Try another name.";
  }
  filter();
  list.onchange = () => {
    use.disabled = !list.value;
  };
  search.oninput = filter;
  panel.onkeydown = (e) => {
    if (e.isComposing || !(e.target === search || e.target === list)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      use.click();
    } else if (e.target === search && e.key === "ArrowDown") {
      e.preventDefault();
      list.focus();
    }
  };
  const foot = el("footer", "dp-wire-actions");
  foot.append(btn("← Back", back), use);
  panel.append(search, list, count, foot);
  return panel;
}
function references(draft, proof) {
  const section = el("div", "dp-wire-refs");
  section.append(el("div", "dp-wire-key", "References"), el("div", "dp-wire-ref", draft.subject));
  for (const ref of draft.refs) {
    if (proof) {
      if (draft.selected.has(ref)) section.append(el("div", "dp-wire-ref", ref));
      continue;
    }
    const row = el("label", "dp-wire-ref");
    const check = el("input");
    check.type = "checkbox";
    check.checked = draft.selected.has(ref);
    check.onchange = () => (check.checked ? draft.selected.add(ref) : draft.selected.delete(ref));
    row.append(check, el("span", null, ref));
    section.append(row);
  }
  return section;
}
function editPage(draft, change, review) {
  const page = el("section", "dp-wire-page");
  const to = line("To", draft.to.name);
  to.append(btn("Change", change));
  const modes = el("div", "dp-wire-modes");
  const field = el("textarea", "dp-wire-field");
  field.setAttribute("aria-label", "Message");
  field.dir = "auto";
  field.autocomplete = "off";
  const next = btn("Review draft →", review, "dp-wire-primary");
  field.oninput = () => {
    draft.edited.add(draft.mode);
    draft.texts[draft.mode] = field.value;
    next.disabled = !field.value.trim();
  };
  function mode(label) {
    draft.mode = label;
    for (const b of modes.children) b.setAttribute("aria-pressed", String(b.textContent === label));
    field.value = draft.texts[label];
    next.disabled = !field.value.trim();
  }
  for (const label of Object.keys(draft.texts)) modes.append(btn(label, () => mode(label)));
  mode(draft.mode);
  const foot = el("footer", "dp-wire-actions");
  foot.append(el("span", "dp-wire-note", "Draft only · nobody notified"), next);
  page.append(to, modes, field, references(draft, false), foot);
  return page;
}

// The bridge addresses by name. Check that the reviewed UUID still owns it,
// and that this exact proof is still open after the asynchronous check.
async function offer({ page, draft, status, button }, { to, text, refs }) {
  if (button.disabled) return;
  button.disabled = true;
  status.textContent = "Checking address…";
  status.focus();
  try {
    const [live] = await window.applePi.sql("SELECT name FROM trajectories WHERE id=? AND retired_at IS NULL", [to.id]);
    if (!page.closest("dialog[open]") || !page.isConnected) return;
    if (document.hidden || page.closest("[hidden],[inert]")) status.textContent = "Draft paused. Review and try again.";
    else if (!to.name || live?.name !== to.name)
      status.textContent = "Address changed. Choose another teammate or refresh the board.";
    else {
      window.applePi.draft(text, { to: [to.name], refs });
      draft.edited.delete(draft.mode);
      status.textContent = "Draft offered. Nothing sent. Check the recipients in Chat.";
      button.textContent = "Offered";
      return;
    }
  } catch {
    status.textContent = "Couldn’t prepare the draft. Check the address and try again.";
  }
  button.disabled = false;
}
function proofPage(draft, back) {
  const page = el("section", "dp-wire-page");
  const { to } = draft,
    text = draft.texts[draft.mode],
    refs = [draft.subject, ...draft.refs.filter((ref) => draft.selected.has(ref))];
  const copy = el("div", "dp-wire-copy", text);
  copy.dir = "auto";
  const status = el(
    "div",
    "dp-wire-note",
    "Check recipients in Chat. Choose “Use” if prompted; “Append” keeps prior recipients. Nothing sends here.",
  );
  status.setAttribute("role", "status");
  status.tabIndex = -1;
  const foot = el("footer", "dp-wire-actions");
  const button = btn(
    "Draft in Chat ↗",
    () => offer({ page, draft, status, button }, { to, text, refs }),
    "dp-wire-primary",
  );
  foot.append(btn("← Edit", back), button);
  page.append(line("To", to.name), copy, references(draft, true), status, foot);
  return page;
}
function prepare(person, refs) {
  const subject = `trajectory:${person.id}`;
  const extras = [...new Set(refs)].filter((ref) => ref !== subject);
  const texts = {
    Investigate: `Please check the referenced work for ${person.name}. What’s still open, and is there a decision or handoff that needs me?`,
    Resume: `Please check the referenced work for ${person.name}. If it’s yours to continue and still needed, resume from the last verified step. Otherwise, tell me what’s needed.`,
    Custom: "",
  };
  return {
    subject,
    edited: new Set(),
    refs: extras,
    selected: new Set(extras),
    to: person,
    texts,
    mode: "Investigate",
  };
}
export function createComposer(root) {
  let dialog;
  function close() {
    dialog?.close();
    dialog?.remove();
    dialog = null;
  }
  function show(agent, context, all) {
    close();
    const person = ({ id, name }) => ({ id, name });
    const subject = person(agent);
    const draft = prepare(subject, context.refs);
    const people = all.map((p) => ({
      ...person(p),
      taskTitle: p.taskTitle,
      taskRef: p.taskId ? `task:${p.taskId}` : "",
    }));
    const slip = el("dialog", "dp-wire");
    dialog = slip;
    slip.contentEditable = "false";
    const head = el("header", "dp-wire-head");
    const title = el("h2");
    const cancel = btn("Close", dismiss);
    head.append(title, cancel);
    const body = el("div", "dp-wire-body");
    body.tabIndex = -1;
    body.autofocus = true;
    slip.append(head, body);
    let back;
    function dismiss() {
      if (!draft.edited.size) return close();
      const actions = el("footer", "dp-wire-actions");
      const keep = btn("Keep editing", edit, "dp-wire-primary");
      actions.append(btn("Discard draft", close), keep);
      step("Discard your edits?", actions, edit);
      cancel.hidden = true;
      keep.focus();
    }
    function step(name, page, escape = dismiss) {
      back = escape;
      cancel.hidden = false;
      slip.scrollTop = 0;
      title.textContent = name;
      slip.setAttribute("aria-label", name);
      body.replaceChildren(line("About", subject.name), page);
      if (slip.open) body.focus({ preventScroll: true });
    }
    function edit() {
      step("Ask a teammate", editPage(draft, change, proof));
    }
    function change() {
      const page = addresses(
        people,
        draft.to,
        (p) => {
          draft.to = person(p);
          edit();
        },
        edit,
      );
      step("Choose a teammate", page, edit);
      page.querySelector("input").focus({ preventScroll: true });
    }
    function proof() {
      step("Review · unsent", proofPage(draft, edit), edit);
    }
    slip.onkeydown = (e) => e.stopPropagation();
    slip.oncancel = (e) => {
      e.preventDefault();
      back();
    };
    root.append(slip);
    edit();
    slip.showModal();
    slip.scrollTop = 0;
  }
  return { show, close };
}
