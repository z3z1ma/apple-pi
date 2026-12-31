import "./chalk-trace-desk.css";
import { button, node, modal, primary, versionLine } from "./chalk-view.js";
import { boardChanges, indexItems } from "./chalk-store.js";
import { traceGuide, traceMark } from "./chalk-trace-art.js";
import { traceInk, traceThumb } from "./chalk-trace-ink.js";

const count = (n) => `${n} change${n === 1 ? "" : "s"}`;
function caption(item, items) {
  if (item.type === "stroke")
    return `${item.marker ? "Highlight" : "Pen stroke"} · ${Math.round(item.x)}, ${Math.round(item.y)}`;
  if (item.type === "link") {
    const end = (id) => caption(items.get(id), items).slice(0, 36);
    return item.text || `${end(item.from)} → ${end(item.to)}`;
  }
  return [item.source?.title, item.text].filter(Boolean).join(" · ") || "Blank note";
}
function changeRow(change, prior, next, { pick, focus }) {
  const { before, after, kind, id } = change;
  const row = node("div", "td-change"),
    title = caption(after ?? before, after ? next : prior);
  const line = node(pick ? "label" : "button", "td-line"),
    check = node("input");
  row.dataset.kind = kind;
  const more = node("div", "td-detail");
  more.hidden = true;
  const expand = button(
    "Details: " + title,
    () => {
      more.hidden = !more.hidden;
      expand.setAttribute("aria-expanded", String(!more.hidden));
      if (more.hidden) return;
      focus(id);
      if (!more.childElementCount) {
        if (before) more.append(node("b", null, "Before"), versionLine(before, prior));
        if (after) more.append(node("b", null, "After"), versionLine(after, next));
      }
      row.scrollIntoView({ block: "nearest" });
    },
    "next",
    true,
  );
  expand.setAttribute("aria-expanded", "false");
  if (pick) {
    check.type = "checkbox";
    check.onchange = () => pick(id, true);
    line.append(check);
  } else line.onclick = () => expand.click();
  line.append(node("small", "stamp", kind), node("span", null, title));
  line.title = title;
  row.append(line, expand, more);
  return { row, check };
}
function changeRows(host, changes, sheet, actions) {
  const prior = indexItems(sheet.base),
    next = indexItems(sheet.items);
  const rows = new Map();
  for (const change of changes) {
    const part = changeRow(change, prior, next, actions);
    rows.set(change.id, part);
    host.append(part.row);
  }
  return rows;
}
function workspace(d) {
  const body = node("div", "td-work"),
    canvas = node("div", "td-canvas"),
    side = node("aside", "td-side");
  const top = node("div", "td-top"),
    list = node("div", "td-list"),
    footer = node("div", "td-bottom");
  const message = node("div", "td-message");
  message.setAttribute("role", "status");
  side.append(top, list, message, footer);
  body.append(canvas, side);
  d.append(body);
  return { canvas, top, list, footer, message };
}
function choices(d, sheet, selected, review) {
  const { canvas, top, list, footer, message } = workspace(d);
  const changes = boardChanges(sheet.base, sheet.items);
  const rows = changeRows(list, changes, sheet, { pick, focus: (id) => ink.select(selected, id) });
  const total = node("strong"),
    all = button("Select all", () => {
      if (selected.size === rows.size) selected.clear();
      else for (const id of rows.keys()) selected.add(id);
      sync();
    });
  const go = primary(button("Review in draft", () => review(message), "next"));
  const ink = traceInk(canvas, { sheet, selected, onSelect: pick });
  if (changes.length) {
    total.setAttribute("role", "status");
    top.append(total, all);
    footer.append(go);
    sync();
  } else {
    list.classList.add("ck-td-blank");
    list.append(
      traceMark("peel", 64),
      node("strong", null, "No changes yet"),
      node("span", "hint", "Edit the sheet, then come back to pick changes for your draft."),
    );
  }
  function pick(id, focus = false) {
    if (!rows.has(id)) return;
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    sync(focus ? id : undefined);
    if (!focus) rows.get(id).row.scrollIntoView({ block: "nearest" });
  }
  function sync(focus) {
    for (const [id, { check }] of rows) check.checked = selected.has(id);
    ink.select(selected, focus);
    total.textContent = `${selected.size} of ${rows.size} picked`;
    const label = selected.size === rows.size ? "Clear" : "Select all";
    all.textContent = all.title = all.ariaLabel = label;
    message.classList.toggle("ck-td-prompt", !selected.size);
    message.textContent = selected.size ? "" : "Pick changes on the sheet or in the list.";
    go.disabled = !selected.size;
  }
  return ink;
}
function proof(d, sheet, plan, base, back, done) {
  const bar = node("div", "td-tools");
  const returnToPicks = button("Back to picks", back, "back");
  bar.append(returnToPicks, node("h3", "td-name", `Draft preview · ${sheet.name}`));
  d.append(bar);
  const { canvas, top, list, message } = workspace(d);
  const preview = { base, items: plan.draft, name: "Result" };
  const ink = traceInk(canvas, { sheet: preview });
  top.append(node("strong", null, count(plan.applied.length)));
  if (plan.conflicts.size) {
    const skipped = plan.changes.filter((c) => !c.after && plan.conflicts.has(c.id)).length;
    const copies = plan.conflicts.size - skipped;
    const text = [
      "Newer work kept.",
      copies ? `${copies} ${copies === 1 ? "copy" : "copies"} added.` : "",
      skipped ? `${skipped} ${skipped === 1 ? "removal" : "removals"} skipped.` : "",
    ].filter(Boolean);
    list.append(node("p", "td-warning", text.join(" ")));
  }
  if (plan.required.size)
    list.append(node("p", "td-info", "Includes connected cards or links needed for these changes."));
  if (!plan.draft.length) list.append(node("p", "td-warning", "This will empty your draft."));
  changeRows(list, plan.applied, preview, { focus: (id) => ink.select(new Set(), id) });
  const apply = primary(
    button("Apply to draft", () => {
      if (apply.isConnected && d.open && !apply.disabled && plan.valid() && plan.apply()) done();
      else stale();
    }),
  );
  message.textContent = "Undo in your draft. Sheets stay private. Nothing is published.";
  // A second tap on Review must not apply the result.
  top.append(apply);
  function stale() {
    apply.disabled = true;
    message.classList.add("ck-warning");
    message.textContent = "Preview out of date. Go back to picks and review again.";
  }
  returnToPicks.focus();
  return {
    close: () => ink.close(),
    refresh() {
      if (!plan.valid()) stale();
    },
  };
}

