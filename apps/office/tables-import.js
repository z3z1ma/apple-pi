import "./tables-import.css";
import { el, button } from "./panes.js";
import { address } from "./tables-formula.js";
import { sources, snapshot, compare, plain } from "./tables-import-data.js";

const icons = {
  hours: "M3 3v17h18M6 14l4-6 4 3 6-7M16 4h4v4",
  agents: "M9 3a4 4 0 1 1 0 8a4 4 0 1 1 0-8ZM2 20c0-9 14-9 14 0ZM16 5a3 3 0 0 1 0 6m2 3q4 1 4 6h-3",
  tasks: "M4 3h16v18H4ZM8 9l2 2 5-5M8 15h8M8 18h5",
  budgets: "M11 3a9 9 0 1 0 10 10H11ZM14 2v8h8a9 9 0 0 0-8-8ZM12 13l5 6",
  runs: "M12 6a8 8 0 1 0 .01 0M12 2v4M9 2h6M12 10v4l4 1m2-7 2-2",
};
function badge(id) {
  const node = el("span", `ti-badge ti-${id}`);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", icons[id]);
  svg.append(path);
  node.append(svg);
  return node;
}
function line(...nodes) {
  const row = el("div", "ti-line");
  row.append(...nodes);
  return row;
}
function note(text) {
  return el("div", "ti-note", text);
}
function heading(source, subtitle) {
  const copy = el("div", "ti-copy");
  copy.append(el("strong", "", source.label), note(subtitle));
  return line(badge(source.id), copy);
}
function reading(source) {
  const n = source.rows.length - 1;
  const stamp = new Date(source.asOf).toLocaleString();
  const head = heading(source, `${n} ${n === 1 ? "record" : "records"} · ${stamp}`);
  head.title = source.asOf;
  const description = note(source.description);
  if (source.more) description.append(" More outside this window.");
  return [head, description];
}
function choice(spec, read) {
  const item = el("section", "ti-choice");
  const head = heading(spec, spec.summary);
  const preview = button("Preview", () => read(spec), "ti-link");
  const add = button("+ Sheet", () => read(spec, true), "ti-add");
  preview.ariaLabel = `Preview ${spec.label}`;
  add.ariaLabel = `Add ${spec.label} sheet`;
  const keys = line(preview, add);
  item.append(head, keys);
  return item;
}
function catalog(base, read) {
  const box = el("section", "ti-catalog");
  const title = el("h3", "ti-title", base ? "Other sources" : "Apple Pi records");
  const list = el("div", "ti-list");
  for (const spec of sources) if (spec.id !== base?.id) list.append(choice(spec, read));
  box.append(title);
  if (!base) box.append(note("Preview workspace data or add an editable snapshot on a new sheet."));
  box.append(list, note("Private to this Space. Edits never change Apple Pi records."));
  return box;
}

// All cells of the reading are available, not just a screenshot of its first
// rows. Long text wraps inside a disclosure rather than widening the panel.
function fields(headers, row, old) {
  const list = el("dl", "ti-fields");
  row.forEach((raw, c) => {
    if (old && old[c] === raw && c !== row.length - 1) return;
    const value = el("dd", "");
    if (old && old[c] !== raw) {
      const prior = el("del", "");
      prior.append(el("bdi", "", plain(old[c]) || "∅"));
      value.append(prior, " → ");
    }
    value.append(el("bdi", "", plain(raw) || "∅"));
    list.append(el("dt", "", headers[c]), value);
  });
  return list;
}
function record(headers, row, old) {
  const card = el("details", "ti-detail");
  const summary = el("summary", "");
  summary.append(el("bdi", "", plain(row[0])), el("span", "", plain(row[1])));
  card.append(summary);
  card.ontoggle = () => {
    if (card.open && card.childElementCount === 1) card.append(fields(headers, row, old));
  };
  return card;
}
function fold(label, rows, header) {
  const group = el("details", "ti-group");
  group.append(el("summary", "", label));
  for (const row of rows) group.append(record(header, row));
  return group;
}
function changes(base, fresh) {
  const box = el("section", "ti-comparison");
  const { changed, added, left } = compare(base, fresh);
  box.append(
    el("strong", "", `${changed.length} changed · ${added.length} entered · ${left.length} left`),
    note(
      `Compared by ${base.id === "hours" ? "UTC hour" : "record ID"} with the original import (${new Date(base.asOf).toLocaleString()}), not local edits.`,
    ),
  );
  if (left.length || added.length) box.append(note("A shift in the window can move records in or out."));
  if (changed.length) {
    box.append(el("div", "ti-label", "Changed fields · before → now"));
    for (const { row, old } of changed) box.append(record(fresh.rows[0], row, old));
  }
  if (added.length) box.append(fold("Entered the window", added, fresh.rows[0]));
  if (left.length) box.append(fold("Left the window", left, base.rows[0]));
  return box;
}
function preview(base, fresh, add) {
  const page = el("section", "ti-preview");
  const count = fresh.rows.length - 1;
  page.append(...reading(fresh));
  if (count) page.append(button("Add as new sheet", () => add(fresh), "ti-add"));
  else page.append(note("No matching records. No sheet added."));
  if (base) page.append(changes(base, fresh));
  if (count) {
    const list = fold(
      `${count} ${count === 1 ? "record" : "records"} · ${fresh.rows[0][1]}`,
      fresh.rows.slice(1),
      fresh.rows[0],
    );
    list.open = !base;
    page.append(list);
  }
  return page;
}

