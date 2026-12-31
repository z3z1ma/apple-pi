import "./files-review.css";
import { el, button } from "./panes.js";
import { action } from "./files-reader.js";
import { label } from "./files-review-lines.js";
import { digest, identify, readFile } from "./files-project.js";
import { revealEvidence } from "./sources.js";

// No host writes. Marked snapshots outlive eviction from the rolling reader
// cache; the only way out for comments is an explicit, one-use opt-in.
function check(text, checked = false) {
  const label = el("label", "fi-check");
  const input = el("input", "");
  input.type = "checkbox";
  input.checked = checked;
  label.append(input, el("span", "", text));
  return { label, input };
}
function comment(placeholder, value, edit) {
  const field = el("textarea", "");
  field.maxLength = 1000;
  field.rows = 2;
  field.value = value ?? "";
  field.placeholder = placeholder;
  field.setAttribute("aria-label", placeholder);
  field.oninput = () => edit(field.value);
  return field;
}
function compareDisk(card, path, state, ctx) {
  const row = el("div", "fi-row");
  const status = el("span", "");
  status.role = "status";
  const compare = action("Check disk", "Read this file again and compare if it has changed", async () => {
    compare.disabled = true;
    status.textContent = "Checking…";
    try {
      const current = await readFile(state.root, `file:${state.root}/${path}`);
      if (!row.isConnected || !row.getClientRects().length) return;
      if (current.ref === card.ref) status.textContent = "Same revision.";
      else {
        status.textContent = "Changed on disk.";
        ctx.api.compare(card, current);
      }
    } catch {
      status.textContent = "Couldn’t read the working copy.";
    } finally {
      compare.disabled = false;
    }
  });
  row.append(compare, status);
  return row;
}
function source(mark, state, ctx) {
  const { ref, title } = mark.card;
  const { path, revision } = identify(state.root, ref);
  const detail = el("details", "fi-evidence");
  const count = state.recorded.get(path)?.get(ref)?.edges.length;
  const info = el(
    "summary",
    "",
    `${digest(revision)} · ${count ? `${count} recent ${count === 1 ? "link" : "links"}` : "Evidence"}`,
  );
  info.title = ref;
  const actions = el("div", "fi-row");
  const follow = (links) => revealEvidence(ctx.api, mark.card, mark.startLine, mark.endLine, links);
  actions.append(
    action("Read lines", `Read ${title} in Sources`, () => follow(false)),
    action("Trace links", "Inspect citations and links to this exact revision", () => follow(true)),
  );
  detail.append(info, el("code", "", ref), actions, compareDisk(mark.card, path, state, ctx));
  return detail;
}
function entry(mark, state, ctx, onChange, remove) {
  const row = el("div", "fi-mark");
  const { path } = identify(state.root, mark.card.ref);
  const header = el("div", "fi-row");
  const choose = check("", mark.selected);
  choose.input.setAttribute("aria-label", `Include ${path}, lines ${label(mark)}`);
  choose.input.onchange = () => {
    mark.selected = choose.input.checked;
    onChange();
  };
  const jump = action(
    `${mark.card.title} : ${label(mark)}`,
    `Return to ${path}, lines ${label(mark)}`,
    () => ctx.jump(mark),
    "fi-jump",
  );
  const drop = action("×", "Remove this mark and its comment", () => remove(mark));
  drop.setAttribute("aria-label", `Remove ${path}, lines ${label(mark)}`);
  header.append(choose.label, jump, drop);
  const preview = el("pre", "", mark.text);
  preview.tabIndex = 0;
  const field = comment("Private comment…", mark.note, (text) => {
    mark.note = text;
    onChange();
  });
  row.append(header, el("small", "", path), source(mark, state, ctx), preview, field);
  return row;
}
function payload(selected, include, summary) {
  const items = selected.map(({ card, text, startLine, endLine, note }) => {
    const excerpt = { card, text, startLine, endLine };
    if (include && note?.trim()) excerpt.note = note;
    return excerpt;
  });
  return summary.trim() ? { items, note: summary } : { items };
}
function prepare(state, ctx) {
  const bar = el("div", "fi-prepare");
  const summary = comment("Opening message for Chat…", state.summary, (text) => {
    state.summary = text;
  });
  const comments = check("Include private comments");
  const row = el("div", "fi-row");
  const count = el("span", ""),
    status = el("div", "fi-outcome");
  status.role = "status";
  const selected = () => state.marks.filter((m) => m.selected);
  const add = button(
    "Add to Chat draft",
    async () => {
      add.disabled = true;
      const review = payload(selected(), comments.input.checked, state.summary);
      comments.input.checked = false;
      try {
        if (!(await ctx.api.review(review))) throw Error();
        status.textContent = "Added to the editable draft. Not sent.";
      } catch {
        status.textContent = "Couldn’t insert. Marks are still here.";
      } finally {
        add.disabled = false;
      }
    },
    "fi-primary",
  );
  add.title = "Append excerpts and exact file references to Chat, without sending";
  row.append(count, add);
  bar.append(summary, comments.label, row, status);
  function sync() {
    const checked = selected();
    const notes = checked.filter((m) => m.note?.trim()).length;
    comments.label.hidden = !notes;
    comments.input.checked = false;
    comments.label.lastChild.textContent = `Include ${notes} private comment${notes === 1 ? "" : "s"}`;
    count.textContent = checked.length > 8 ? "Max. 8" : `${checked.length} of ${state.marks.length}`;
    add.disabled = !checked.length || checked.length > 8;
    status.textContent = "";
  }
  return { bar, sync, summary };
}
export function review(state, ctx) {
  const panel = el("section", "fi-review private-surface");
  const scroll = el("div", "fi-annotations");
  const header = el("div", "fi-ribbon");
  const back = action("Done", "Return to files", () => ctx.showReview(false));
  const prepareButton = action("Prepare…", "Go to Chat draft options", () => {
    scroll.scrollTop = scroll.scrollHeight;
    bottom.summary.focus({ preventScroll: true });
  });
  header.append(el("strong", "", "Review"), prepareButton, back);
  const list = el("div", "fi-marks");
  const notice = el("p", "", "Marks stay in this Space until Office reloads. Check up to eight excerpts for Chat.");
  const bottom = prepare(state, ctx);
  const undo = button("Undo removal", () => {
    state.marks.splice(removed.index, 0, removed.mark);
    removed = null;
    draw();
    ctx.update();
  });
  let removed;
  function remove(mark) {
    removed = { mark, index: state.marks.indexOf(mark) };
    state.marks.splice(removed.index, 1);
    draw();
    ctx.update();
  }
  function draw(focus) {
    if (focus) removed = null;
    undo.hidden = !removed;
    prepareButton.hidden = bottom.bar.hidden = !state.marks.length;
    bottom.sync();
    list.replaceChildren();
    if (!state.marks.length) {
      list.append(
        el("strong", "", "No marked lines"),
        el(
          "p",
          "",
          "Select text, drag over line numbers or enter a range like 8–12. Click + Mark to add a private comment.",
        ),
      );
      return;
    }
    for (const mark of state.marks) {
      const row = entry(mark, state, ctx, bottom.sync, remove);
      list.append(row);
      if (mark === focus) {
        row.classList.add("fi-active");
        const field = row.querySelector("textarea");
        field.focus({ preventScroll: true });
        const top = scroll.getBoundingClientRect().top;
        scroll.scrollTop +=
          Math.max(
            row.getBoundingClientRect().top - 8,
            field.getBoundingClientRect().bottom + 8 - scroll.clientHeight,
          ) - top;
      }
    }
  }
  scroll.append(notice, undo, list, bottom.bar);
  panel.append(header, scroll);
  return { panel, draw };
}
// The queue contains addresses, not snapshots. Never prefetch the remaining
// files or weaken a pin to make a stale result appear to open successfully.
export function readingQueue(state, ctx) {
  const row = el("div", "fi-queue");
  const select = el("select", "");
  select.setAttribute("aria-label", "Review queue");
  const prev = action("◀", "Previous file", () => visit(state.cursor - 1));
  const next = action("▶", "Next file", () => visit(state.cursor + 1));
  const close = action("×", "Clear queue, keeping all marks", () => set([]));
  close.setAttribute("aria-label", close.title);
  select.onchange = () => visit(select.selectedIndex);
  row.append(prev, select, next, close);
  function sync() {
    select.selectedIndex = state.cursor;
    prev.disabled = state.cursor === 0;
    next.disabled = state.cursor === state.queue.length - 1;
    select.title = state.queue[state.cursor]?.ref ?? "";
  }
  function visit(i) {
    const item = state.queue[i];
    if (!item) return;
    state.cursor = i;
    sync();
    void ctx.open(item.ref, item);
  }
  function draw() {
    row.hidden = !state.queue.length;
    select.replaceChildren();
    state.queue.forEach(({ ref, line }, i) => {
      const path = identify(state.root, ref)?.path ?? "Unavailable";
      const at = Number.isSafeInteger(line) ? ` : ${line}` : "";
      select.add(new Option(`Queue ${i + 1}/${state.queue.length}  ${path}${at}`, String(i)));
    });
    sync();
  }
  function set(refs) {
    state.queue = refs.map((r) =>
      typeof r === "string" ? { ref: r } : { ref: r?.ref, line: r?.line, sourceLine: r?.sourceLine },
    );
    state.cursor = 0;
    draw();
    visit(0);
  }
  draw();
  return {
    row,
    set,
    draw,
    sync(item) {
      if (!item) return;
      const matches = (entry) => entry?.ref === item.ref || entry?.ref === `file:${state.root}/${item.path}`;
      if (matches(state.queue[state.cursor])) return;
      const at = state.queue.findIndex(matches);
      if (at >= 0) state.cursor = at;
      sync();
    },
  };
}