function sheetTab(sheet, show) {
  const tab = node("button", "td-tab"),
    mini = node("span", "td-mini");
  const title = node("span");
  tab.type = "button";
  tab.title = sheet.name;
  title.append(node("b", null, sheet.name), node("small", null, count(boardChanges(sheet.base, sheet.items).length)));
  tab.append(mini, title);
  tab.onclick = () => show(sheet);
  return { tab, close: traceThumb(mini, sheet.items) };
}
function sheetAction(root, sheet, remove, save, updated) {
  const { d, body, foot } = modal(root, remove ? "Remove this sheet?" : "Rename sheet", () => {});
  const field = node("input", "field");
  field.setAttribute("aria-label", "Sheet name");
  field.value = sheet.name;
  field.maxLength = 80;
  const confirm = button(remove ? "Remove sheet" : "Rename", () => {
    if (!save(field.value.trim())) {
      error.textContent = "Could not change the sheet. Try again.";
      return;
    }
    d.close();
    updated();
  });
  const error = node("small", "warning");
  error.setAttribute("role", "alert");
  if (remove) {
    body.append(
      node("strong", null, sheet.name),
      node("p", null, "This sheet and its undo history will be lost. Your draft and other sheets won’t change."),
    );
    confirm.classList.add("ck-td-danger");
  } else {
    field.oninput = () => {
      confirm.disabled = !field.value.trim();
    };
    field.onkeydown = (e) => {
      if (!e.isComposing && e.key === "Enter") confirm.click();
    };
    body.append(field);
    primary(confirm);
  }
  body.append(error);
  foot.append(
    button("Cancel", () => d.close()),
    confirm,
  );
  d.showModal();
  if (!remove) {
    field.focus();
    field.select();
  }
  return d;
}
export function traceDesk({ root, store, notice }) {
  let desk;
  function open(start = store.active) {
    if (desk?.d.open) return;
    const d = node("dialog", "td");
    d.setAttribute("aria-label", "Tracing paper");
    const picks = new Map();
    const size = new ResizeObserver(reveal);
    let sheet, stage, action;
    const tabs = new Map();
    function clear() {
      stage?.close();
      stage = null;
      for (const item of tabs.values()) item.close();
      tabs.clear();
    }
    function close() {
      action?.close();
      d.close();
    }
    function fail() {
      notice("Finish the current edit first.");
      close();
    }
    function create(from) {
      if (!store.create("", from)) return fail();
      close();
    }
    function edit(target) {
      if (!store.switchTo(target)) return fail();
      close();
    }
    function header(reviewing = false) {
      const bar = node("header", "td-head");
      const title = node("div");
      title.append(node("h2", "head", "Tracing paper"), node("span", "hint", "Private · Cleared on reload"));
      bar.append(traceMark("trace", 40), title);
      if (!reviewing && store.active) bar.append(button("Return to draft", () => edit(null), "back"));
      bar.append(button("Close tracing paper", close, "close", true));
      return bar;
    }
    function manage(remove) {
      action = sheetAction(
        root,
        sheet,
        remove,
        (name) => (remove ? store.remove(sheet) : store.rename(sheet, name)),
        () => {
          if (remove) picks.delete(sheet);
          show(remove ? store.active : sheet);
        },
      );
    }
    function controls() {
      const bar = node("div", "td-tools");
      const name = node("h3", "td-name", sheet.name);
      name.title = sheet.name;
      bar.append(
        name,
        button("Rename sheet", () => manage(false), "pen", true),
        button("Duplicate sheet", () => create(sheet), "evidence"),
        button("Remove sheet", () => manage(true), "trash", true),
        primary(button("Edit sheet", () => edit(sheet))),
      );
      return bar;
    }
    function shelf() {
      const tray = node("div", "td-tray"),
        strip = node("div", "td-strip");
      tray.append(
        button("New from draft", () => create(null), "plus"),
        strip,
      );
      d.append(tray);
      for (const s of store.sheets) {
        const card = sheetTab(s, choose);
        card.tab.autofocus = s === sheet;
        tabs.set(s, card);
        strip.append(card.tab);
      }
    }
    function show(next) {
      clear();
      sheet = next ?? store.sheets[0];
      d.scrollTop = 0;
      d.classList.toggle("ck-td-empty", !sheet);
      d.replaceChildren(header());
      if (!sheet) {
        const go = primary(button("Trace my draft", () => create(null), "plus"));
        go.autofocus = true;
        d.append(traceGuide("empty"), go);
        go.focus();
        return;
      }
      shelf();
      choose(sheet);
    }
    function choose(next) {
      if (stage && sheet === next) return;
      stage?.close();
      sheet = next;
      if (!picks.has(sheet)) picks.set(sheet, new Set());
      for (const [s, item] of tabs) item.tab.setAttribute("aria-current", String(s === sheet));
      d.querySelector(".ck-td-tools")?.remove();
      d.querySelector(".ck-td-work")?.remove();
      d.append(controls());
      stage = choices(d, sheet, picks.get(sheet), review);
      tabs.get(sheet).tab.focus({ preventScroll: true });
      reveal();
    }
    function reveal() {
      tabs.get(sheet)?.tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    function review(message) {
      const plan = store.plan(sheet, picks.get(sheet));
      if (!plan.valid()) {
        message.textContent = plan.error || "Draft unavailable. Try again.";
        return;
      }
      clear();
      d.replaceChildren(header(true));
      d.scrollTop = 0;
      stage = proof(
        d,
        sheet,
        plan,
        store.draft.items,
        () => show(sheet),
        () => {
          close();
          notice("Applied to draft · Undo to return. Nothing published.");
        },
      );
    }
    d.oncancel = (e) => {
      if (stage?.refresh) {
        e.preventDefault();
        show(sheet);
      }
    };
    d.onclose = () => {
      size.disconnect();
      clear();
      d.remove();
      if (desk?.d === d) desk = null;
    };
    desk = { d, close, refresh: () => stage?.refresh?.() };
    root.append(d);
    show(start);
    d.showModal();
    size.observe(d);
    reveal();
  }
  return { open, refresh: () => desk?.refresh(), close: () => desk?.close() };
}
