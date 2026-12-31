import "./chalk-trace.css";
import { frame } from "./chalk-space.js";
import { button, node } from "./chalk-view.js";
import { traceMark, traceGuide } from "./chalk-trace-art.js";
import { underlay } from "./chalk-trace-ink.js";
import { traceDesk } from "./chalk-trace-desk.js";

function marked(label, icon, fn) {
  const b = button(label, fn);
  b.prepend(traceMark(icon, 20));
  return b;
}

function options(select, sheets, current) {
  const same =
    sheets.length === select.length &&
    sheets.every((s, i) => {
      const option = select.options[i];
      return option.value === s.id && option.textContent === s.name;
    });
  if (!same) select.replaceChildren(...sheets.map((s) => new Option(s.name, s.id)));
  select.value = current.id;
}

// A backing sheet is a visual reference only. Picking an alternate path
// never changes the snapshot used to calculate changes in Compare.
function paperLight(view, store, onReference) {
  const show = underlay(view),
    choices = new WeakMap();
  const light = node("div", "tracing-light"),
    source = node("select", "tracing-source");
  const range = node("input");
  range.type = "range";
  range.value = "35";
  range.setAttribute("aria-label", "Underlay opacity");
  source.setAttribute("aria-label", "Show beneath this sheet");
  light.append(traceMark("overlay", 18), source, range);
  let items;
  function render() {
    range.setAttribute("aria-valuetext", `${range.value}%`);
    show(items ? { base: items } : null, range.valueAsNumber / 100);
  }
  function update(active) {
    items = null;
    light.hidden = true;
    if (active) {
      const original = { id: "original", name: "Original", items: active.base };
      const draft = { id: "draft", name: "Draft", items: store.draft.items };
      const paths = [original, draft, ...store.sheets.filter((s) => s !== active)];
      const chosen = paths.find((s) => s.id === choices.get(active)) ?? original;
      options(source, paths, chosen);
      items = chosen.items;
      source.title = `Underneath: ${chosen.name} · Choose a different reference`;
      light.hidden = !paths.some((s) => s.items.length);
      range.disabled = !items.length;
    }
    render();
  }
  source.onchange = () => {
    choices.set(store.active, source.value);
    update(store.active);
    onReference();
  };
  range.oninput = render;
  function fit(board) {
    if (!items?.length || !range.valueAsNumber) return board.fit();
    // A link can have different geometry on two sheets with the same ids.
    const bounds = [store.items, items].map(frame).filter(Boolean);
    board.fit(bounds.map((b) => ({ ...b, type: "card" })));
  }
  return { light, update, fit, backed: () => !!items?.length };
}

function sheetPicker(store, board, notice) {
  const picker = node("select", "tracing-picker");
  picker.setAttribute("aria-label", "Switch tracing sheet");
  picker.onchange = () => {
    const sheet = store.sheets[picker.selectedIndex];
    if (sheet && store.switchTo(sheet)) return board.focused();
    picker.selectedIndex = store.sheets.indexOf(store.active);
    notice("Finish editing before switching sheets.");
  };
  function update(active) {
    if (!active) return;
    options(picker, store.sheets, active);
    picker.title = active.name;
  }
  return { picker, update };
}

// The ordinary editor draws only the active sheet. The original is a
// registered, non-interactive underlay, never part of an edit or selection.
export function tracing({ root, view, store, board, notice, onReference }) {
  const desk = traceDesk({ root, store, notice });
  const lamp = paperLight(view, store, onReference),
    chooser = sheetPicker(store, board, notice);
  function open() {
    if (store.busy || board.dragging()) return;
    desk.open(store.active);
  }
  const entry = marked("Tracing paper", "trace", open);
  entry.classList.add("ck-tracing-entry");
  entry.title = "Try an idea on a private sheet (I)";
  const count = node("small", "tracing-count");
  entry.append(count);
  const invite = marked("Try alternatives on tracing paper", "trace", open);
  invite.classList.add("ck-tracing-invite");
  const art = button("Explore tracing paper", open, null, true);
  art.classList.add("ck-sketch");
  const compare = marked("Compare", "compare", open);
  compare.title = "Compare and bring changes into your draft (I)";
  compare.classList.add("ck-share");
  const back = marked("Return to draft", "peel", () => {
    if (store.switchTo(null)) board.focused();
    else notice("Finish editing before returning to your draft.");
  });
  const another = marked("Another path", "fork", () => {
    if (!store.create()) return notice("Can’t duplicate this sheet. Open Compare to manage your sheets.");
    board.focused();
    notice("New sheet · previous path kept");
  });
  another.title = another.ariaLabel = "Start another path from this sheet";
  const strip = node("div", "tracing-strip");
  const tab = node("label", "tracing-tab");
  tab.append(traceMark("trace", 20), chooser.picker);
  strip.append(tab, another, lamp.light);
  function refresh() {
    const { active, sheets } = store;
    root.classList.toggle("ck-tracing", !!active);
    entry.hidden = !!active;
    entry.disabled = store.busy;
    count.hidden = !sheets.length;
    count.textContent = String(sheets.length);
    entry.ariaLabel = sheets.length
      ? `Tracing paper · ${sheets.length} private ${sheets.length === 1 ? "sheet" : "sheets"}`
      : "Tracing paper";
    strip.hidden = back.hidden = compare.hidden = !active;
    chooser.update(active);
    lamp.update(active);
    desk.refresh();
  }
  function illustrate() {
    if (!art.firstChild) art.append(traceGuide("mini"));
  }
  return {
    entry,
    compare,
    back,
    strip,
    invite,
    art,
    illustrate,
    open,
    refresh,
    fit: () => lamp.fit(board),
    backed: lamp.backed,
    close: () => desk.close(),
  };
}
