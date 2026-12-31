import "./bindery-press.css";
import { album } from "./workspace.js";
import { canOpen } from "./bindery-store.js";
import { palette, sheet } from "./bindery-press-art.js";
import { compose } from "./bindery-press-layout.js";

const frame = `
  <div class="bp-stage">
    <div class="bp-volume" tabindex="0" role="group" aria-label="Book. Turn pages with the arrow keys or swipe."></div>
  </div>
  <div class="bp-keys">
    <button type="button" class="bp-prev" aria-label="Previous page" title="Previous page · ←">‹</button>
    <span class="bp-folio" aria-live="polite"></span>
    <button type="button" class="bp-next" aria-label="Next page" title="Next page · →">›</button>
    <button type="button" class="bp-open">Source</button>
    <button type="button" class="bp-save" title="Print what’s open to Photos · This window only">Print to Photos</button>
  </div>
  <div role="status" class="bp-status"></div>`;

function render(leaf, facing) {
  const c = sheet();
  leaf.draw(c, facing);
  c.canvas.role = "img";
  c.canvas.setAttribute("aria-label", leaf.label);
  return c.canvas;
}
function copy(pages) {
  const c = sheet(pages.length * 720, 960);
  pages.forEach((p, i) => c.drawImage(p, 720 * i, 0));
  return c.canvas;
}

