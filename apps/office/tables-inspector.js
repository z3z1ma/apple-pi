import { button, el } from "./panes.js";
import { tablesChart } from "./tables-chart.js";
import { extent, readRange } from "./tables-dialog.js";
import { infer, plotData, snapshot } from "./tables-inspector-data.js";
import { reviewPanel } from "./tables-inspector-review.js";
import "./tables-inspector.css";

function named(node, name) {
  node.title = name;
  node.setAttribute("aria-label", name);
  return node;
}
function toggle(label, change) {
  const row = el("label", "tsi-option");
  const input = el("input", "");
  input.type = "checkbox";
  row.append(input, label);
  input.onchange = () => change(input.checked);
  return { row, input };
}
function family(choose) {
  const strip = el("div", "tsi-family");
  strip.role = "group";
  strip.setAttribute("aria-label", "Chart type");
  const tabs = ["bar", "line", "donut"].map((type) => {
    const name = type.charAt(0).toUpperCase() + type.slice(1);
    const tab = button(name, () => choose(type));
    tab.prepend(el("i", `tsi-${type}`));
    strip.append(tab);
    return { tab, type };
  });
  return {
    strip,
    update(value) {
      for (const { type, tab } of tabs) tab.setAttribute("aria-pressed", String(type === value));
    },
  };
}
function field(label, input) {
  const row = el("label", "tsi-field");
  row.append(el("span", "tsi-label", label), input);
  return row;
}
function picker(node, charts, id) {
  node.replaceChildren(new Option("＋ New chart", ""));
  for (const chart of charts) node.add(new Option(`${chart.title || "Untitled"} · ${extent(chart.range)}`, chart.id));
  node.value = id;
}
let nextId = 0;
function newChart(model) {
  const type = model.sheet.meta?.source?.id === "hours" ? "line" : "bar";
  return { id: "", type, title: "", ...infer(model, model.range) };
}

