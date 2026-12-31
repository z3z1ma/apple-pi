import { addressable, matches } from "./desk-team.js";
import { button, el } from "./panes.js";

function roster(api) {
  return Array.from(api.getPeople().values()).filter(addressable);
}
function picker(api) {
  const field = el("select", "");
  field.setAttribute("aria-label", "Draft recipient");
  field.add(new Option("Choose a recipient…", ""));
  const people = roster(api)
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const p of people) {
    const option = new Option(p.name, p.id);
    option.disabled = !matches(people, p);
    option.title = p.id;
    field.add(option);
  }
  if (!people.length) field.options[0].text = "No active recipients";
  return { field, selected: () => people.find((p) => p.id === field.value) };
}

// Capture once: neither a new grid selection nor a roster update can rewrite
// the message or quietly resolve the recipient to a different agent.
export function reviewPanel(api, content, back) {
  const panel = el("section", "tsi-review");
  const { field, selected } = picker(api);
  const who = el("code", "tsi-id");
  const note = el("textarea", "");
  note.placeholder = "Ask about these numbers… (optional)";
  note.setAttribute("aria-label", "Question or note");
  const paper = el("pre", "tsi-paper");
  paper.tabIndex = 0;
  const status = el("div", "tsi-status");
  status.role = "status";
  const copy = button("Copy to Chat", transfer, "tsi-strong");
  const cancel = button("Back", back);
  const footer = el("div", "tsi-row");
  footer.append(cancel, copy);
  const title = el("div", "tsi-row");
  title.append(el("strong", "", "Review draft"), el("span", "tsi-badge", "Frozen copy"));
  panel.append(
    title,
    field,
    who,
    note,
    el("b", "tsi-label", "Exact message"),
    paper,
    el("div", "tsi-caption", "Copies text to a private Team Draft. No attachments. Nothing sent."),
    status,
    footer,
  );
  let draft;
  function change() {
    const person = selected();
    const text = note.value ? `${note.value}\n\n${content}` : content;
    draft = person ? { text, to: [{ name: person.name, id: person.id }], cards: [] } : null;
    who.textContent = person ? `${person.name} · ${person.id}` : "";
    paper.textContent = text;
    copy.disabled = !draft || text.length > 32000;
    status.textContent =
      text.length > 32000
        ? `Shorten by ${text.length - 32000} characters.`
        : `${text.length.toLocaleString()} / 32,000 characters`;
  }
  function freeze(value) {
    copy.disabled = cancel.disabled = field.disabled = note.disabled = value;
  }
  async function transfer() {
    if (copy.disabled || !draft || !panel.isConnected) return;
    if (!matches(roster(api), draft.to[0])) {
      status.textContent = "Address changed. Go back and choose again.";
      return;
    }
    freeze(true);
    status.textContent = "Opening Team Draft…";
    let ok = false;
    try {
      ok = await api.brief(draft);
    } catch {
      /* A closing desk can invalidate the handoff. */
    }
    if (!panel.isConnected) return;
    if (!ok) {
      freeze(false);
      status.textContent = "Couldn’t copy. Check the address and retry.";
      return;
    }
    cancel.disabled = false;
    cancel.textContent = "Done";
    copy.hidden = true;
    status.textContent = "Copied to Chat · unsent";
  }
  field.onchange = note.oninput = change;
  change();
  return panel;
}
