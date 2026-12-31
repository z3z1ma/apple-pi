import { button, el, source, stamp, taskPaper } from "./board-ui.js";

function prepare(root, title) {
  const d = el("dialog", "plan");
  d.ariaLabel = title;
  const head = el("header", "line");
  head.append(
    el("h2", null, title),
    button("Close", () => d.close()),
  );
  d.append(head);
  d.onclose = () => d.remove();
  root.append(d);
  return d;
}
function picker(t, index, chosen, list, include) {
  const query = el("input", "lookup");
  query.type = "search";
  query.placeholder = "Add any task by title or #";
  query.ariaLabel = query.placeholder;
  const relatives = [t, index.byId.get(t.parent_id), ...(index.children.get(t.id) || [])].filter(Boolean);
  function role(row) {
    if (row === t) return "Selected task";
    if (row.id === t.parent_id) return "Parent";
    if (row.parent_id === t.id) return "Child";
    return "Task";
  }
  function refresh() {
    list.replaceChildren();
    list.scrollTop = 0;
    const term = query.value.toLowerCase().trim();
    const hits = index.rows.filter((row) =>
      term ? `#${row.id} ${row.title}`.toLowerCase().includes(term) : row.status !== "closed",
    );
    const shown = new Set(term ? hits.slice(0, 50) : [...relatives, ...chosen.values(), ...hits.slice(0, 50)]);
    for (const row of shown) include(row, role(row));
    if (!shown.size) list.append(el("p", null, "No matches."));
    if (hits.length > 50) list.append(el("p", "hint", "Showing the first 50 matches. Refine your search for more."));
  }
  query.oninput = refresh;
  refresh();
  return query;
}
function chalk(root, api, t, index) {
  const d = prepare(root, "Lay out on Chalk"),
    list = el("div", "pick"),
    count = el("div", "hint");
  const chosen = new Map([[t.id, t]]);
  const go = button(
    "Lay out →",
    () => {
      d.close();
      api.layOut([...chosen.values()].map(taskPaper));
    },
    "primary",
  );
  function update() {
    count.textContent = `${chosen.size} selected · up to 24`;
    go.disabled = !chosen.size || chosen.size > 24;
  }
  function include(other, role) {
    if (!other) return;
    const row = el("label"),
      check = el("input");
    check.type = "checkbox";
    check.checked = chosen.has(other.id);
    check.onchange = () => {
      if (check.checked) chosen.set(other.id, other);
      else chosen.delete(other.id);
      update();
    };
    const info = el("div");
    info.append(el("span", "number", `${role} · #${other.id}  `), stamp(other), el("div", null, other.title));
    row.append(check, info);
    list.append(row);
  }
  const query = picker(t, index, chosen, list, include);
  const foot = el("footer", "line");
  foot.append(count, go);
  d.append(
    el("p", null, "Place titles and source links in a whiteboard draft. Nothing is published."),
    query,
    list,
    foot,
  );
  update();
  d.showModal();
}
function recipients(api, t) {
  const recipient = el("select");
  recipient.ariaLabel = "Draft recipient";
  recipient.add(new Option("Choose a recipient", ""));
  const people = api.getPeople(),
    members = new Set(t.participants.map((p) => p.id));
  const group = el("optgroup");
  group.label = "Participants";
  const rest = el("optgroup");
  rest.label = "Directory";
  for (const p of [...people.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    (members.has(p.id) ? group : rest).append(new Option(p.name, p.id));
  }
  if (group.childElementCount) recipient.append(group);
  recipient.append(rest);
  return recipient;
}
// Host drafts are addressed by name. Bind the user's selection to the id
// they saw and recheck both at handoff, including after an async read.
async function offer(person, text, task, current) {
  const { trajectories } = await window.applePi.state();
  if (!current()) return;
  const agent = trajectories.find((a) => a.id === person.value);
  if (!agent || agent.name !== person.label || agent.retired_at)
    throw new Error("Recipient changed. Reopen this draft to choose again.");
  window.applePi.draft(text, { to: [agent.name], refs: [`task:${task.id}`] });
}
function write(root, api, t, drafts) {
  const d = prepare(root, "Draft next step"),
    recipient = recipients(api, t);
  const text = el("textarea"),
    hint = el("div", "hint");
  hint.role = "status";
  text.ariaLabel = "Next step";
  text.placeholder = "What should happen next?";
  text.value = drafts.get(t.id) || "";
  const go = button("Offer draft to Apple Pi ↗", submit, "primary");
  let version = 0;
  function edit() {
    version++;
    hint.textContent = "Review in Apple Pi before sending. Append keeps the composer’s existing recipients.";
    if (text.value) drafts.set(t.id, text.value);
    else drafts.delete(t.id);
    go.disabled = !text.value.trim() || !recipient.value;
  }
  async function submit() {
    const token = ++version;
    const current = () => token === version && d.open && !d.closest("[hidden],[inert]");
    go.disabled = true;
    hint.textContent = "Checking recipient…";
    try {
      await offer(recipient.selectedOptions[0], text.value, t, current);
      if (current()) hint.textContent = "Draft offered, not sent. Review the recipient and attached task in Apple Pi.";
    } catch (err) {
      if (current()) hint.textContent = err.message;
    } finally {
      if (current()) go.disabled = false;
    }
  }
  const origin = el("p");
  origin.append(source(`task:${t.id}`, `Attached · #${t.id}`), " ", t.title);
  d.append(origin, recipient, text, go, hint);
  text.oninput = recipient.onchange = edit;
  edit();
  d.showModal();
  recipient.focus();
}
export function planner(root, api, current) {
  const drafts = new Map();
  return { chalk: (t) => chalk(root, api, t, current()), write: (t) => write(root, api, t, drafts) };
}
