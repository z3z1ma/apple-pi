import { el, button } from "./panes.js";

// Paint whole lines without inserting markup into the source or a DOM node
// per line. Offsets are relative to the original text, even across find hits.
const height = 19,
  inset = 8;
function band({ startLine, endLine }, color) {
  return `linear-gradient(${color}, ${color}) 0 ${inset + height * (startLine - 1)}px / 100% ${height * (endLine - startLine + 1)}px no-repeat`;
}
function paint({ body, gutter }, notes, range) {
  body.parentElement.classList.toggle("private-surface", notes.length > 0);
  const saved = notes.map((n) => band(n, "#ffe9a6"));
  const active = range ? [band(range, "#cce6ff")] : [];
  body.style.background = [...active, ...saved].join(",");
  gutter.style.background = [...active, ...saved, "#f1f3f6"].join(",");
}
function nativeRange(body) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer)) return;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(body);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().split("\n").length;
  return [start, start + range.toString().replace(/\n$/, "").split("\n").length - 1];
}
function bindGutter({ paper, gutter, body }, n, choose) {
  gutter.title = "Click a line · Shift-click or drag for a range";
  function at(e) {
    const y = e.clientY - gutter.getBoundingClientRect().top - inset;
    return Math.max(1, Math.min(n, 1 + Math.floor(y / height)));
  }
  gutter.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    gutter.setPointerCapture(e.pointerId);
    choose(at(e), e.shiftKey);
    gutter.onpointermove = (event) => {
      if (event.pointerId !== e.pointerId) return;
      const rect = paper.getBoundingClientRect();
      if (event.clientY < rect.top) paper.scrollTop -= height;
      if (event.clientY > rect.bottom) paper.scrollTop += height;
      choose(at(event), true);
    };
    gutter.onlostpointercapture = () => {
      gutter.onpointermove = null;
    };
  };
  paper.onpointerup = paper.onkeyup = () => {
    const selected = nativeRange(body);
    if (!selected) return;
    choose(selected[0], false);
    choose(selected[1], true);
  };
}
export function label({ startLine, endLine }) {
  return startLine === endLine ? String(startLine) : `${startLine}–${endLine}`;
}
function reason(item, count, existing) {
  if (existing) return "Edit this annotation";
  if (!item) return "Select text or click line numbers";
  if (item.text.length > 4000) return "Select up to 4,000 characters";
  if (!item.text.trim()) return "Include a non-blank line";
  if (count >= 24) return "Remove a mark first · 24 maximum";
  return "Save these lines privately";
}
function parse(value, n) {
  const match = /^\s*(\d+)(?:\s*[-–:]\s*(\d+))?\s*$/.exec(value);
  if (!match) return;
  const a = Number(match[1]),
    b = Number(match[2] ?? a);
  if (a >= 1 && b >= 1 && a <= n && b <= n) return [a, b];
}
export function lines(view, card, memory, ctx) {
  const { paper, body } = view;
  const source = body.textContent.split("\n");
  const notes = ctx.marks.filter((note) => note.card.ref === card.ref);
  const row = el("div", "fi-lines"),
    location = el("input", ""),
    hint = el("span", "");
  location.type = "text";
  location.setAttribute("aria-label", "Line or range");
  location.title = "Enter line or range, e.g. 1–5";
  location.placeholder = "Line…";
  location.maxLength = 17;
  hint.role = "status";
  let item, existing;
  const add = button("+ Mark", () => ctx.annotate(existing ?? item), "fi-primary");
  const clear = button("×", () => {
    anchor = null;
    memory.range = null;
    sync();
  });
  clear.setAttribute("aria-label", "Clear line selection");
  clear.title = "Clear line selection";
  const go = button("Go", jump);
  row.append(location, go, hint, clear, add);
  function sync() {
    hint.classList.remove("fi-mismatch");
    const range = memory.range;
    item = range && { card, ...range, text: source.slice(range.startLine - 1, range.endLine).join("\n") };
    existing = range && notes.find((note) => note.startLine === range.startLine && note.endLine === range.endLine);
    location.value = range ? label(range) : "";
    clear.hidden = !range;
    add.textContent = existing ? "Edit mark" : "+ Mark";
    add.disabled = !existing && (!item || !item.text.trim() || item.text.length > 4000 || ctx.marks.length >= 24);
    add.title = hint.title = hint.textContent = reason(item, ctx.marks.length, existing);
    paint(view, notes, range);
  }
  let anchor = memory.range?.startLine;
  function choose(line, extend) {
    if (!extend || !anchor) anchor = line;
    memory.range = { startLine: Math.min(line, anchor), endLine: Math.max(line, anchor) };
    sync();
  }
  function jump() {
    const pair = parse(location.value, source.length);
    if (!pair) {
      anchor = null;
      memory.range = null;
      sync();
      hint.textContent = `Enter 1–${source.length}`;
      location.focus();
      return;
    }
    anchor = pair[0];
    choose(pair[1], true);
    paper.scrollTop = inset + height * (memory.range.startLine - 1) - paper.clientHeight / 3;
    paper.scrollLeft = 0;
  }
  location.onfocus = () => location.select();
  location.oninput = () => {
    add.disabled = true;
    hint.classList.remove("fi-mismatch");
    hint.textContent = "Press Return to select";
  };
  location.onkeydown = (e) => {
    if (e.key === "Enter") jump();
    else if (e.key === "Escape") sync();
  };
  bindGutter(view, source.length, choose);
  sync();
  return {
    row,
    restore() {
      if (!memory.jump) return;
      const request = memory.jump;
      delete memory.jump;
      if (
        request.sourceLine !== undefined &&
        (/\r(?!\n)/.test(card.body) || source[request.startLine - 1] !== request.sourceLine)
      ) {
        anchor = null;
        memory.range = null;
        sync();
        hint.title = hint.textContent = `Line ${request.startLine} not verified · no jump`;
        hint.classList.add("fi-mismatch");
        return;
      }
      location.value = label(request);
      jump();
    },
  };
}
