import "./chalk-history.css";
import { button, node, modal, primary } from "./chalk-view.js";
import { archive } from "./chalk-history-data.js";
import { comparison } from "./chalk-history-stage.js";

const stamp = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
function ticket(row, choose) {
  const time = new Date(row.created_at),
    b = node("button", "ticket");
  b.type = "button";
  b.title = time.toLocaleString();
  b.append(
    node("b", null, `r${row.revision}${row.removed ? " · cleared" : ""}`),
    node("time", null, stamp.format(time)),
  );
  b.onclick = () => choose(row);
  return b;
}
function controls(d) {
  const nav = node("nav", "replay"),
    strip = node("div", "timeline"),
    panel = node("section", "history-body"),
    hint = node("small", "hint");
  const play = button("Play", null),
    prev = button("Earlier publication", null, "back", true),
    next = button("Later publication", null, "next", true);
  nav.append(prev, play, next);
  d.querySelector("header").insertBefore(nav, d.querySelector("header button"));
  strip.setAttribute("aria-label", "Publication timeline");
  d.querySelector(".ck-fields").append(strip, panel);
  hint.setAttribute("role", "status");
  return { nav, strip, panel, hint, play, prev, next };
}
function label(b, text) {
  b.textContent = b.title = text;
  b.setAttribute("aria-label", text);
}
function explanation(dirty, conflict) {
  if (conflict)
    return "Overlapping edits kept as copies or restored items. Check the result before using it. Nothing is published.";
  if (dirty) return "Your private edits have been carried over. This changes only your draft and can be undone.";
  return "Nothing will be published. You can undo this draft change.";
}
function timeline(ctx) {
  const { store, root } = ctx;
  const { d, foot } = modal(root, "Board history", () => {
    pause();
    stage.close();
  });
  d.classList.add("ck-history");
  const { nav, strip, panel, hint, play, prev, next } = controls(d);
  const blank = node("div", "history-empty");
  panel.after(blank);
  const stage = comparison(panel, pause);
  const older = button("Earlier", () => more()),
    restore = primary(button("Restore to draft…", review));
  const rows = [];
  let book,
    current,
    shown,
    loading = false,
    playing = false,
    timer,
    proposal;
  function pause() {
    clearTimeout(timer);
    playing = false;
    label(play, "Play");
  }
  function update() {
    prev.disabled = !current || current === rows.at(-1);
    next.disabled = !current || current === rows[0];
    play.disabled = rows.length < 2;
    restore.disabled = older.disabled || !shown || !!shown.row.removed;
    nav.hidden = strip.hidden = !!proposal;
  }
  function defaultFoot() {
    foot.replaceChildren(hint, restore);
    update();
  }
  function message(text, action) {
    pause();
    panel.hidden = true;
    blank.hidden = false;
    blank.replaceChildren(
      node("strong", "head", action ? "History unavailable" : "No publications yet"),
      node("p", null, text),
    );
    hint.textContent = action ? "Your draft is unchanged." : "Unpublished edits stay in this window.";
    foot.replaceChildren(hint);
    if (action) foot.append(button("Retry", action));
  }
  function step(direction) {
    const row = rows[rows.indexOf(current) + direction];
    if (row && d.open) choose(row);
  }
  function queue() {
    if (!playing) return;
    if (current === rows[0]) return pause();
    timer = setTimeout(() => step(-1), 2200);
  }
  function toggle() {
    if (playing) return pause();
    playing = true;
    label(play, "Pause");
    if (current === rows[0]) choose(rows.at(-1));
    else if (!loading) queue();
  }
  function display() {
    const { row, items, previous, missing } = shown;
    const prior = row.prior ? `r${row.prior.revision}` : "Start";
    panel.hidden = false;
    stage.compare({ title: prior, items: previous, missing }, { title: `r${row.revision}`, items });
    hint.textContent = missing
      ? "Previous board unreadable · comparison unavailable"
      : row.removed
        ? "This publication was cleared."
        : `${items.length} items · ${new Date(row.created_at).toLocaleString()}`;
    defaultFoot();
    if (!row.removed) {
      const evidence = node("details", "history-ref");
      evidence.append(node("summary", null, `Reference · r${row.revision}`), node("code", null, row.ref));
      restore.before(evidence);
    }
  }
  // Coalesce rapid stepping to the last request. No late result can be
  // restored under another revision's label, even while queries are queued.
  const active = (row) => d.open && current === row;
  async function load() {
    if (loading) return;
    loading = true;
    const row = current;
    try {
      const items = await book.load(row);
      if (!active(row)) return;
      const previous = await book.load(row.prior).catch(() => null);
      if (!active(row)) return;
      shown = { row, items, previous: previous ?? items, missing: !previous };
      display();
      queue();
    } catch {
      if (active(row)) message(`Could not read r${row.revision}. Draft unchanged.`, () => choose(row));
    } finally {
      loading = false;
      if (current !== row && d.open) load();
    }
  }
  function choose(row) {
    current = row;
    shown = null;
    strip.querySelector("[aria-current]")?.removeAttribute("aria-current");
    row.tab.setAttribute("aria-current", "true");
    row.tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    hint.textContent = `Reading r${row.revision}…`;
    blank.hidden = true;
    panel.hidden = true;
    defaultFoot();
    load();
  }
  function addPage(page) {
    for (const row of page) {
      row.tab = ticket(row, (v) => {
        pause();
        choose(v);
      });
      rows.push(row);
      strip.prepend(row.tab);
    }
    if (rows.at(-1)?.prior) strip.prepend(older);
    else older.remove();
  }
  async function more() {
    pause();
    if (older.disabled) return;
    older.disabled = true;
    blank.hidden = true;
    defaultFoot();
    try {
      book ??= await archive();
      if (!d.open) return;
      const page = await book.older(rows.at(-1)?.revision);
      if (!d.open) return;
      addPage(page);
      if (!rows.length) return message("Publish your first board to start a timeline of shared work.");
      choose(page[0]);
    } catch {
      if (d.open) message("Could not read the publication timeline.", more);
    } finally {
      older.disabled = false;
      update();
    }
  }
  function cancel() {
    proposal = null;
    display();
  }
  function confirm() {
    if (!d.open || !proposal.valid() || !ctx.restore(proposal.draft, shown.row.revision)) {
      hint.textContent = "Board changed during review. Go back and review the latest board.";
      foot.lastElementChild.disabled = true;
      return;
    }
    d.close();
  }
  function review() {
    pause();
    try {
      proposal = store.restoration(shown.items);
    } catch (err) {
      hint.textContent = err.message;
      return;
    }
    const changed = stage.compare(
      { title: "Now", items: store.items },
      { title: `Draft from r${current.revision}`, items: proposal.draft },
    );
    const apply = primary(button("Use this draft", confirm));
    apply.disabled = !changed;
    hint.textContent = changed ? explanation(store.dirty, proposal.conflict) : "That would leave your board unchanged.";
    foot.replaceChildren(hint, button("Back", cancel), apply);
    update();
    foot.querySelector("button").focus();
  }
  play.onclick = toggle;
  prev.onclick = () => {
    pause();
    step(1);
  };
  next.onclick = () => {
    pause();
    step(-1);
  };
  d.onkeydown = (e) => {
    if (proposal || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    pause();
    step(e.key === "ArrowLeft" ? 1 : -1);
  };
  d.oncancel = (e) => {
    if (proposal) {
      e.preventDefault();
      cancel();
    }
  };
  hint.textContent = "Reading publication timeline…";
  blank.hidden = true;
  panel.hidden = true;
  defaultFoot();
  d.showModal();
  more();
}
export function historyPanel(ctx) {
  return () => timeline(ctx);
}
