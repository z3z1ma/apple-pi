import { cartesian, colors, html, ring } from "./tables-chart-draw.js";
import "./tables-chart.css";

function validate(spec, values) {
  if (!values.length || !spec.labels.length) return "Select some numeric cells to plot.";
  if (spec.type !== "donut") return "";
  if (spec.series.length !== 1) return "Choose one series for a ring chart.";
  if (values.some((v) => v < 0)) return "A ring chart cannot show negative values.";
  return values.some((v) => v > 0) ? "" : "A ring chart needs a positive value.";
}
function legends(spec) {
  const list = html("div", "tbc-keys");
  list.dataset.type = spec.type;
  spec.series.forEach(({ name }, i) => {
    const key = html("div", "tbc-key");
    key.style.setProperty("--tbc-color", colors[i]);
    key.title = name;
    key.append(html("bdi", "tbc-label", name));
    list.append(key);
  });
  return list;
}
function navigate(event, targets, index) {
  const step = {
    ArrowLeft: -1,
    ArrowUp: -1,
    ArrowDown: 1,
    ArrowRight: 1,
    Home: -index,
    End: targets.length - 1 - index,
  }[event.key];
  if (typeof step !== "number") return;
  event.preventDefault();
  event.stopPropagation();
  targets[Math.max(0, Math.min(targets.length - 1, index + step))].focus();
}
function points(panel, spec, onSelect, readout) {
  const targets = [],
    grouped = new Map();
  let hot, selected;
  function show(key) {
    if (hot === key) return;
    if (hot) for (const el of grouped.get(hot)) el.classList.remove("tbc-hot");
    hot = key;
    readout.hidden = !key;
    const center = panel.querySelector(".tbc-center");
    if (center) center.textContent = key?.dataset.share ?? center.dataset.rest;
    if (!key) return;
    for (const el of grouped.get(key)) el.classList.add("tbc-hot");
    const { row, series } = key.dataset;
    const title = spec.labels[row],
      name = spec.series[series].name,
      value = String(spec.series[series].values[row]);
    const text = html("bdi", "tbc-label", `${title} · ${name}`);
    readout.replaceChildren(text, html("strong", "", value));
    readout.style.setProperty("--tbc-color", colors[spec.type === "donut" ? row : series]);
  }
  function bind(el, row, series, key = el) {
    el.dataset.row = row;
    el.dataset.series = series;
    el.onpointerenter = () => show(key);
    el.onpointerleave = () => show(selected);
    el.onclick = () => {
      show(key);
      onSelect?.({ row, series });
    };
    if (el !== key) {
      grouped.get(key).push(el);
      el.setAttribute("aria-hidden", "true");
      return;
    }
    grouped.set(key, [el]);
    targets.push(el);
    el.setAttribute("role", onSelect ? "button" : "img");
    el.tabIndex = -1;
    el.setAttribute(
      "aria-description",
      onSelect ? "Arrow keys inspect values. Enter selects the source cell." : "Arrow keys inspect values.",
    );
    el.setAttribute(
      "aria-label",
      `${row + 1}. ${spec.labels[row]} · ${spec.series[series].name}: ${spec.series[series].values[row]} ${el.dataset.share ?? ""}`.trim(),
    );
    el.onfocus = () => {
      for (const node of targets) node.tabIndex = node === el ? 0 : -1;
      selected = key;
      show(key);
    };
    el.onblur = () => {
      selected = null;
      show(null);
    };
    el.onkeydown = (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        el.onclick();
        return;
      }
      navigate(e, targets, targets.indexOf(el));
    };
  }
  function finish(previous) {
    targets.sort((a, b) => a.dataset.row - b.dataset.row || a.dataset.series - b.dataset.series);
    if (!targets.length) return;
    targets[0].tabIndex = 0;
    if (previous)
      targets
        .find((e) => e.dataset.row === previous.row && e.dataset.series === previous.series)
        ?.focus({ preventScroll: true });
    panel.onpointerleave = () => show(selected);
  }
  return { bind, finish };
}
function heading(spec, panel) {
  const title = html("bdi", "tbc-label", spec.title);
  title.title = spec.title;
  const header = html("div", "tbc-heading");
  const readout = html("div", "tbc-readout");
  readout.hidden = true;
  header.append(title, readout);
  panel.append(header);
  return { header, readout };
}
function render(panel, spec, onSelect, previous) {
  panel.setAttribute("aria-label", `${spec.type} chart · ${spec.title}`);
  const values = spec.series.flatMap((s) => s.values).filter(Number.isFinite);
  const warning = validate(spec, values);
  const { header, readout } = heading(spec, panel);
  if (warning) {
    panel.append(html("div", "tbc-warning", warning));
    return;
  }
  const area = html("div", "tbc-area");
  panel.append(area, legends(spec));
  if (area.clientWidth < 130 || area.clientHeight < 109) {
    area.textContent = "Enlarge the chart to see the data.";
    return;
  }
  const { bind, finish } = points(panel, spec, onSelect, readout);
  const draw = spec.type === "donut" ? ring : cartesian;
  const scroll = draw(area, spec, bind, values);
  if (scroll.scrollWidth > scroll.clientWidth + 1) {
    header.insertBefore(html("span", "tbc-pan", "↔ Scroll"), readout);
  }
  scroll.scrollLeft = previous.left;
  scroll.scrollTop = previous.top;
  finish(previous.focus);
}
export function tablesChart(root, onSelect) {
  const panel = html("section", "tbc-panel");
  panel.setAttribute("aria-label", "Chart");
  root.replaceChildren(panel);
  let current,
    signature = "",
    size = "";
  function paint() {
    size = `${panel.clientWidth} ${panel.clientHeight}`;
    const focus = panel.contains(document.activeElement) ? document.activeElement.dataset : null;
    const scroll = panel.querySelector(".tbc-scroll,.tbc-slices");
    const previous = { focus, left: scroll?.scrollLeft ?? 0, top: scroll?.scrollTop ?? 0 };
    panel.replaceChildren();
    panel.onpointerleave = null;
    panel.setAttribute("aria-label", "Chart");
    if (!current || !panel.clientWidth || !panel.clientHeight) return;
    render(panel, current, onSelect, previous);
  }
  const resize = new ResizeObserver(() => {
    if (size !== `${panel.clientWidth} ${panel.clientHeight}`) paint();
  });
  resize.observe(panel);
  function update(spec) {
    const next = JSON.stringify(spec);
    if (next === signature && size === `${panel.clientWidth} ${panel.clientHeight}`) return;
    signature = next;
    current = spec;
    paint();
  }
  function destroy() {
    resize.disconnect();
    panel.remove();
    update(null);
  }
  return { update, destroy };
}
