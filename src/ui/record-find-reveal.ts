import { recordedCommandNames } from "../core/operation-names.ts";
import type { RecordHit, TextHit } from "./record-find-model.ts";

// The reader can finish fetching an older entry after Find has already closed.
// Don't let a late placement reopen a disclosure or restore a discarded highlight.
let current: TextHit | null = null;
let frame = 0;
let release: (() => void) | undefined;
export function markCurrent(hit: TextHit | null) {
  release?.();
  current = hit;
  cancelAnimationFrame(frame);
  CSS.highlights?.delete("record-match");
}

function openCommand(article: HTMLElement, index: number) {
  const call = article.querySelectorAll<HTMLElement>(
    recordedCommandNames.map((name) => `.tool-call[data-tool="${name}"]`).join(","),
  )[index];
  // The disclosure owns its state in BashCall. Never activate arbitrary matched markup.
  call?.querySelector<HTMLButtonElement>(':scope > .tool-line > button.call-open[aria-expanded="false"]')?.click();
  return call;
}

function outputLine(article: HTMLElement, hit: TextHit) {
  const stream = hit.field === "stdout" || hit.field === "stderr" ? hit.field : "";
  return article.querySelector<HTMLElement>(
    `pre[data-entry="${CSS.escape(hit.entry)}"][data-stream="${stream}"]:not(.measure) .ln[data-n="${hit.line}"]`,
  );
}

function matchRoots(article: HTMLElement, hit: TextHit, command: HTMLElement | undefined) {
  if (command) return [command.querySelector<HTMLElement>(".cmd-box")];
  if (hit.role === "toolResult") return [outputLine(article, hit)];
  if (hit.field === "thinking") return [...article.querySelectorAll<HTMLElement>("details.thinking .prose")];
  if (hit.field === "text" || hit.field === "content")
    return [...article.querySelectorAll<HTMLElement>(".said"), article];
  return [article];
}

// Map a literal occurrence back to its rendered text nodes. Links, emphasis and
// syntax highlighting can split a single phrase across several inline elements.
function textMatch(element: HTMLElement, matched: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: { node: Node; offset: number }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(".mg, .entry-actions, summary, button, .measure, details:not([open])")) continue;
    nodes.push({ node, offset: text.length });
    text += node.textContent;
  }
  const at = text.indexOf(matched);
  if (at < 0) return;
  const end = at + matched.length;
  const first = nodes.findLast(({ offset }) => offset <= at);
  const last = nodes.findLast(({ offset }) => offset < end);
  if (!first || !last) return;
  const range = document.createRange();
  range.setStart(first.node, at - first.offset);
  range.setEnd(last.node, end - last.offset);
  return range.getClientRects().length ? range : undefined;
}

function showRange(article: HTMLElement, range: Range) {
  if (CSS.highlights && typeof Highlight !== "undefined") CSS.highlights.set("record-match", new Highlight(range));
  const pre = range.startContainer.parentElement?.closest("pre");
  if (pre) scrollMatch(pre, range);
  const log = article.closest<HTMLElement>(".log");
  if (!log) return;
  scrollMatch(log, range);
  const inner = article.closest<HTMLElement>(".log-in");
  if (!inner) return;
  // Near a page boundary the reader prepends another window and regroups
  // calls. Native scroll anchoring may track a different row. Keep this exact
  // phrase in sight through that layout only, never against a reader gesture.
  release?.();
  const input = new AbortController();
  let afterLayout = 0;
  const observer = new ResizeObserver(() => {
    if (!article.isConnected || !article.matches(".highlight") || !range.getClientRects().length) return stop();
    // Width changes also trigger the reader's ordinary row restoration.
    // Resolve the phrase after that restoration, not before it.
    cancelAnimationFrame(afterLayout);
    afterLayout = requestAnimationFrame(() => {
      if (article.isConnected && article.matches(".highlight")) scrollMatch(log, range);
    });
  });
  const timer = setTimeout(() => observer.unobserve(inner), 1200);
  function stop() {
    cancelAnimationFrame(afterLayout);
    clearTimeout(timer);
    observer.disconnect();
    input.abort();
    if (release === stop) release = undefined;
  }
  release = stop;
  for (const event of ["pointerdown", "wheel", "touchstart", "keydown"]) {
    window.addEventListener(event, stop, { capture: true, passive: true, signal: input.signal });
  }
  observer.observe(inner);
  observer.observe(log);
}

function scrollMatch(container: HTMLElement, range: Range) {
  const box = container.getBoundingClientRect();
  const match = range.getBoundingClientRect();
  if (match.top < box.top || match.bottom > box.bottom) container.scrollTop += match.top - box.top - box.height / 3;
  if (match.left < box.left || match.right > box.right) container.scrollLeft += match.left - box.left - box.width / 3;
}

export function revealHit(article: HTMLElement, hit: RecordHit) {
  if (!("field" in hit) || hit !== current) return;
  const command = hit.commandIndex == null ? undefined : openCommand(article, hit.commandIndex);
  const selector = hit.field === "thinking" ? "details.thinking" : "details.raw";
  for (const details of article.querySelectorAll<HTMLDetailsElement>(selector)) {
    if (details.textContent?.includes(hit.matched)) details.open = true;
  }
  // The reader first places the article. A picked output line or a command body
  // may mount on a later commit. Retry briefly without watching the entire log.
  let attempts = 0;
  const place = () => {
    if (!article.isConnected || current !== hit) return;
    for (const root of matchRoots(article, hit, command)) {
      const range = root && textMatch(root, hit.matched);
      if (range) return showRange(article, range);
    }
    if (++attempts < 4 && (command || hit.role === "toolResult")) frame = requestAnimationFrame(place);
  };
  frame = requestAnimationFrame(place);
}
