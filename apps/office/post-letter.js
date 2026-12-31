import { postmark, postage } from "./post-art.js";

export function element(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = `po-${cls}`;
  if (text != null) el.textContent = text;
  return el;
}
export function button(label, act, cls, title) {
  const b = element("button", cls, label);
  b.type = "button";
  b.onclick = act;
  if (title) b.title = title;
  return b;
}
export const participants = (m) => [...new Map([m.from, ...m.to].map((p) => [p.id, p])).values()];
export const reference = (m) => `message:${m.id}`;
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function link(ref, label = ref) {
  const supported = /^(entry|file|task|state|run|observation|message|decision|agent|view):/.test(ref);
  if (!window.applePi?.open || !supported) return element("code", null, label);
  return button(`${label} ↗`, () => window.applePi.open(ref), "source", ref);
}
function address(person, filter) {
  const name = button(
    person.name,
    () => filter(person),
    "address",
    `Letters with ${person.name} · ${person.type} · ${person.id}`,
  );
  name.dir = "auto";
  return name;
}
function recipients(m, filter) {
  const line = element("div", "recipients");
  if (!m.to.length) line.append(element("span", "label", "No listed recipients"));
  let last;
  for (const p of m.to) {
    const label = { participant: "Broadcast", closer: "Task closer", responder: "Responder" }[p.reason] ?? "To";
    if (label === last) line.append("  ·  ");
    else line.append(element("span", "label", label));
    line.append(address(p, filter));
    last = label;
  }
  return line;
}
function heading(m, { filter }) {
  const row = element("header");
  const sender = element("div", "sender");
  sender.append(element("span", "label", `From  /  ${m.from.type}`), address(m.from, filter));
  const mark = button("", () => filter(m.from), "frank", `Sort by ${m.from.name}`);
  mark.setAttribute("aria-label", mark.title);
  mark.append(postage(m.from.id), postmark(m.at));
  row.append(sender, mark, recipients(m, filter));
  return row;
}
function dispatch(m) {
  const line = element("div", "dispatch");
  line.append(element("time", null, date.format(new Date(m.at))));
  if (m.request) line.append(element("strong", null, "Request"));
  if (m.answers) line.append(link(`message:${m.answers}`, `Answers #${m.answers}`));
  if (m.task) line.append(link(`task:${m.task}`, `Task ${m.task}`));
  return line;
}
function enclosures(m) {
  const group = element("section", "enclosures");
  if (m.excerpt) group.append(element("p", null, "Excerpt · open the source for the complete message."));
  for (const file of m.attachments) {
    const size = file.size != null ? ` · ${file.size.toLocaleString()} B` : "";
    group.append(element("div", null, `Attachment · ${file.name || file.id}${size}`));
  }
  if (m.refs.length) group.append(element("span", "label", "References"), ...m.refs.map((ref) => link(ref)));
  if (m.more) group.append(element("p", null, "Some recipients or references omitted · see source."));
  return group;
}
function active(p, api) {
  return p.type === "agent" && !!p.name && api.getPeople().get(p.id)?.name === p.name;
}
function carry(m, api) {
  const ref = reference(m);
  const label = () => (api.getBag().some((c) => c.ref === ref) ? "Put away" : "Carry");
  const b = button(
    label(),
    () => {
      api.carry({
        ref,
        kind: "inbox",
        title: `${m.from.name} · #${m.id}`,
        subtitle: date.format(new Date(m.at)),
        agents: participants(m)
          .filter((p) => p.type === "agent")
          .map((p) => p.id),
        body: "Open the message source to read this letter.",
      });
      b.textContent = label();
    },
    "carry",
    "Carry this reference in your bag",
  );
  return b;
}
// Check both the directory identity and the live roster at handoff. Editing,
// folding the reply or leaving the room cancels an in-flight handoff.
async function offer(person, text, ref, api, current) {
  const { trajectories } = await window.applePi.state();
  if (!current()) return;
  const found = trajectories.find((p) => p.id === person.id);
  if (!active(person, api) || found?.name !== person.name || found.retired_at)
    throw Error("Recipient changed. Refresh the post and check the name.");
  window.applePi.draft(text, { to: [person.name], refs: [ref] });
  return `Review in Apple Pi. Use drafts to ${person.name}; Append keeps prior recipients.`;
}
function reply(m, people, { api, drafts, edited }, close) {
  const panel = element("section", "reply"),
    line = element("div", "targets");
  const saved = drafts.get(m.id);
  const recipient = element("select");
  recipient.setAttribute("aria-label", "Draft recipient");
  if (saved && !people.some((p) => p.id === saved.to.id && p.name === saved.to.name)) people.unshift(saved.to);
  for (const [i, p] of people.entries())
    recipient.add(new Option(`${p.name}${active(p, api) ? "" : " (unavailable)"}`, String(i)));
  if (saved) recipient.selectedIndex = people.findIndex((p) => p.id === saved.to.id && p.name === saved.to.name);
  const text = element("textarea");
  text.setAttribute("aria-label", "Reply text");
  text.placeholder = "Write a reply…";
  text.value = saved?.text ?? "";
  const note = element("small", null, "Only a draft · kept in this window.");
  note.setAttribute("role", "status");
  const draft = button("Draft in Apple Pi ↗", submit, "action");
  const end = element("div", "tools");
  end.append(note, draft);
  line.append(
    element("span", "label", "To"),
    recipient,
    link(reference(m), `#${m.id}`),
    button("Fold", close, "fold", "Keep here · Esc"),
  );
  panel.append(line, text, end);
  let version = 0;
  const person = () => people[recipient.selectedIndex];
  function check() {
    draft.disabled = !text.value.trim() || !active(person(), api);
  }
  function store() {
    ++version;
    const was = drafts.has(m.id);
    if (text.value) drafts.set(m.id, { text: text.value, to: person() });
    else drafts.delete(m.id);
    if (was !== drafts.has(m.id)) edited(m);
    note.textContent = "Only a draft · kept in this window.";
    check();
  }
  async function submit() {
    const turn = ++version;
    const current = () => turn === version && panel.isConnected && !panel.closest("[hidden],[inert]");
    draft.disabled = true;
    note.textContent = "Checking address…";
    try {
      const result = await offer(person(), text.value, reference(m), api, current);
      if (current()) note.textContent = result;
    } catch {
      if (current()) note.textContent = "Could not prepare draft. Refresh and check the recipient.";
    } finally {
      if (current()) check();
    }
  }
  text.oninput = recipient.onchange = store;
  check();
  return panel;
}
function footer(m, options) {
  const { api, drafts } = options;
  const bar = element("footer"),
    tools = element("div", "tools");
  tools.append(link(reference(m), `#${m.id}`), carry(m, api));
  const people = participants(m).filter((p) => active(p, api));
  const main = people[0];
  if (main) tools.append(button(`Meet ${main.name}`, () => api.meet(main.id), "meet", `Meet ${main.name}`));
  const label = () => (drafts.has(m.id) ? "Resume draft" : main?.id === m.from.id ? "Write back" : "Write a note");
  const write = button(
    label(),
    () => {
      const panel = reply(m, [...people], options, () => {
        write.textContent = label();
        bar.replaceChildren(tools);
        write.focus();
      });
      bar.replaceChildren(panel);
      panel.querySelector("textarea").focus();
    },
    "action",
    "Address a draft · R",
  );
  if ((main || drafts.has(m.id)) && window.applePi?.draft && window.applePi.state) tools.append(write);
  bar.append(tools);
  return bar;
}
export function letter(m, options) {
  const sheet = element("div", "sheet");
  const article = element("article");
  article.tabIndex = 0;
  article.setAttribute("aria-label", `Message ${m.id} from ${m.from.name}`);
  const body = element("div", "body", m.body || (m.attachments.length ? "" : "(No text)"));
  body.dir = "auto";
  article.append(heading(m, options), dispatch(m), body, enclosures(m));
  sheet.append(article, footer(m, options));
  return sheet;
}
