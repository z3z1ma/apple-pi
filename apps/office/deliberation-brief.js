import "./deliberation-brief.css";
import { button, node } from "./deliberation-sheet.js";

const row = () => node("div", "line");
const label = (text) => node("div", "rubric", text);
const hint = (text) => node("div", "hint", text);
const address = (r) => `decision:${r.id}@${r.revision}`;
const lines = (...items) => items.filter(Boolean).join("\n");
const encoded = (value) => JSON.stringify(value, null, 2);

const fieldTitle = (field, i) => `Field ${i + 1} · ${field.id}`;
const creditOf = (item) => `Advice #${item.id} · ${item.author.name}`;
const reportOf = (item) => `Observation #${item.id} · ${item.kind}`;
function fields(r, put) {
  for (const [i, f] of (r.spec.fields ?? []).entries()) {
    const field = fieldTitle(f, i);
    put(field, lines(f.label, f.description));
    for (const [j, o] of (f.options ?? []).entries()) put(`${field} · Option ${j + 1}`, lines(o.label, o.description));
  }
  for (const [i, o] of (r.spec.options ?? []).entries()) put(`Option ${i + 1}`, typeof o === "string" ? o : encoded(o));
}
// Keep quotations tied to the revision, not to positions in a re-rendered article.
function passages(r) {
  const entries = new Map();
  const put = (title, text) => {
    if (text) entries.set(title, text);
  };
  put("Title", r.title);
  put("Reason for revision", r.revisions.find((x) => x.revision === r.revision)?.reason);
  put("Proposal", r.spec.description);
  fields(r, put);
  put("Evidence", r.spec.refs?.join("\n"));
  for (const item of r.advice) {
    const credit = creditOf(item);
    put(credit, item.body);
    put(`${credit} · Suggested values`, encoded(item.answer ?? undefined));
    put(`${credit} · Evidence`, item.refs?.join("\n"));
  }
  if (r.answer) put("Recorded answer", encoded(r.answer));
  for (const item of r.updates) put(reportOf(item), item.body);
  return entries;
}
function jump(target) {
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
}
// Highlight the exact occurrence when known. For a quotation made on the
// decision table, do not guess between repeated phrases in the same passage.
function highlight(part, item) {
  const content = part.querySelector(".extract");
  const text = content.textContent;
  const offset = item.offset ?? text.indexOf(item.text);
  if (offset < 0 || !text.startsWith(item.text, offset)) return;
  if (item.offset == null && text.lastIndexOf(item.text) !== offset) return;
  const mark = node("mark", null, item.text);
  content.replaceChildren(text.slice(0, offset), mark, text.slice(offset + item.text.length));
  return mark;
}
function sourcePage(r, clip) {
  const page = node("section", "original"),
    body = node("div", "scroll");
  const heads = new Map(),
    nav = row(),
    go = node("select");
  go.ariaLabel = "Find passage";
  go.add(new Option("Find a passage…", ""));
  nav.append(label(`Rev ${r.revision}`), go);
  body.append(hint("Clip a passage, or select a few words inside it first."));
  for (const [title, text] of passages(r)) {
    const part = node("section", "passage"),
      head = row(),
      content = node("div", "extract", text);
    const take = button("+ Clip", () => capture(title, content));
    take.ariaLabel = `Clip ${title}`;
    take.onmousedown = (e) => e.preventDefault();
    head.append(label(title), take);
    content.dir = "auto";
    part.tabIndex = 0;
    part.append(head, content);
    body.append(part);
    heads.set(title, part);
    go.add(new Option(title));
  }
  body.append(hint("Text from this revision only. See the decision table for the full record."));
  page.append(nav, body);
  function locate(title, item) {
    const old = body.querySelector("mark");
    if (old) old.parentElement.replaceChildren(old.parentElement.textContent);
    const part = heads.get(title);
    if (!part) return;
    part.focus({ preventScroll: true });
    const mark = item && highlight(part, item);
    if (mark && mark.offsetHeight < body.clientHeight / 2) mark.scrollIntoView({ block: "center" });
    else part.scrollIntoView({ block: "start" });
  }
  function capture(title, content) {
    const selection = window.getSelection();
    const inside = content.contains(selection.anchorNode) && content.contains(selection.focusNode);
    const partial = inside && !selection.isCollapsed;
    const text = partial ? selection.getRangeAt(0).toString() : content.textContent;
    const prefix = document.createRange();
    prefix.selectNodeContents(content);
    if (partial) {
      const range = selection.getRangeAt(0);
      prefix.setEnd(range.startContainer, range.startOffset);
    }
    const offset = partial ? prefix.toString().length : 0;
    selection.removeAllRanges();
    const item = { title, text, offset, note: "" };
    locate(title, item);
    clip(item);
  }
  go.onchange = () => {
    locate(go.value);
    go.selectedIndex = 0;
  };
  return { page, locate, heads };
}
function pad(name, placeholder, entry, field, rows) {
  const input = node("textarea");
  input.ariaLabel = name;
  input.rows = rows;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = placeholder;
  input.value = entry[field];
  input.oninput = () => {
    entry[field] = input.value;
  };
  return input;
}
function notebook(book, source, showSource, ask) {
  const page = node("section", "notes"),
    body = node("div", "scroll"),
    clips = node("div");
  const head = row(),
    memo = pad("Private notes", "What matters to you here?", book, "memo", 6);
  head.append(node("h2", null, "My notes"), button("Draft a question →", ask, "primary"));
  const count = label("");
  function attach(item) {
    const slip = node("section", "slip"),
      top = row();
    const field = pad(`Annotation · ${item.title}`, "Write in the margin…", item, "note", 2);
    const read = button(
      item.title,
      () => {
        showSource();
        source.locate(item.title, item);
      },
      "return",
    );
    read.disabled = !source.heads.has(item.title);
    read.title = read.disabled ? "Not in the loaded passages" : "Return to passage";
    const remove = button("Remove", () => {
      const at = book.clips.indexOf(item);
      book.clips.splice(at, 1);
      const undo = button("Removed · Undo", () => {
        book.clips.splice(at, 0, item);
        draw();
        jump(clips.children[at].querySelector("textarea"));
      });
      draw();
      clips.prepend(undo);
      undo.focus();
    });
    top.append(read, remove);
    slip.append(top, node("blockquote", null, item.text), field);
    clips.append(slip);
  }
  function draw() {
    count.textContent = `Clippings  /  ${String(book.clips.length).padStart(2, "0")}`;
    clips.replaceChildren();
    for (const item of book.clips) attach(item);
    if (!book.clips.length) clips.append(hint("Clip text from the source to annotate it here."));
  }
  draw();
  body.append(hint("Private to this window · cleared on reload."), memo, count, clips);
  page.append(head, body);
  return {
    page,
    add(item) {
      book.clips.push(item);
      draw();
      jump(clips.lastChild.querySelector("textarea"));
    },
  };
}