export function tablesInspector(root, _a, api, state, actions) {
  const saved = (state.inspector ??= {});
  const frame = el("div", "tsi-frame private-surface");
  const designer = el("div", "tsi-designer");
  const tools = el("div", "tsi-tools");
  const top = el("div", "tsi-row");
  const library = named(el("select", ""), "Charts on this sheet");
  const zoom = button("Expand", () => actions.expand(!model.expanded));
  top.append(library, zoom, named(button("×", actions.close, "tsi-close"), "Close chart inspector"));
  const canvas = el("div", "tsi-canvas");
  const plotRoot = el("div", "tsi-plot");
  const plot = tablesChart(plotRoot, locate);
  const hint = el("div", "tsi-hint");
  canvas.append(plotRoot, hint);
  const types = family((type) => edit({ type }));
  const title = named(el("input", ""), "Chart title");
  title.maxLength = 96;
  const range = named(el("input", "tsi-span"), "Chart range");
  range.spellcheck = false;
  const use = button("", () => bind(model.range));
  const source = el("div", "tsi-row");
  source.append(field("Range", range), use);
  const headers = toggle("Header row", (headers) => edit({ headers }));
  const labels = toggle("Label column", (labels) => edit({ labels }));
  const switches = el("div", "tsi-row");
  switches.append(headers.row, labels.row);
  const save = button("Save Chart", commit, "tsi-strong");
  const remove = button("Delete", drop);
  const revert = button("Revert", () => load(saved.chart.id));
  const row = el("div", "tsi-row tsi-commit");
  row.append(remove, revert, save);
  const share = el("div", "tsi-row tsi-share");
  const reviewCells = button("Review Cells…", () => review());
  const reviewChart = button("Review Chart…", () => review(true));
  share.append(reviewCells, reviewChart);
  const status = el("div", "tsi-status");
  status.role = "status";
  tools.append(types.strip, field("Title", title), source, switches, row, status, share);
  designer.append(top, canvas, tools);
  frame.append(designer);
  root.append(frame);
  let model, original, spec, proof;
  library.onchange = () => load(library.value);
  title.oninput = () => edit({ title: title.value });
  range.oninput = () => {
    range.removeAttribute("aria-invalid");
    save.disabled = reviewChart.disabled = true;
    status.textContent = "Press Return to use this range.";
  };
  range.onchange = applyRange;
  range.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyRange();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      render();
    }
  };
  function applyRange() {
    const value = readRange(range.value);
    if (value) bind(value);
    else {
      range.setAttribute("aria-invalid", "true");
      status.textContent = "Use a cell or rectangle, such as A1:C10.";
      save.disabled = reviewChart.disabled = true;
    }
  }
  function edit(changes) {
    Object.assign(saved.chart, changes);
    render();
  }
  function bind(value) {
    saved.follow = false;
    edit(infer(model, value));
  }
  function load(id) {
    original = model.sheet.charts.find((c) => c.id === id);
    saved.chart = original ? { ...original } : newChart(model);
    saved.sheet = model.sheet.id;
    saved.follow = !original;
    picker(library, model.sheet.charts, saved.chart.id);
    render();
  }
  function commit() {
    const charts = [...model.sheet.charts];
    const id = saved.chart.id || `chart-${++nextId}`;
    const copy = { ...saved.chart, id, title: saved.chart.title.trim() || model.sheet.name };
    if (original) charts[charts.indexOf(original)] = copy;
    else charts.push(copy);
    if (actions.charts(charts)) load(id);
  }
  function drop() {
    if (original && actions.charts(model.sheet.charts.filter((c) => c !== original))) load("");
  }
  function locate({ row, series }) {
    const { range, headers, labels } = saved.chart;
    const r = range.r0 + Number(headers) + row,
      c = range.c0 + Number(labels) + series;
    saved.follow = false;
    actions.select({ r0: r, c0: c, r1: r, c1: c }, { r, c });
    actions.notice(`Selected ${extent(model.range)}`);
  }
  function paint() {
    const result = plotData(model, saved.chart);
    spec = result.spec;
    plotRoot.hidden = !spec;
    hint.hidden = !!spec;
    if (spec) plot.update(spec);
    else {
      plot.update(null);
      hint.replaceChildren(el("strong", "", "Plot a range"), el("span", "", result.error));
      const recommended = model.sheet.meta?.source?.range;
      if (recommended && extent(recommended) !== extent(saved.chart.range))
        hint.append(button(`Use ${extent(recommended)}`, () => bind(recommended)));
    }
  }
  function render() {
    const chart = saved.chart;
    title.placeholder = model.sheet.name;
    if (title.value !== chart.title) title.value = chart.title;
    range.value = extent(chart.range);
    range.removeAttribute("aria-invalid");
    headers.input.checked = chart.headers;
    labels.input.checked = chart.labels;
    types.update(chart.type);
    zoom.hidden = model.stacked;
    zoom.textContent = model.expanded ? "Reduce" : "Expand";
    use.textContent = `Use ${extent(model.range)}`;
    use.disabled = extent(model.range) === range.value;
    reviewCells.title = `Review selected cells ${extent(model.range)}`;
    paint();
    const limit = !original && model.sheet.charts.length >= 12;
    const clean = original && JSON.stringify(original) === JSON.stringify(chart);
    remove.hidden = !original;
    revert.hidden = !original || clean;
    save.textContent = original ? "Update Chart" : "Save Chart";
    save.disabled = !!clean || !spec || limit;
    reviewChart.disabled = !spec;
    status.textContent = limit ? "12 charts saved. Delete one to add another." : detail(clean);
  }
  function detail(clean) {
    const source = model.sheet.meta?.source?.id;
    if (source === "hours") return `${clean ? "Saved" : "Preview"} · UTC import ends with a partial hour`;
    if (saved.chart.type === "donut" && source === "budgets")
      return "Shares of plotted values only. Task subtrees can overlap.";
    if (clean) return "Saved · Choose a point to find its cell";
    if (saved.follow) return "Preview follows your grid selection";
    return `Preview · linked to ${extent(saved.chart.range)}`;
  }
  function show(requested) {
    if (requested) load("");
    proof?.remove();
    proof = null;
    designer.hidden = false;
    frame.scrollTop = 0;
  }
  function review(asChart = false) {
    if (!model || (asChart && !spec)) return;
    let text;
    try {
      text = asChart ? snapshot(model, saved.chart, spec) : snapshot(model);
    } catch (e) {
      actions.notice(e.message);
      return;
    }
    show();
    proof = reviewPanel(api, text, () => show());
    designer.hidden = true;
    frame.append(proof);
    proof.querySelector("select").focus();
  }
  function update(next) {
    if (!next.ready) return;
    const prior = model;
    model = next;
    if (saved.sheet !== model.sheet.id) {
      show();
      load(model.sheet.charts[0]?.id);
      return;
    }
    const live = model.sheet.charts.find((c) => c.id === saved.chart.id);
    if (prior && live !== original) {
      load(live?.id);
      return;
    }
    original = live;
    if (!prior || prior.sheet.charts !== model.sheet.charts) picker(library, model.sheet.charts, saved.chart.id);
    refresh(prior);
  }
  function refresh(prior) {
    const moved = !prior || extent(prior.range) !== extent(model.range);
    if (moved && saved.follow) Object.assign(saved.chart, infer(model, model.range));
    if (moved || prior.sheet !== model.sheet || prior.expanded !== model.expanded || prior.stacked !== model.stacked)
      render();
  }
  return {
    update,
    show,
    review,
    destroy() {
      plot.destroy();
      frame.remove();
    },
  };
}
