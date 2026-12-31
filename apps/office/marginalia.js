// Keep anchors in the source, not a particular React tree. All offsets are
// UTF-16, like DOM ranges and JS string slices. Never rewrite mounted nodes.
const prose = "p,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,em,strong,del,code,pre,span,a,table,thead,tbody,tr,th,td";
function readable(node, page) {
  for (let el = node.parentElement; el !== page; el = el.parentElement) {
    if (
      !el.matches(prose) ||
      el.matches("[hidden],[aria-hidden=true],.ref,.md-addr,.md-language,.md-img,.refs,.footnotes")
    )
      return false;
  }
  return true;
}

// Each printed run must fit at the SAME source position reading from
// either end. This distinguishes repeated prose without counting hidden URLs,
// generated labels or output of inline views as manuscript text.
function align(runs, body) {
  let left = 0;
  for (const run of runs) {
    run.source = body.indexOf(run.text, left);
    if (run.source >= 0) left = run.source + run.text.length;
  }
  let right = body.length;
  for (let i = runs.length - 1; i >= 0; --i) {
    const run = runs[i];
    const limit = right - run.text.length;
    const at = limit < 0 ? -1 : body.lastIndexOf(run.text, limit);
    if (at !== run.source) run.source = -1;
    if (at >= 0) right = at;
  }
  return runs.filter((run) => run.source >= 0);
}

function printedRuns(node, offset, runs) {
  for (const line of node.data.matchAll(/[^\r\n]+/g)) {
    const text = line[0].trim();
    if (!text) continue;
    const skip = line.index + line[0].indexOf(text);
    runs.push({ node, text, offset: offset + skip, skip });
  }
}

function manuscript(root, body) {
  const selector = ".md.view-md";
  const page = root.matches(selector) ? root : (root.querySelector(selector) ?? root);
  const printed = page.textContent;
  const plain = !page.matches(selector) && printed === body;
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const runs = [];
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.data;
    if (plain) runs.push({ node, text, offset, source: offset, skip: 0 });
    else if (readable(node, page)) printedRuns(node, offset, runs);
    offset += text.length;
  }
  return { page, printed, body, runs: plain ? runs : align(runs, body) };
}

// Project either way, requiring both endpoints and every intervening run.
// Formatting delimiters are part of an exact source quote. Don't silently
// carry hidden comments, URLs or a skipped live view along in a selection.
function passage({ runs, body, printed }, coord, start, end) {
  const first = runs.findIndex((r) => r[coord] <= start && start < r[coord] + r.text.length);
  if (first < 0) return null;
  const a = runs[first];
  for (let i = first; i < runs.length; i++) {
    const b = runs[i];
    if (end <= b[coord]) return null;
    if (end <= b[coord] + b.text.length) return { a, b, from: start - a[coord], to: end - b[coord] };
    const next = runs[i + 1];
    if (!next) return null;
    const gap = body.slice(b.source + b.text.length, next.source);
    if (/[^\s*_~`#>|.-]/.test(gap) || /\S/.test(printed.slice(b.offset + b.text.length, next.offset))) return null;
  }
  return null;
}

export function captureQuote(root, body, selection = window.getSelection()) {
  if (selection?.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const book = manuscript(root, body);
  if (!book.page.contains(range.commonAncestorContainer)) return null;
  const before = document.createRange();
  before.selectNodeContents(book.page);
  before.setEnd(range.startContainer, range.startOffset);
  const text = range.toString();
  const value = text.trim();
  if (!value) return null;
  const pos = before.toString().length + text.indexOf(value);
  const hit = passage(book, "offset", pos, pos + value.length);
  if (!hit) return null;
  const start = hit.a.source + hit.from;
  const end = hit.b.source + hit.to;
  return {
    quote: body.slice(start, end),
    start,
    prefix: body.slice(Math.max(0, start - 40), start).replace(/^[\uDC00-\uDFFF]/, ""),
    suffix: body.slice(end, end + 40).replace(/[\uD800-\uDBFF]$/, ""),
  };
}

function repeated(body, quote, start, prefix = "", suffix = "") {
  const context = prefix + quote + suffix;
  const at = body.indexOf(context);
  if (at >= 0 && at === body.lastIndexOf(context)) return at + prefix.length;
  if (Number.isInteger(start) && start >= prefix.length && body.startsWith(context, start - prefix.length))
    return start;
  return "Several passages match. Select the intended one again.";
}

function position(body, { quote, start, prefix, suffix }) {
  if (typeof quote !== "string" || !quote.trim()) return "No passage was saved.";
  const first = body.indexOf(quote);
  if (first < 0) return "This passage isn’t in the current text.";
  if (first === body.lastIndexOf(quote)) return first;
  return repeated(body, quote, start, prefix, suffix);
}

function locate(book, note) {
  const start = position(book.body, note);
  if (typeof start === "string") return { range: null, reason: start };
  const hit = passage(book, "source", start, start + note.quote.length);
  if (!hit) return { range: null, reason: "Switch to source text to find this passage exactly." };
  const range = document.createRange();
  range.setStart(hit.a.node, hit.a.skip + hit.from);
  range.setEnd(hit.b.node, hit.b.skip + hit.to);
  return { range };
}

export function locateQuote(root, note, body) {
  return locate(manuscript(root, body), note);
}

function highlights() {
  if (!CSS.highlights || !window.Highlight?.prototype.delete) return null;
  const name = "marginalia";
  if (!CSS.highlights.has(name)) CSS.highlights.set(name, new Highlight());
  return CSS.highlights.get(name);
}

export function renderQuotes(root, notes, body, onClick) {
  if (!notes.length) return { unresolved: [], destroy() {} };
  const book = manuscript(root, body);
  const ink = highlights();
  const unresolved = [],
    marks = [];
  for (const note of notes) {
    const { range, reason } = locate(book, note);
    if (!range) unresolved.push({ note, reason });
    else {
      marks.push({ range, note });
      ink?.add(range);
    }
  }
  function click({ clientX: x, clientY: y, target }) {
    if (!window.getSelection()?.isCollapsed || target.closest("button,a,input")) return;
    for (const { range, note } of marks) {
      const inside = Array.from(range.getClientRects()).some(
        (r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom,
      );
      if (inside) return onClick(note);
    }
  }
  if (onClick && ink) root.addEventListener("click", click);
  return {
    unresolved,
    destroy() {
      root.removeEventListener("click", click);
      for (const { range } of marks) ink?.delete(range);
      if (ink?.size === 0 && CSS.highlights.get("marginalia") === ink) CSS.highlights.delete("marginalia");
    },
  };
}
