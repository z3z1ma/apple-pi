import { button, el } from "./panes.js";
import { localId } from "./workspace.js";
import { addressable } from "./desk-team.js";
import { threadsMark } from "./threads-art.js";
import {
  compose,
  indexCard,
  localEdges,
  manuscript,
  numbered,
  observed,
  pinProblem,
  qualifier,
  usable,
} from "./threads-case-book.js";
import "./threads-case.css";

function named(node, label) {
  node.title = label;
  node.setAttribute("aria-label", label);
  return node;
}
function field(label, value, change) {
  const node = named(el("textarea", ""), label);
  node.value = value;
  node.placeholder = label;
  node.oninput = () => change(node.value);
  return node;
}
function line(...nodes) {
  const row = el("div", "tc-row");
  row.append(...nodes);
  return row;
}
function caption(text) {
  return el("div", "tc-caption", text);
}
function source(card, actions) {
  const open = named(
    button("", () => actions.open(card.ref), "tc-ref"),
    `Center on ${card.title} · ${card.ref}`,
  );
  open.append(el("strong", "", card.title || card.ref), el("code", "", card.ref));
  return open;
}
function itemRow({ card, quote }, i, actions, move, remove, count) {
  const row = el("article", "tc-slip");
  const earlier = named(
    button("↑", () => move(i, -1)),
    `Move record ${i + 1} up`,
  );
  const later = named(
    button("↓", () => move(i, 1)),
    `Move record ${i + 1} down`,
  );
  earlier.disabled = !i;
  later.disabled = i + 1 === count;
  const discard = named(button("×", remove), `Unpin record ${i + 1}`);
  row.append(line(el("b", "tc-no", String(i + 1).padStart(2, "0")), source(card, actions), earlier, later, discard));
  if (qualifier(card)) row.append(caption(qualifier(card)));
  if (quote) row.append(el("blockquote", "", quote));
  return row;
}
function noteRow(link, actions, edit, remove, pair) {
  const row = el("article", "tc-slip tc-pencil");
  row.setAttribute("aria-label", `My link from ${link.first.ref} to ${link.last.ref}`);
  row.append(
    line(threadsMark("private", 18), source(link.first, actions)),
    line(el("span", "tc-arrow", "↓"), source(link.last, actions)),
    el("p", "tc-text", link.label),
    line(button("Edit", edit), button("Delete", remove), button("Pin both", pair)),
  );
  return row;
}
function endpoint(label, draft, key, items) {
  const which = named(el("select", ""), label);
  const choices = new Map([draft.first, draft.last, ...items.map((i) => i.card)].map((card) => [card.ref, card]));
  for (const card of choices.values()) which.append(new Option(`${card.title} · ${card.ref}`, card.ref));
  which.value = draft[key].ref;
  const ref = el("code", "", which.value);
  which.onchange = () => {
    draft[key] = choices.get(which.value);
    ref.textContent = which.value;
  };
  const box = el("div", "tc-end");
  box.append(caption(label), which, ref);
  return box;
}
function address(person) {
  if (addressable(person)) return { id: person.id, name: person.name };
}
function reviewProblem(draft) {
  if (!draft.to.length) return "Choose a recipient.";
  if (draft.text.length > 32000) return `Shorten by ${draft.text.length - 32000} characters.`;
  return "";
}