function involvement(person, r) {
  if (person.id === r.requesterId && person.name === r.requester) return "requester";
  const advice = r.advice.findLast(
    ({ author }) => author.kind === "agent" && author.id === person.id && author.name === person.name,
  );
  return advice ? `advice #${advice.id}` : "";
}
function directory(api, r, book) {
  const list = node("select");
  list.ariaLabel = "Draft recipient";
  list.add(new Option("Choose an agent…", ""));
  const people = [...api.getPeople().values()]
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const others = node("optgroup");
  others.label = "Directory";
  for (const person of people) {
    const role = involvement(person, r);
    if (role) list.add(new Option(`${person.name} · ${role}`, person.id));
    else others.append(new Option(person.name, person.id));
  }
  if (others.childElementCount) list.append(others);
  if (book.person && people.some((p) => p.id === book.person.id && p.name === book.person.name))
    list.value = book.person.id;
  const selected = () => people.find((p) => p.id === list.value);
  list.onchange = () => {
    book.person = selected();
  };
  return { list, selected };
}
function enclosures(book, trial) {
  const box = node("section", "enclosures"),
    choices = [];
  function include(title, text, body = `${title}\n${text}`) {
    if (!text.trim()) return;
    const item = node("label"),
      check = node("input"),
      copy = node("span");
    check.type = "checkbox";
    copy.append(node("strong", null, title), node("span", null, text));
    item.append(check, copy);
    box.append(item);
    choices.push({ body, check });
  }
  include("Private notes", book.memo);
  for (const item of book.clips) {
    include(
      `Excerpt · ${item.title}`,
      item.text
        .split("\n")
        .map((s) => `> ${s}`)
        .join("\n"),
    );
    include(`My annotation · ${item.title}`, item.note);
  }
  include("A/B trial · not a decision", trial, trial);
  if (choices.length) box.prepend(label("Include in draft · optional"));
  return { box, selected: () => choices.filter((x) => x.check.checked).map((x) => x.body) };
}