// The destination spread is always complete underneath. Interrupting the
// turn (resize, repeated keys, new book) simply discards the moving sheet.
function flip(volume, old, pages, delta) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (old.length !== 2 || pages.length !== 2) {
    volume.animate(
      [
        { opacity: 0.45, transform: `rotateY(${delta * 16}deg)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: 245, easing: "ease-out" },
    );
    return;
  }
  const overlay = document.createElement("div");
  overlay.className = "bp-flip";
  overlay.setAttribute("aria-hidden", "true");
  const from = delta > 0 ? 1 : 0,
    to = 1 - from;
  overlay.append(old[to], old[from], copy([pages[to]]));
  volume.append(overlay);
  const [still, front, back] = overlay.children;
  still.style.left = `${to * 50}%`;
  const options = { duration: 510, easing: "cubic-bezier(.2,.54,.26,1)", fill: "forwards" };
  for (const face of [front, back]) {
    const side = face === front ? from : to;
    face.style.left = `${side * 50}%`;
    face.style.transformOrigin = side ? "left" : "right";
    const start = face === front ? 0 : 180 * delta;
    const motion = face.animate(
      [
        { transform: `rotateY(${start}deg)`, filter: "brightness(1)" },
        { transform: `rotateY(${start - 90 * delta}deg)`, filter: "brightness(.73)" },
        { transform: `rotateY(${start - 180 * delta}deg)`, filter: "brightness(1)" },
      ],
      options,
    );
    if (face === back) motion.onfinish = () => overlay.remove();
  }
}
function gestures(node, turn) {
  let start;
  node.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return;
    node.setPointerCapture(e.pointerId);
    start = e;
  };
  node.onlostpointercapture = () => {
    start = null;
  };
  node.onpointerup = (e) => {
    if (!start || e.pointerId !== start.pointerId) return;
    const dx = e.clientX - start.clientX;
    const dy = e.clientY - start.clientY;
    start = null;
    if (Math.abs(dy) > Math.abs(dx) + 8) return;
    const box = node.getBoundingClientRect();
    const right = node.classList.contains("bp-cover") || e.clientX > box.left + box.width / 2;
    turn(Math.abs(dx) > 18 ? -Math.sign(dx) : right ? 1 : -1);
  };
}

export function press(root, { onTurn, onOpen, getReduced } = {}) {
  const reader = document.createElement("div");
  reader.className = "bp-reader";
  reader.innerHTML = frame;
  root.replaceChildren(reader);
  const find = (cls) => reader.querySelector(`.bp-${cls}`);
  const stage = find("stage"),
    volume = find("volume"),
    prev = find("prev"),
    next = find("next"),
    source = find("open"),
    status = find("status");
  let book, chapter, leaves, first, pages, timer;
  const sides = () => (chapter && stage.clientWidth >= 636 ? 2 : 1);
  function size() {
    const n = pages.length;
    // In short windows keep the type readable and scroll the book, not the controls.
    stage.classList.toggle("bp-low", stage.clientHeight < 452);
    const width = Math.min(stage.clientWidth - 36, Math.max(408, stage.clientHeight - 44) * 0.75 * n, 720 * n);
    volume.style.width = `${Math.max(1, width)}px`;
    volume.style.aspectRatio = `${n * 3} / 4`;
  }
  function draw(delta = 0) {
    const old = pages ?? [];
    const count = sides();
    pages = leaves.slice(first, first + count).map((leaf) => render(leaf, count === 2));
    for (const motion of volume.getAnimations()) motion.cancel();
    volume.replaceChildren(...pages);
    volume.style.setProperty("--cloth", palette(book)[0]);
    volume.classList.toggle("bp-cover", !chapter);
    size();
    stage.scrollTop = 0;
    if (delta && !getReduced?.()) flip(volume, old, pages, delta);
    updateKeys();
  }
  function updateKeys() {
    const active = document.activeElement;
    prev.disabled = !chapter;
    next.disabled = chapter === book.pages.length && first + pages.length >= leaves.length;
    const n = pages.length === 2 ? `${first + 1}–${first + 2}` : first + 1;
    find("folio").textContent = chapter ? `Ch. ${chapter} · ${n}/${leaves.length}` : "Cover";
    updateSource();
    if (reader.contains(active) && active.disabled) volume.focus({ preventScroll: true });
  }
  function updateSource() {
    const page = book.pages[chapter - 1];
    source.disabled = !(onOpen && page?.ref && !page.local && canOpen(page.ref));
    source.title = source.disabled ? "No linked source for this chapter" : page.ref;
    status.textContent = "";
  }
  function show(nextBook, index = 0, { writing = false } = {}) {
    book = nextBook;
    chapter = Math.max(0, Math.min(index, book.pages.length));
    leaves = compose(book, chapter);
    first = writing && chapter && sides() === 1 ? 1 : 0;
    draw();
  }
  function turn(direction) {
    const delta = Math.sign(direction);
    if (!book || !delta || (delta > 0 ? next : prev).disabled) return;
    first += delta * sides();
    const changed = first < 0 || first >= leaves.length;
    if (changed) {
      chapter += delta;
      leaves = compose(book, chapter);
      first = delta > 0 ? 0 : leaves.length - sides();
    }
    draw(delta);
    if (changed) onTurn?.(chapter);
  }
  function notify(text) {
    status.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => {
      status.textContent = "";
    }, 3500);
  }
  function print() {
    if (!pages) return;
    if (album.length >= 24) return notify("Photos full · Empty Trash in Photos");
    const name = book.title.trim() || "Untitled";
    const title = `${name} · ${find("folio").textContent}`;
    album.unshift({ canvas: copy(pages), title, date: new Date(), deleted: false });
    document.dispatchEvent(new CustomEvent("shoeboxchange"));
    notify("Printed to Photos · This window only");
  }
  const observer = new ResizeObserver(() => {
    if (!pages || !stage.clientWidth) return;
    if (sides() === pages.length) return size();
    first -= first % sides();
    draw();
  });
  observer.observe(stage);
  gestures(volume, turn);
  reader.onkeydown = (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    e.stopPropagation();
    turn(e.key === "ArrowRight" ? 1 : -1);
  };
  prev.onclick = () => turn(-1);
  next.onclick = () => turn(1);
  source.onclick = () => {
    const page = book.pages[chapter - 1];
    if (page?.ref && !page.local && canOpen(page.ref)) onOpen?.(page.ref);
  };
  find("save").onclick = print;
  function destroy() {
    observer.disconnect();
    clearTimeout(timer);
    reader.remove();
  }
  return { show, turn, print, destroy };
}