export function threadsCase(root, a, api, state, actions) {
  const book = (state.case ??= {});
  book.items ??= [];
  book.recorded ??= [];
  book.links ??= [];
  book.question ??= "";
  book.recipient ??= address(a);
  let review,
    undo,
    model = {},
    pending = false,
    alive = true;
  const pad = el("div", "th-case private-surface");
  const tabs = el("div", "tc-tabs");
  const paper = el("div", "tc-paper");
  const footer = el("div", "tc-foot");
  const status = el("span", "tc-info");
  status.role = "status";
  const recorded = el("div", "tc-observed");
  const list = el("div", "tc-list");
  pad.append(tabs, paper, footer);
  root.append(pad);
  function tell(message) {
    status.textContent = message;
    return false;
  }
  function snapshot() {
    undo = {
      items: [...book.items],
      links: [...book.links],
      recorded: book.recorded,
      question: book.question,
      private: !!book.private,
      recipient: book.recipient,
    };
  }
  function restore() {
    Object.assign(book, undo);
    undo = null;
    commit("Restored.");
  }
  function commit(message) {
    update(model);
    edit(message);
    actions.changed();
  }
  function update(view) {
    model = view;
    book.recorded = observed(book.items, book.recorded, model);
    recorded.replaceChildren();
    if (!book.recorded.length) return;
    recorded.append(caption("Recorded links seen between pins"));
    for (const text of numbered(book)) recorded.append(el("div", "tc-link", text));
  }
  function edit(message = "") {
    const top = review ? 0 : paper.scrollTop;
    review = null;
    const tab = (kind, label, mark) => {
      const b = button(label, () => switchTo(kind));
      b.prepend(threadsMark(mark, 16));
      b.setAttribute("aria-pressed", String(!!book.private === kind));
      return b;
    };
    tabs.replaceChildren(
      tab(false, `Evidence · ${book.items.length}`, "case"),
      tab(true, `My links · ${book.links.length}`, "private"),
    );
    paper.replaceChildren();
    footer.replaceChildren();
    if (undo?.private === !!book.private) footer.append(button("Undo", restore, "tc-undo"));
    footer.append(status);
    if (book.private) notes();
    else evidence();
    paper.scrollTop = top;
    tell(message || "Private · this session");
  }
  function switchTo(privateTab) {
    book.private = privateTab;
    edit();
    paper.scrollTop = 0;
  }
  function move(index, delta) {
    const next = index + delta;
    book.items.splice(next, 0, ...book.items.splice(index, 1));
    undo = null;
    update(model);
    edit();
    list.children[next].querySelector("button").focus();
  }
  function remove(array, index) {
    snapshot();
    array.splice(index, 1);
    commit(array === book.links ? "Link removed." : "Unpinned.");
  }
  function clear() {
    snapshot();
    book.items = [];
    book.question = "";
    book.recipient = address(a);
    commit("Evidence cleared. My links kept.");
  }
  function evidence() {
    const question = field("What should Chat investigate?", book.question, (value) => {
      book.question = value;
      undo = null;
      footer.querySelector(".tc-undo")?.remove();
      tell("Private · this session");
    });
    const count = book.items.length;
    const tools = line(caption(`Reading order · ${count}/12`));
    if (count) tools.append(button("Clear", clear));
    paper.append(question, tools);
    list.replaceChildren(
      ...book.items.map((item, i) => itemRow(item, i, actions, move, () => remove(book.items, i), count)),
    );
    if (!count) {
      const empty = el("div", "tc-empty");
      empty.append(
        threadsMark("case", 38),
        el("strong", "", "Start a case"),
        el(
          "p",
          "",
          "Pin records from the wall or a passage from the reader. Arrange them here before bringing them to Chat.",
        ),
        button("Find a record", actions.search),
      );
      list.append(empty);
    }
    paper.append(list, recorded);
    const next = button("Review…", preview, "tc-next");
    next.disabled = !count;
    footer.append(next);
  }
  function add(card, quote = "") {
    if (pending) return tell("Wait for Chat, then try again.");
    book.private = false;
    const i = book.items.findIndex((item) => item.card.ref === card?.ref);
    const error = pinProblem(card, quote, i < 0 && book.items.length >= 12);
    if (error) {
      edit(error);
      return false;
    }
    if (i >= 0 && (!quote || quote === book.items[i].quote)) {
      edit("Already pinned.");
      list.children[i].querySelector("button").focus();
      return false;
    }
    snapshot();
    const at = i < 0 ? book.items.length : i;
    book.items[at] = { card: indexCard(card), quote };
    commit(i < 0 ? "Pinned." : "Passage updated.");
    list.children[at].querySelector("button").focus();
    return true;
  }
  function pinPair({ first, last }) {
    const refs = new Set(book.items.map((i) => i.card.ref));
    const both = [first, last].filter((card) => !refs.has(card.ref));
    if (book.items.length + both.length > 12) return tell("Not enough room. Limit: 12 pins.");
    snapshot();
    book.items.push(...both.map((card) => ({ card, quote: "" })));
    book.private = false;
    commit("Both pinned. Note stays private.");
    paper.scrollTop = paper.scrollHeight;
  }
  function connect(first, last, label = "") {
    if (pending) return tell("Wait for Chat, then try again.");
    switchTo(true);
    if (!usable(first) || !usable(last) || first.ref === last.ref) return tell("Choose two different records.");
    if (book.draft) return tell("Finish the open link first.");
    const match = book.links.find((l) => l.first.ref === first.ref && l.last.ref === last.ref);
    return beginLink(first, last, label, match);
  }
  function beginLink(first, last, label, match) {
    if (!match && book.links.length >= 12) return tell("Delete a link first. Limit: 12.");
    book.draft = match ? { ...match } : { first: indexCard(first), last: indexCard(last), label };
    undo = null;
    edit(match ? "Editing an existing link." : "Private · this session");
    paper.querySelector("textarea").focus();
    return true;
  }
  function save() {
    const draft = book.draft;
    if (!draft.label.trim() || draft.label.length > 600) return tell("Write a note of 1–600 characters.");
    if (draft.first.ref === draft.last.ref) return tell("Choose two different records.");
    if (book.links.some((l) => l.id !== draft.id && l.first.ref === draft.first.ref && l.last.ref === draft.last.ref))
      return tell("These records are already linked.");
    snapshot();
    if (draft.id) book.links[book.links.findIndex((l) => l.id === draft.id)] = draft;
    else book.links.unshift({ ...draft, id: `private:${localId()}` });
    book.draft = null;
    commit("Saved privately.");
    paper.scrollTop = 0;
  }
  function notes() {
    paper.append(
      el("p", "tc-local", "Your interpretation · dashed on the wall. Never included in Chat or written to the record."),
    );
    const { draft, items } = book;
    if (draft) {
      const note = field("How do these records connect?", draft.label, (value) => {
        draft.label = value;
        tell(`${value.length}/600 · private`);
      });
      note.maxLength = 600;
      paper.append(endpoint("From", draft, "first", items), endpoint("To", draft, "last", items), note);
      footer.prepend(
        button("Cancel", () => {
          book.draft = null;
          edit();
        }),
      );
      footer.append(button("Save link", save, "tc-next"));
      return;
    }
    if (items.length < 2)
      paper.append(el("p", "", "Pin two records to connect them here, or link two cards directly on the wall."));
    const create = button("Link pins…", () => beginLink(items[0].card, items[1].card, ""), "tc-next");
    create.disabled = items.length < 2;
    footer.append(create);
    for (const [i, link] of book.links.entries())
      paper.append(
        noteRow(
          link,
          actions,
          () => connect(link.first, link.last),
          () => remove(book.links, i),
          () => pinPair(link),
        ),
      );
  }
  function preview() {
    review = { ...manuscript(book), recipient: book.recipient, include: false };
    renderProof();
  }
  async function choose(picker) {
    picker.disabled = true;
    try {
      const person = await window.applePi.pickAgent({ label: "Case recipient" });
      if (!alive || pending || !picker.isConnected || !person) return;
      if (!addressable(person)) return tell("Recipient unavailable.");
      review.recipient = book.recipient = address(person);
      renderProof();
    } catch {
      if (alive && !pending && picker.isConnected) tell("Roster unavailable.");
    } finally {
      picker.disabled = pending;
    }
  }
  function renderProof() {
    const { recipient, links, include } = review;
    const draft = compose(review);
    const heading = el("strong", "", "Review for Chat");
    heading.tabIndex = -1;
    tabs.replaceChildren(heading);
    const to = line(el("strong", "", recipient ? `To: ${recipient.name}` : "No recipient"));
    if (window.applePi.pickAgent) {
      const picker = button(recipient ? "Change…" : "Choose…", () => choose(picker));
      to.append(picker);
    }
    paper.replaceChildren(
      to,
      el("code", "", recipient?.id),
      el("p", "tc-local", "Copies to an unsent Team Draft. My links stay here."),
    );
    if (links.length) {
      const option = el("label", "tc-option");
      const box = el("input", "");
      box.type = "checkbox";
      box.checked = include;
      box.onchange = () => {
        review.include = box.checked;
        renderProof();
        paper.querySelector("input").focus();
      };
      option.append(box, `Include recorded links (${links.length})`);
      paper.append(option);
    }
    paper.append(caption("Message"), el("div", "tc-text", draft.text), caption("Attached references"));
    for (const { ref } of draft.cards) paper.append(el("code", "", ref));
    paper.scrollTop = 0;
    const copy = button("Copy to Chat", () => transfer(draft), "tc-next");
    const problem = reviewProblem(draft);
    copy.disabled = !!problem;
    // A double click on Review must not also copy.
    footer.replaceChildren(
      copy,
      status,
      button("Edit", () => edit()),
    );
    tell(problem || "Unsent");
    heading.focus({ preventScroll: true });
  }
  async function transfer(draft) {
    if (pending || !alive) return;
    pending = true;
    for (const b of pad.querySelectorAll("button,input")) b.disabled = true;
    tell("Checking address…");
    let copied = false;
    try {
      copied = await api.brief(draft);
    } catch {
      /* Closed desk. */
    }
    if (!alive) return;
    pending = false;
    if (copied) edit("Copied · unsent");
    else {
      renderProof();
      tell("Check recipient and desk. Try again.");
    }
  }
  edit();
  update(model);
  return {
    add,
    connect,
    update,
    edges: (card) => localEdges(book.links, card),
    count: () => book.items.length,
    destroy() {
      alive = false;
      pad.remove();
    },
  };
}
