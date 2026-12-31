import "./switch-detail.css";
import { openable } from "./sources-library.js";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function part(tag, cls, text = "") {
  const el = document.createElement(tag);
  if (cls) el.className = `sw-${cls}`;
  el.textContent = text;
  return el;
}
function key(text, cls, onclick) {
  return Object.assign(part("button", cls, text), { type: "button", onclick });
}
const rubric = (text) => part("div", "rubric", text);
const hint = (text) => part("div", "hint", text);
const refs = (e) => [e.ref, ...e.refs];
const serial = (e) => e.ref.replace(/^message:/, "#");
function source(ref) {
  if (!openable(ref) || /^task:\d+@/.test(ref) || !window.applePi?.open) return part("code", "source", ref);
  const b = key(ref, "source", () => window.applePi.open(ref));
  b.title = "Open source in Apple Pi";
  return b;
}
function party(side, p, { onPerson, names }) {
  const row = part("div", "party");
  const name = key(names.get(p.id), "name", () => onPerson(p.id));
  name.dir = "auto";
  name.title = `Follow ${p.name} · ${p.id}`;
  row.append(rubric(side), name);
  return row;
}
function slip(e, ctx) {
  const group = part("section", "slip");
  const heading = part("header", "stamp", e.label);
  heading.append(part("time", null, date.format(new Date(e.at))));
  heading.lastChild.title = e.at;
  group.append(
    heading,
    party("From", ctx.people.get(e.from), ctx),
    party("To", ctx.people.get(e.to), ctx),
    hint(e.reason),
  );
  if (e.pending) group.append(part("div", "pending", "Request open · no formal answer recorded"));
  const evidence = part("div", "refs");
  evidence.append(...refs(e).map(source));
  group.append(evidence);
  return group;
}
// A component can branch. Describe links by exact source, never by
// adjacency on the ticket or by the order of the deliveries.
function links(e, edges) {
  const number = (id) => serial(edges.get(id));
  const notes = [];
  if (edges.has(e.replyTo)) notes.push(`Answers ${number(e.replyTo)}`);
  if (edges.has(e.answer)) notes.push(`Answered by ${number(e.answer)}`);
  const cited = (e.via ?? []).filter((id) => edges.has(id)).map(number);
  if (cited.length) notes.push(`Cites ${cited.join(", ")}`);
  return notes.join(" · ");
}
function traceRow(e, { edges, names, onEdge, edge }) {
  const row = key("", "step", () => onEdge(e.id));
  const direction = part("strong");
  direction.append(part("bdi", null, names.get(e.from)), " → ", part("bdi", null, names.get(e.to)));
  const detail = links(e, edges);
  row.append(direction, hint(`${serial(e)} · ${e.label}${detail ? " · " + detail : ""}`));
  if (e.id === edge) row.ariaCurrent = "true";
  if (e.pending) row.append(part("span", "open", "Open request"));
  row.title = `${e.ref} · ${e.at}`;
  return row;
}
function trace(ctx) {
  const group = part("section", "trace");
  const ids = ctx.chain.filter((id) => ctx.edges.has(id));
  if (ids.length < 2) {
    group.append(
      rubric("Trace"),
      hint("No formal reply or onward citation links this delivery to another in the sample."),
    );
    return group;
  }
  group.append(
    rubric(`Linked deliveries  /  ${ids.length}`),
    hint("Oldest first · links can branch. Selecting a link outside the filter clears it."),
  );
  for (const id of ids) group.append(traceRow(ctx.edges.get(id), ctx));
  return group;
}
function directory(ctx) {
  const p = ctx.people.get(ctx.person);
  const group = part("section", "directory");
  if (!ctx.visible.length) {
    group.append(part("h2", null, "No deliveries here"), hint("Reset filters or refresh the sample."));
    return group;
  }
  if (!p) {
    group.append(
      part("h2", null, "Trace a line"),
      hint("Choose a cord to inspect its source and follow its links, or choose a person to see their deliveries."),
    );
    return group;
  }
  const matching = ctx.visible.map((id) => ctx.edges.get(id)).filter((e) => e && (e.from === p.id || e.to === p.id));
  group.append(part("h2", null, p.name), hint(p.id));
  if (p.retired) group.append(hint("Retired"));
  group.append(rubric(`Matching deliveries  /  ${matching.length}`));
  if (!matching.length) group.append(hint("No matches in this selection."));
  for (const item of matching) group.append(traceRow(item, ctx));
  return group;
}
function active(api, p) {
  return !!p?.name && !p.retired && api.getPeople().get(p.id)?.name === p.name;
}
function preview(api, person, text, chosen, back) {
  const page = part("section", "review");
  const note = hint("In Apple Pi, “Use” addresses this agent. “Append” keeps prior recipients. Check before sending.");
  note.role = "status";
  const offer = key("Offer draft ↗", "primary", submit);
  page.append(
    key("← Edit", "edit", back),
    rubric("Recipient"),
    part("h2", null, person.name),
    hint(person.id),
    part("div", "copy", text),
    rubric("References"),
    ...chosen.map((ref) => part("code", null, ref)),
    note,
    offer,
  );
  async function submit() {
    const current = () =>
      page.isConnected &&
      page.closest("dialog")?.open &&
      !page.closest("[inert],[hidden]") &&
      page.getClientRects().length;
    offer.disabled = true;
    note.textContent = "Checking recipient…";
    try {
      const { trajectories } = await window.applePi.state();
      if (!current()) return;
      const live = trajectories.find((p) => p.id === person.id);
      if (!active(api, person) || live?.name !== person.name || live.retired_at) {
        note.textContent = "Recipient changed. Close and refresh the board before drafting again.";
      } else {
        window.applePi.draft(text, { to: [person.name], refs: chosen });
        note.textContent = "Review the draft and recipients in Apple Pi. Nothing sent.";
        offer.textContent = "Draft offered";
      }
    } catch {
      if (!current()) return;
      note.textContent = "Could not prepare draft. Check your connection and retry.";
      offer.disabled = false;
    }
    note.scrollIntoView({ block: "nearest" });
  }
  return page;
}
function compose(api, record, parties, e) {
  const page = part("section", "compose");
  const to = part("select");
  to.ariaLabel = "Draft recipient";
  to.add(new Option("Choose one agent…", ""));
  for (const p of parties) {
    const option = new Option(p.name, p.id);
    if (!active(api, p)) {
      option.disabled = true;
      option.text += " (unavailable)";
    } else if (p.id === record.to?.id && p.name === record.to.name) option.selected = true;
    to.add(option);
  }
  const text = part("textarea");
  text.ariaLabel = "Follow-up";
  text.placeholder = "What would you like to ask?";
  text.autocomplete = "off";
  text.spellcheck = false;
  text.rows = 5;
  text.value = record.text;
  const next = key("Preview →", "primary", review);
  page.append(rubric("To"), to, text, rubric("Include references · choose at least one"));
  for (const ref of refs(e)) {
    const label = part("label"),
      check = part("input");
    check.type = "checkbox";
    check.checked = record.chosen.has(ref);
    check.onchange = () => {
      if (check.checked) record.chosen.add(ref);
      else record.chosen.delete(ref);
    };
    label.append(check, part("code", null, ref));
    page.append(label);
  }
  page.append(hint("Kept in this window until reload. Only your text and checked references go into the draft."), next);
  function update() {
    record.text = text.value;
    record.to = parties.find((p) => p.id === to.value);
    next.disabled = !record.to || !record.text.trim() || !record.chosen.size;
  }
  function review() {
    const chosen = refs(e).filter((ref) => record.chosen.has(ref));
    if (!chosen.length) return;
    const proof = preview(api, record.to, record.text, chosen, () => {
      proof.replaceWith(page);
      next.focus();
    });
    page.replaceWith(proof);
    proof.querySelector("button").focus();
  }
  page.onchange = page.oninput = update;
  update();
  return page;
}
// A refresh can move the original delivery out of the sample. Keep only
// that slip and its two identities with the draft, not the whole graph.
function outbox(root, api) {
  const drafts = new Map();
  const list = part("select", "saved");
  list.ariaLabel = "Resume a follow-up in this window";
  let button, selected;
  function update() {
    list.replaceChildren(new Option(`Drafts · ${drafts.size}`, ""));
    for (const { e, parties } of drafts.values())
      list.add(new Option(`${serial(e)} · ${parties.map((p) => p.name).join(" → ")}`, e.id));
    list.hidden = !drafts.size;
    if (button) button.textContent = drafts.has(selected) ? "Resume follow-up" : "Draft follow-up";
  }
  function write(e, parties) {
    const record = drafts.get(e.id) ?? { text: "", chosen: new Set([e.ref]) };
    record.e = e;
    record.parties = parties;
    record.chosen = new Set(refs(e).filter((ref) => record.chosen.has(ref)));
    const d = part("dialog", "draft");
    d.ariaLabel = `Draft follow-up · ${e.ref}`;
    const top = part("header", "top");
    top.append(
      rubric(`Follow-up  /  ${serial(e)}`),
      key("Close", "close", () => d.close()),
    );
    d.append(top, compose(api, record, parties, e));
    d.onclose = () => {
      d.remove();
      if (record.text) drafts.set(e.id, record);
      else drafts.delete(e.id);
      update();
    };
    root.append(d);
    d.showModal();
    d.querySelector("select").focus();
  }
  list.onchange = () => {
    const saved = drafts.get(list.value);
    list.value = "";
    if (saved) write(saved.e, saved.parties);
  };
  function follow(ctx, e) {
    const parties = [ctx.people.get(e.from), ctx.people.get(e.to)];
    const foot = part("footer", "foot");
    selected = e.id;
    button = key("", "primary", () => write(e, parties));
    update();
    if (!parties.some((p) => active(api, p)) && !drafts.has(e.id))
      foot.append(hint("No active recipient in the directory."));
    else if (window.applePi?.draft && window.applePi.state) foot.append(button);
    return foot;
  }
  update();
  return { list, follow };
}
const index = (items) => new Map(items.map((item) => [item.id, item]));
export function switchDetail(root, { api, onPerson, onEdge }) {
  const box = outbox(root, api);
  const ticket = part("article", "ticket");
  root.append(ticket);
  function close() {
    root.querySelector("dialog.sw-draft[open]")?.close();
  }
  function show(data) {
    const ctx = { ...data, onPerson, onEdge, people: index(data.people), edges: index(data.edges) };
    const e = ctx.edges.get(ctx.edge);
    close();
    const body = part("div", "body");
    body.tabIndex = 0;
    const head = part("header", "top");
    head.append(rubric(e ? "Delivery slip" : "Directory"), box.list, part("span", "serial", e ? serial(e) : "OPS"));
    ticket.replaceChildren(head, body);
    if (e) {
      body.append(slip(e, ctx), trace(ctx));
      ticket.append(box.follow(ctx, e));
    } else body.append(directory(ctx));
  }
  return {
    show,
    close,
    destroy() {
      close();
      ticket.remove();
    },
  };
}
