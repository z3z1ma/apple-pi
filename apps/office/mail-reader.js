import "./mail-reader.css";
import { el, button } from "./panes.js";
import { postage } from "./post-art.js";
import { openable } from "./sources-library.js";

// Keep drafts local to this session, never in layout data or the host bookmark.
const drafts = new WeakMap();
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function stamp(at) {
  const when = new Date(at);
  const time = el("time", "mr-time", Number.isFinite(+when) ? date.format(when) : "");
  time.dateTime = at;
  time.title = at;
  return time;
}
const note = (text) => el("div", "mr-note", text);
const label = (text) => el("strong", "mr-label", text);
function reference(ref) {
  return { kind: "reference", ref, title: ref, subtitle: "Linked reference", body: "", agents: [] };
}
function original(ref, api) {
  const link = button(
    ref,
    async () => {
      try {
        await window.applePi.open(ref);
      } catch {
        api.notice("The original could not be opened.");
      }
    },
    "mr-link",
  );
  link.title = "Open original in Apple Pi";
  return link;
}
function address(ref, api) {
  if (ref.startsWith("file:")) return button(ref, () => api.showCard(reference(ref), "files"), "mr-link");
  if (openable(ref) && !/^task:\d+@/.test(ref)) return original(ref, api);
  return el("code", "mr-ref", ref);
}
function evidence(m, api) {
  const group = el("details", "mr-evidence");
  const n = m.refs.length;
  group.append(el("summary", "", n ? `Original & ${n} reference${n === 1 ? "" : "s"}` : "Original"));
  group.append(address(m.ref, api), ...m.refs.map((ref) => address(ref, api)));
  return group;
}
function letterhead(item, detail, api) {
  const header = el("header", "mr-cover"),
    line = el("div", "mr-line");
  const title = el("h2", "mr-title", item.title);
  title.dir = "auto";
  const kind = { work: "Return", decision: `Decision ${item.decisionId} · r${item.revision}`, thread: "Conversation" }[
    item.kind
  ];
  line.append(label(kind));
  if (item.kind !== "thread") {
    const status = el("strong", "mr-status", item.status);
    status.dataset.status = item.status;
    line.append(status);
  }
  line.append(stamp(item.at));
  const desk = el("div", "mr-line");
  desk.append(note(item.agentId ? "Desk:" : "Requested by:"), el("bdi", "mr-name", item.name));
  const stampArt = button("", () => api.showCard(detail.card, "sources"), "mr-stamp");
  stampArt.append(postage(item.agentId || item.ref, 1));
  stampArt.title = "Read in Sources · drag to a Dock app to cite this record";
  stampArt.ariaLabel = stampArt.title;
  stampArt.draggable = true;
  stampArt.ondragstart = (e) => api.dragCard(e, detail.card);
  header.append(stampArt, line, title, desk);
  return header;
}
function jump(m, api) {
  const b = button("Show in Chat", () => {
    try {
      api.jumpChat(m.agentId, m.seq);
    } catch {
      api.notice("Could not open Chat at this entry.");
    }
  });
  b.disabled = !api.getPeople().has(m.agentId);
  b.title = b.disabled ? "Desk unavailable" : `Open Chat at entry ${m.seq}`;
  return b;
}
function message(m, api) {
  const section = el("section", "mr-message"),
    top = el("div", "mr-line");
  top.append(el("bdi", "mr-name", m.name), stamp(m.at));
  if (Number.isSafeInteger(m.seq) && m.seq >= 0 && m.agentId) top.append(jump(m, api));
  section.append(top, prose(m), evidence(m, api));
  return section;
}
function prose(m) {
  const body = el("div", "mr-prose", m.body);
  body.dir = "auto";
  return body;
}
// A single prompt or response can be several screens tall. Keep the other
// entries reachable without substituting a guessed answer for chronology.
function positions(sheet, actions, messages, sections) {
  const picker = el("select", "mr-positions");
  picker.ariaLabel = "Go to message";
  picker.add(new Option(`${messages.length} messages`, ""));
  messages.forEach((m, i) => {
    const sample = m.body.slice(0, 100).replace(/\s+/g, " ").trim();
    picker.add(new Option(`${i + 1}. ${m.name} · ${sample}`, String(i)));
  });
  picker.onchange = () => {
    const section = sections[picker.selectedIndex - 1];
    picker.selectedIndex = 0;
    if (!section) return;
    const bar = getComputedStyle(actions).position === "sticky" ? actions.offsetHeight : 0;
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    sheet.scrollTop += section.getBoundingClientRect().top - sheet.getBoundingClientRect().top - bar;
  };
  return picker;
}
function directory(api, item, saved) {
  const to = el("select", "mr-to");
  to.ariaLabel = "Recipient";
  const roster = [...api.getPeople().values()]
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  to.add(new Option("Choose an agent…", ""));
  for (const p of roster) {
    const local = p.id === item.agentId && p.name === item.name;
    const option = new Option(local ? `${p.name} · this letter` : p.name, p.id);
    option.selected = saved ? p.id === saved.person?.id && p.name === saved.person.name : local;
    to.add(option);
  }
  return { to, selected: () => roster.find((p) => p.id === to.value) };
}
function attachments(item, detail, chosen) {
  const box = el("div", "mr-attachments");
  const refs = new Map([[item.ref, detail.card]]);
  for (const m of detail.messages)
    refs.set(m.ref, refs.get(m.ref) ?? { ...reference(m.ref), title: `${m.name} · ${stamp(m.at).textContent}` });
  const cited = [...detail.refs, ...detail.messages.flatMap((m) => m.refs)];
  for (const ref of cited) if (!refs.has(ref)) refs.set(ref, reference(ref));
  for (const ref of chosen) if (!refs.has(ref)) refs.set(ref, reference(ref));
  const checks = [];
  for (const [ref, card] of refs) {
    const check = el("input", "");
    check.type = "checkbox";
    check.checked = chosen.has(ref);
    const row = el("label", "");
    const info = el("div", "");
    if (card.title !== ref) info.append(el("strong", "mr-legend", card.title));
    info.append(el("code", "", ref));
    row.append(check, info);
    box.append(row);
    checks.push({ check, card });
  }
  return { box, cards: () => checks.filter((c) => c.check.checked).map((c) => c.card) };
}
function visible(panel) {
  return (
    panel.isConnected &&
    panel.closest("dialog")?.open &&
    !panel.closest("[hidden],[inert]") &&
    panel.getClientRects().length
  );
}
function active(panel, api, p, { trajectories }) {
  const live = trajectories.find((x) => x.id === p.id);
  return visible(panel) && live?.name === p.name && !live.retired_at && api.getPeople().get(p.id)?.name === p.name;
}
function preview(api, person, payload, back, done) {
  const panel = el("section", "mr-panel"),
    head = el("div", "mr-line");
  const info = note(`Appends to your draft in Chat with ${person.name}. Check the full draft there before sending.`);
  info.role = "status";
  const place = button("Add to Chat draft", submit, "mr-primary");
  head.append(button("‹ Edit", back), label("Review · nothing sent"));
  panel.append(
    head,
    el("strong", "mr-name", `To: ${person.name}`),
    note(person.id),
    el("div", "mr-preview", payload.text),
    label(payload.cards.length ? "References" : "No references"),
    ...payload.cards.map((c) => el("code", "mr-ref", c.ref)),
    info,
    place,
  );
  async function submit() {
    place.disabled = true;
    info.textContent = "Checking recipient…";
    try {
      if (!active(panel, api, person, await window.applePi.state())) {
        info.textContent = "Recipient or desk changed. Reopen the draft and choose again.";
        return;
      }
      // Native modal focus would otherwise block the destination editor,
      // and close could bring Mail back in front of Chat.
      const dialog = panel.closest("dialog");
      dialog.close();
      let placed = false;
      try {
        placed = api.prepareChat(person.id, payload);
      } finally {
        if (!placed && dialog.isConnected) dialog.showModal();
      }
      if (placed) {
        done();
        return;
      }
      info.textContent = "Chat couldn’t add the draft. Your copy is still in Mail.";
    } catch {
      if (!visible(panel)) return;
      info.textContent = "Could not prepare draft. Check your connection.";
    }
    place.disabled = false;
  }
  return panel;
}
function compose(host, api, item, detail, book, update) {
  const dialog = el("dialog", "mr-draft private-surface");
  dialog.ariaLabel = "Follow-up draft";
  const page = el("section", "mr-panel"),
    head = el("div", "mr-line");
  const saved = book.get(item.ref);
  const { id, ref, kind, name, agentId, title } = item;
  const envelope = { id, ref, kind, name, agentId, title };
  const { to, selected } = directory(api, item, saved);
  const { box, cards } = attachments(item, detail, saved?.chosen ?? new Set([item.ref]));
  const field = el("textarea", "");
  field.ariaLabel = "Follow-up";
  field.placeholder = "Write a follow-up…";
  field.rows = 5;
  field.autocomplete = "off";
  field.spellcheck = false;
  field.maxLength = 32000;
  field.value = saved?.text ?? "";
  const check = button("Review…", review, "mr-primary");
  const hint = note("");
  hint.role = "status";
  const discard = button("Discard", clear);
  head.append(
    label("Follow-up"),
    button("Close", () => dialog.close()),
  );
  const controls = el("div", "mr-line");
  controls.append(discard, check);
  page.append(
    head,
    el("strong", "mr-subject", item.title),
    to,
    field,
    label("Include references"),
    box,
    hint,
    controls,
  );
  function sync() {
    const chosen = new Set(cards().map((c) => c.ref));
    const text = field.value,
      person = selected();
    check.disabled = !person || !text.trim() || chosen.size > 12;
    discard.disabled = !text;
    hint.textContent =
      chosen.size > 12
        ? "Choose up to 12 references."
        : "Private to this Space until reload. Close to keep editing later.";
    const changed = book.has(item.ref) !== Boolean(text);
    if (text) {
      book.delete(item.ref);
      book.set(item.ref, { item: envelope, text, person, chosen });
    } else book.delete(item.ref);
    if (changed) update();
  }
  function clear() {
    book.delete(item.ref);
    dialog.close();
    update();
  }
  function swap(target, next) {
    target.replaceWith(next);
    dialog.scrollTop = 0;
    next.querySelector("button").focus();
  }
  function review() {
    const proof = preview(api, selected(), { text: field.value, cards: cards() }, () => swap(proof, page), clear);
    swap(page, proof);
  }
  page.oninput = page.onchange = sync;
  sync();
  dialog.append(page);
  host.append(dialog);
  dialog.onclose = () => {
    if (!dialog.open) dialog.remove();
  };
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.showModal();
  field.focus();
  return dialog;
}
export function mailReader(root, a, api, state, hooks = {}) {
  if (!drafts.has(state)) drafts.set(state, new Map());
  const book = drafts.get(state);
  let dialog, current;
  function launch(item, detail) {
    if (dialog?.open || !root.isConnected) return;
    const host = root.closest(".pm-mail") ?? root;
    dialog = compose(host, api, item, detail, book, () => {
      current?.update();
      hooks.draftsChanged?.();
    });
  }
  function resume(item) {
    const saved = book.get(item.ref);
    if (!saved) return;
    const card = { ...reference(item.ref), title: saved.item.title };
    const detail = current?.item.ref === item.ref ? current.detail : { card, messages: [], refs: [] };
    launch(saved.item, detail);
  }
  // Drafts belong to exact records, not to the current row. A list refresh
  // may finish under the dialog without changing its subject or references.
  function clear() {
    current = null;
    root.replaceChildren();
  }
  function destroy() {
    dialog?.close();
    dialog = null;
    clear();
  }
  function show(item, detail) {
    clear();
    const sheet = el("div", "mr-reader");
    sheet.tabIndex = 0;
    sheet.role = "region";
    sheet.ariaLabel = "Mail reader";
    const actions = el("div", "mr-actions");
    const draft = button("", () => launch(item, detail), "mr-primary");
    current = { item, detail, update };
    function update() {
      draft.textContent = book.has(item.ref) ? "Resume draft…" : "Follow up…";
    }
    update();
    if (item.kind === "decision")
      actions.append(button("Review decision", () => api.decision(item.decisionId, item.revision)));
    const notes = button("+ Notes", () => api.showCard(detail.card, "notes"));
    notes.title = `Add to Notes on ${a.name}’s desk`;
    notes.ariaLabel = notes.title;
    actions.append(
      button("Sources", () => api.showCard(detail.card, "sources")),
      notes,
      draft,
    );
    sheet.append(letterhead(item, detail, api), actions);
    if (detail.warning) sheet.append(el("div", "mr-warning", detail.warning));
    if (detail.messages.length) {
      const sections = detail.messages.map((m) => message(m, api));
      if (sections.length > 1) actions.prepend(positions(sheet, actions, detail.messages, sections));
      sheet.append(...sections);
    } else sheet.append(prose({ ...item, body: detail.body }), evidence({ ...item, refs: detail.refs }, api));
    root.append(sheet);
  }
  return { show, clear, destroy, compose: resume, drafts: () => Array.from(book.values(), (d) => d.item).reverse() };
}