function original(base, model) {
  const r = model.active.r,
    row = base.rows[r];
  const info = el("div", "ti-original");
  if (!r || !row) {
    info.append(note("Select a data row to see its original values."));
    return info;
  }
  const changed = row.some((v, c) => v !== model.raw(r, c));
  const detail = el("details", "ti-group");
  detail.append(
    el("summary", "", `Original row ${r + 1}${changed ? " · imported cells edited" : ""}`),
    fields(base.rows[0], row),
  );
  if (base.refs[r] && window.applePi?.open) {
    const open = button(
      "Open original record ↗",
      async () => {
        try {
          await window.applePi.open(base.refs[r]);
        } catch {
          open.textContent = "Couldn’t open · Retry";
        }
      },
      "ti-link",
    );
    open.title = base.refs[r];
    detail.append(open);
  }
  info.append(detail);
  return info;
}
function derived(text) {
  const panel = el("section", "ti-source");
  panel.append(el("h3", "ti-title", "Values snapshot"), note(text));
  return panel;
}
function provenance(base, read, actions) {
  const panel = el("section", "ti-source");
  const spec = sources.find((s) => s.id === base.id);
  const range = base.range;
  const chart = button(`Chart A1:${address(range.r1, range.c1)}`, () => actions.chart({ ...range }), "ti-link");
  panel.append(
    el("h3", "ti-title", "Sheet source"),
    ...reading(base),
    line(
      button("Refresh & compare", () => read(spec), "ti-add"),
      chart,
    ),
  );
  return panel;
}

export function tablesImport(root, _a, _api, state, actions) {
  const saved = (state.import ??= {});
  const rail = el("div", "ti-rail");
  const status = el("div", "ti-status");
  status.role = "status";
  const content = el("div", "ti-content");
  const close = button("×", actions.close, "ti-close");
  close.ariaLabel = close.title = "Close records";
  rail.append(status, content);
  root.append(rail);
  let model,
    base,
    ticket = 0,
    browsing = false,
    active;
  function show(...nodes) {
    status.textContent = "";
    content.replaceChildren(close, ...nodes);
    rail.scrollTop = 0;
  }
  function home() {
    ticket++;
    browsing = false;
    active = null;
    show(catalog(base, read));
    if (!base && model.sheet.meta?.derived) content.prepend(derived(model.sheet.meta.derived));
    if (base) {
      const source = provenance(base, read, actions);
      active = original(base, model);
      source.append(active);
      content.prepend(source);
    }
  }
  function add(source) {
    try {
      if (actions.addSheet(source.label, source.rows, { source })) return;
    } catch {
      /* the workbook rejects invalid or over-limit additions atomically */
    }
    status.textContent = "Couldn’t add the sheet. Check the workbook limits.";
  }
  // A slow read can finish while the user is editing, in a dialog or
  // already on another desktop. Leave the snapshot in preview in that case.
  function busy(start) {
    return (
      start.sheet !== model.sheet ||
      start.active.r !== model.active.r ||
      start.active.c !== model.active.c ||
      !rail.getClientRects().length ||
      root.closest(".tb-shell")?.querySelector("dialog[open]") ||
      document.activeElement.matches("input,textarea,[contenteditable]")
    );
  }
  async function read(spec, direct = false) {
    browsing = true;
    const request = ++ticket,
      start = model;
    const back = button("‹ Sources", home, "ti-link");
    show(back, note(`Reading ${spec.label}…`));
    try {
      const fresh = await snapshot(spec);
      if (ticket !== request) return;
      const prior = base?.id === spec.id ? base : null;
      show(back, preview(prior, fresh, add));
      if (direct && fresh.rows.length > 1 && !busy(start)) add(fresh);
    } catch {
      if (ticket !== request) return;
      show(
        back,
        line(
          el("strong", "", spec.label),
          button("Retry", () => read(spec, direct)),
        ),
      );
      status.textContent = "Couldn’t read this source. Your sheets haven’t changed.";
    }
  }
  function refreshRow(next) {
    if (!active || browsing || (model.active.r === next.active.r && model.sheet === next.sheet)) return;
    const row = original(base, next);
    if (active.querySelector("details[open]") && row.firstChild instanceof HTMLDetailsElement)
      row.firstChild.open = true;
    active.replaceWith(row);
    active = row;
  }
  return {
    update(next) {
      const source = next.sheet.meta?.source;
      if (
        model?.sheet.id === next.sheet.id &&
        model.sheet.meta === next.sheet.meta &&
        (!browsing || next.panel === "import")
      ) {
        refreshRow(next);
        model = next;
        return;
      }
      model = next;
      base = source;
      home();
      if (saved.sheet === model.sheet.id) {
        rail.scrollTop = saved.top;
        delete saved.sheet;
      }
    },
    destroy() {
      ticket++;
      saved.sheet = model?.sheet.id;
      saved.top = browsing ? 0 : rail.scrollTop;
      rail.remove();
    },
  };
}