function preview(api, person, text, ref, back) {
  const page = node("section", "preview"),
    body = node("div", "scroll"),
    head = row();
  const notice = hint(
    "In Apple Pi, “Use” addresses this agent. “Append” keeps existing recipients. Check before sending.",
  );
  notice.role = "status";
  const draft = button("Offer draft ↗", submit, "primary");
  // Do not put the handoff under the preview button: a double click must
  // never move a private draft out of the notebook.
  head.append(button("← Edit", back), label("Preview · nothing sent"));
  body.append(
    node("h2", null, `To ${person.name}`),
    hint(person.id),
    node("code", null, ref),
    node("div", "message", text),
    notice,
    draft,
  );
  page.append(head, body);
  async function submit() {
    const current = () => page.isConnected && page.closest("dialog")?.open && !page.closest("[hidden],[inert]");
    draft.disabled = true;
    notice.textContent = "Checking recipient…";
    try {
      const { trajectories } = await window.applePi.state();
      if (!current()) return;
      if (!page.getClientRects().length) {
        notice.textContent = "Preview was hidden. Review and try again.";
        draft.disabled = false;
        return;
      }
      const live = trajectories.find((p) => p.id === person.id);
      if (
        !live ||
        live.retired_at ||
        live.name !== person.name ||
        api.getPeople().get(person.id)?.name !== person.name
      ) {
        notice.textContent = "Recipient changed. Reopen the notebook and choose again.";
      } else {
        window.applePi.draft(text, { to: [person.name], refs: [ref] });
        notice.textContent = "Check the draft and recipients in Apple Pi. Nothing sent.";
        draft.textContent = "Draft offered";
      }
    } catch {
      if (!current()) return;
      notice.textContent = "Could not prepare the draft. Check your connection and retry.";
      draft.disabled = false;
    }
    jump(notice);
  }
  return page;
}
function compose(api, r, book, trial, returnToNotes) {
  const page = node("section", "compose"),
    body = node("div", "scroll"),
    head = row();
  const { list, selected } = directory(api, r, book);
  const extras = enclosures(book, trial);
  const question = pad("Question", "What would you like this agent to investigate?", book, "question", 5);
  const review = button(
    "Preview →",
    () => {
      const text = [`Question about ${address(r)} · not a decision`, book.question.trim(), ...extras.selected()].join(
        "\n\n",
      );
      const proof = preview(api, selected(), text, address(r), () => {
        proof.replaceWith(page);
        review.focus();
      });
      page.replaceWith(proof);
      proof.querySelector("button").focus();
    },
    "primary",
  );
  function check() {
    review.disabled = !selected() || !book.question.trim();
  }
  page.oninput = page.onchange = check;
  check();
  head.append(button("← Notes", returnToNotes), review);
  body.append(
    label("Draft a question"),
    list,
    question,
    hint("Only the question, revision reference and checked items go into the draft."),
    extras.box,
  );
  page.append(head, body);
  return page;
}
function selectionTitle(article, start, r) {
  const position = (selector, root = article) => [...root.querySelectorAll(selector)].indexOf(start.closest(selector));
  const advice = r.advice[position(".advice")];
  if (advice) return creditOf(advice);
  const update = r.updates[position(".report")];
  if (update) return reportOf(update);
  const field = start.closest(".field");
  if (field) {
    const i = position(".field");
    const title = fieldTitle(r.spec.fields[i], i);
    const j = position(".options > li", field);
    return j < 0 ? title : `${title} · Option ${j + 1}`;
  }
  if (start.closest("h2")) return "Title";
  if (start.closest(".proposal > .prose")) return "Proposal";
  if (start.closest(".history")) return "Decision history";
  return "Decision table";
}
function selectedText(article, r) {
  const selection = window.getSelection();
  if (selection.isCollapsed || !article.contains(selection.anchorNode) || !article.contains(selection.focusNode))
    return;
  const range = selection.getRangeAt(0);
  const common = range.commonAncestorContainer;
  const start = common.nodeType === Node.TEXT_NODE ? common.parentElement : common;
  const title = selectionTitle(article, start, r);
  const text = selection.toString();
  selection.removeAllRanges();
  if (text.trim()) return { title, text, note: "" };
}
function openBook(api, r, article, book, prepare, update, selected) {
  const d = node("dialog", "private-surface brief"),
    top = node("header"),
    pages = node("div", "spread");
  d.ariaLabel = `Notebook for ${address(r)}`;
  const sourceKey = button("Source", () => side(true), "switch"),
    notesKey = button("Notebook", () => side(false), "switch");
  function side(reading) {
    d.classList.toggle("reading", reading);
    sourceKey.ariaPressed = String(reading);
    notesKey.ariaPressed = String(!reading);
  }
  const source = sourcePage(r, (item) => {
    showNotes();
    notes.add(item);
  });
  const notes = notebook(
    book,
    source,
    () => side(true),
    () => {
      const draft = compose(api, r, book, prepare(), showNotes);
      notes.page.replaceWith(draft);
      draft.querySelector("select").focus();
    },
  );
  function showNotes() {
    side(false);
    if (!notes.page.isConnected) pages.lastChild.replaceWith(notes.page);
    notes.page.querySelector("textarea").focus({ preventScroll: true });
  }
  side(false);
  const stamp = node("strong", null, `#${r.id} · r${r.revision}`);
  if (r.revision !== r.currentRevision) stamp.append(" · older");
  top.append(
    node("span", "brand", "Private notebook"),
    sourceKey,
    notesKey,
    stamp,
    button("Close", () => d.close()),
  );
  pages.append(source.page, notes.page);
  d.append(top, pages);
  d.onclose = () => {
    d.remove();
    update();
  };
  article.closest("#deliberation").append(d);
  d.showModal();
  showNotes();
  if (selected) {
    source.locate(selected.title, selected);
    notes.add(selected);
  }
  return d;
}
export function createBrief(api) {
  const books = new Map();
  let active;
  function launch(record, article, prepare) {
    const ref = address(record);
    const entry = books.get(ref) ?? { memo: "", clips: [], question: "" };
    const key = button("Notebook", (event) => {
      const selected = event.isTrusted && selectedText(article, record);
      key.focus({ preventScroll: true });
      active = openBook(api, record, article, entry, prepare, update, selected);
    });
    key.onmousedown = (e) => e.preventDefault();
    function update() {
      if (!active?.open) active = undefined;
      const used = entry.memo || entry.clips.length || entry.question;
      if (used) books.set(ref, entry);
      else books.delete(ref);
      key.textContent = used ? "Notebook •" : "Notebook";
    }
    update();
    key.title = "Private notes, excerpts and question draft";
    return key;
  }
  return {
    button: launch,
    close() {
      active?.close();
    },
  };
}
