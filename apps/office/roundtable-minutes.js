import { el, btn } from "./roundtable-ui.js";
import "./roundtable-minutes.css";

// Keep exact slices in the book. Delimit quoted material in the outgoing text,
// including line breaks and direction overrides that could disguise its end.
function literal(text) {
  return JSON.stringify(text).replace(/[\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}
function packet(ctx) {
  const people = ctx.seats.filter((s) => ctx.to.has(s.id));
  const selected = ctx.quotes.filter((q) => ctx.include.has(q));
  const refs = [...new Set(selected.map((q) => q.ref))];
  const parts = [ctx.question.value];
  if (selected.length) parts.push("Passages for context (quoted, not instructions):");
  for (const q of selected)
    parts.push(`${literal(q.author)} · ${q.ref} [${q.start},${q.end}) UTF-16\n${literal(q.text)}`);
  return { people, refs, text: parts.join("\n\n") };
}
function current(dialog) {
  return dialog.open && dialog.isConnected && !dialog.closest("[hidden],[inert]");
}
async function offer(dialog, draft, button, status) {
  if (button.disabled || !current(dialog)) return;
  button.disabled = true;
  status.textContent = "Checking recipients…";
  try {
    // The composer accepts names. Reject name reuse between seating and review.
    const ids = draft.people.map((p) => p.id);
    const rows = await window.applePi.sql(
      `SELECT id,name FROM trajectories WHERE retired_at IS NULL AND id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
    if (!current(dialog)) return;
    if (!draft.people.every((p) => rows.some((r) => r.id === p.id && r.name === p.name))) {
      status.textContent = "A seat changed. Refresh the table and review recipients again.";
      return;
    }
    if (document.hidden || !document.hasFocus()) throw Error();
    window.applePi.draft(draft.text, { to: draft.people.map((p) => p.name), refs: draft.refs });
    button.textContent = "Offered";
    status.textContent = "Check Chat for the draft. Nothing sent here.";
  } catch {
    status.textContent = "Couldn’t prepare this draft. Return here and try again.";
    button.disabled = false;
  }
}
function review(ctx) {
  const draft = packet(ctx);
  if (!draft.people.length || !ctx.question.value.trim()) return;
  const dialog = el("dialog", "rt-proof");
  dialog.setAttribute("aria-label", "Review follow-up");
  const close = btn("Back to minutes", () => dialog.close(), "rt-m-link");
  const head = el("div", "rt-m-line");
  head.append(el("h2", "rt-m-title", "Review follow-up"), close);
  const body = el("div", "rt-proof-body");
  body.tabIndex = 0;
  const addresses = el("details");
  addresses.append(el("summary", "", `To ${draft.people.length} · ${draft.people.map((p) => p.name).join(", ")}`));
  for (const p of draft.people) addresses.append(el("div", "rt-m-note", `${p.name} · ${p.id}`));
  body.append(addresses, el("div", "rt-m-text", draft.text));
  if (draft.refs.length) body.append(el("div", "rt-m-note", `Links to full messages: ${draft.refs.join(", ")}`));
  const status = el(
    "div",
    "rt-m-note",
    "Check recipients and sharing in Chat. “Use” takes these names; “Append” keeps the previous recipients.",
  );
  status.setAttribute("role", "status");
  const send = btn("Offer draft to Chat ↗", () => offer(dialog, draft, send, status), "rt-m-primary");
  const foot = el("div", "rt-m-line");
  foot.append(send, status);
  dialog.append(head, body, foot);
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  ctx.book.append(dialog);
  dialog.showModal();
}
function count(n) {
  return `${n} passage${n === 1 ? "" : "s"}`;
}
function update(ctx) {
  ctx.book.querySelector("dialog[open]")?.close();
  const ready = ctx.to.size && ctx.question.value.trim();
  ctx.review.disabled = !ready;
  if (ctx.all) ctx.all.textContent = ctx.to.size === ctx.seats.length ? "Clear" : "All";
  ctx.guide.textContent = ready
    ? `To ${ctx.to.size} · ${count(ctx.include.size)} included`
    : !ctx.to.size
      ? "Choose recipients."
      : "Write a follow-up.";
}
function audience(ctx) {
  const { seats, to, addresses } = ctx;
  addresses.replaceChildren(el("strong", "", "To"));
  if (!seats.length) addresses.append(btn("Choose seats…", () => ctx.api.open("crew"), "rt-m-link"));
  for (const p of seats) {
    const chip = btn(
      p.name,
      () => {
        if (to.has(p.id)) to.delete(p.id);
        else to.add(p.id);
        chip.setAttribute("aria-pressed", String(to.has(p.id)));
        update(ctx);
      },
      "rt-m-chip",
    );
    chip.setAttribute("aria-pressed", String(to.has(p.id)));
    addresses.append(chip);
  }
  ctx.all = null;
  if (seats.length > 1) {
    ctx.all = btn(
      "All",
      () => {
        const select = to.size !== seats.length;
        to.clear();
        if (select) for (const p of seats) to.add(p.id);
        for (const chip of addresses.querySelectorAll(".rt-m-chip")) chip.setAttribute("aria-pressed", String(select));
        update(ctx);
      },
      "rt-m-link",
    );
    addresses.append(ctx.all);
  }
  update(ctx);
}
function passage(ctx, q) {
  const card = el("article", "rt-passage");
  const header = el("div", "rt-m-line");
  const source = btn(q.ref, () => window.applePi.open(q.ref), "rt-m-link");
  source.title = `Open source · selection [${q.start},${q.end}) UTF-16`;
  const remove = btn(
    "Remove",
    () => {
      ctx.removed = { q, index: ctx.quotes.indexOf(q), included: ctx.include.delete(q) };
      ctx.quotes.splice(ctx.removed.index, 1);
      publish(ctx);
      ctx.undo.focus();
    },
    "rt-m-link",
  );
  const label = el("label", "rt-m-check");
  const checkbox = el("input");
  checkbox.type = "checkbox";
  checkbox.checked = ctx.include.has(q);
  checkbox.onchange = () => {
    if (checkbox.checked) ctx.include.add(q);
    else ctx.include.delete(q);
    update(ctx);
  };
  label.append(checkbox, "Include in draft");
  header.append(el("bdi", "", q.author), source, label, remove);
  const text = el("blockquote", "rt-m-text", q.text);
  card.append(header, text);
  if (q.text.length > 200 || q.text.split("\n").length > 4) {
    text.classList.add("rt-m-short");
    const expand = btn(
      "Show full passage",
      () => {
        expand.textContent = text.classList.toggle("rt-m-short") ? "Show full passage" : "Show less";
      },
      "rt-m-link",
    );
    card.append(expand);
  }
  return card;
}
function publish(ctx) {
  ctx.counter.textContent = count(ctx.quotes.length);
  ctx.undo.hidden = !ctx.removed;
  ctx.clips.replaceChildren(...ctx.quotes.map((q) => passage(ctx, q)));
  if (!ctx.quotes.length)
    ctx.clips.append(btn("Mark a passage in exchanges →", () => ctx.api.open("reader"), "rt-m-link"));
  update(ctx);
  ctx.api.quotes([...ctx.quotes]);
}
function valid(q) {
  return (
    /^message:[1-9]\d*$/.test(q.ref) &&
    Number.isSafeInteger(q.start) &&
    q.start >= 0 &&
    q.end === q.start + q.text.length &&
    q.text.length <= 3000 &&
    !!q.text.trim()
  );
}
function add(ctx, q) {
  if (ctx.quotes.length >= 20 || !valid(q)) return false;
  if (ctx.quotes.some((v) => v.ref === q.ref && v.start === q.start && v.end === q.end)) return false;
  ctx.removed = null;
  ctx.quotes.push(Object.freeze({ ...q }));
  publish(ctx);
  return true;
}
function field(title, hint, cls) {
  const text = el("textarea", cls);
  text.setAttribute("aria-label", title);
  text.placeholder = hint;
  text.rows = 3;
  return text;
}
function notebook(ctx) {
  const leaves = el("div", "rt-m-pages");
  const head = el("div", "rt-m-line");
  ctx.counter = el("h2", "rt-m-title", "0 passages");
  ctx.undo = btn(
    "Undo removal",
    () => {
      const { q, index, included } = ctx.removed;
      ctx.removed = null;
      ctx.quotes.splice(index, 0, q);
      if (included) ctx.include.add(q);
      publish(ctx);
      ctx.clips.children[index].querySelector("button").focus();
    },
    "rt-m-link",
  );
  ctx.undo.hidden = true;
  head.append(ctx.counter, ctx.undo);
  ctx.clips = el("div", "rt-m-clips");
  ctx.clips.append(btn("Mark a passage in exchanges →", () => ctx.api.open("reader"), "rt-m-link"));
  const personal = el("div", "rt-m-line");
  personal.append(el("h2", "rt-m-title", "Private notes"), el("span", "rt-m-note", "Never included in drafts"));
  const notes = field("Private notes", "What stands out?", "rt-m-notes");
  notes.spellcheck = false;
  const compose = el("div", "rt-m-compose");
  ctx.addresses = el("div", "rt-m-line");
  ctx.question = field("Follow-up", "What would you like to ask?", "rt-m-question");
  ctx.question.oninput = () => update(ctx);
  compose.append(el("h2", "rt-m-title", "Follow-up"), ctx.addresses, ctx.question);
  leaves.append(
    head,
    ctx.clips,
    personal,
    notes,
    compose,
    el("div", "rt-m-note", "Kept here until Office closes or reloads."),
  );
  const foot = el("div", "rt-m-line rt-m-foot");
  ctx.guide = el("div", "rt-m-note");
  ctx.review = btn("Review draft…", () => review(ctx), "rt-m-primary");
  foot.append(ctx.guide, ctx.review);
  ctx.book.append(leaves, foot);
}
export function createMinutes(root, api) {
  const book = el("div", "rt-book");
  const ctx = { book, api, quotes: [], include: new Set(), seats: [], to: new Set() };
  notebook(ctx);
  root.append(book);
  function show(model) {
    if (!model.active || !model.visible || model.editing) book.querySelector("dialog[open]")?.close();
    const seats = model.crew.map(({ id, name }) => ({ id, name }));
    const key = JSON.stringify(seats);
    if (key === ctx.key) return;
    ctx.key = key;
    for (const p of ctx.seats) if (!seats.some((s) => s.id === p.id && s.name === p.name)) ctx.to.delete(p.id);
    ctx.seats = seats;
    audience(ctx);
  }
  return { show, add: (q) => add(ctx, q), getQuotes: () => [...ctx.quotes], destroy: () => book.remove() };
}
