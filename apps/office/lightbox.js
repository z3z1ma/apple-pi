import "./lightbox.css";
import { el, button } from "./panes.js";
import { theatre } from "./lightbox-stage.js";
import { library, refreshLocal, studies } from "./lightbox-sources.js";
import { notebook } from "./lightbox-review.js";

const markup = `
  <header class="lx-bar">
    <div class="lx-brand"><i></i>Lightbox <small>Gallery</small></div>
    <div class="lx-modes" role="group" aria-label="Compare">
      <button data-lens="Pair"><i></i>Pair</button>
      <button data-lens="Wipe"><i></i>Wipe</button>
      <button data-lens="Overlay"><i></i>Overlay</button>
    </div>
    <div class="lx-tools">
      <button class="lx-mark" title="Mark a point on an image" aria-pressed="false"><i></i>Mark</button>
      <button class="lx-review" title="Notes, source details and message draft">Review <b>0</b></button>
      <button class="lx-close" aria-label="Close lightbox" title="Close · Esc">×</button>
    </div>
  </header>
  <div class="lx-heads">
    <button class="lx-caption"><b>A</b><span></span><small></small></button>
    <button class="lx-swap" title="Swap sides" aria-label="Swap sides">⇄</button>
    <button class="lx-caption"><b>B</b><span></span><small></small></button>
  </div>
  <div class="lx-field">
    <div class="lx-handle" aria-hidden="true"><i>↔</i></div>
  </div>
  <div class="lx-meter">
    <div class="lx-readout"></div>
    <div class="lx-blend" hidden><input class="lx-mix" type="range" min="0" max="100"/><span class="lx-ratio"></span></div>
    <div class="lx-zoom"><button class="lx-out" aria-label="Zoom out">−</button><span class="lx-scale"></span><button class="lx-in" aria-label="Zoom in">+</button><button class="lx-fit" title="Reset zoom and position">Fit</button></div>
  </div>
  <footer class="lx-tray">
    <div class="lx-lab"><button class="lx-browse">+ Images</button><small>Load into <strong>A</strong></small></div>
    <div class="lx-roll"></div>
  </footer>
  <dialog class="lx-dialog" aria-labelledby="lx-title"></dialog>`;

function populate(roll, state, select) {
  const items = state.roll.map((p, i) => {
    const b = button("", () => select(p), "lx-slide");
    b.title = `${p.title} · ${p.detail}`;
    b.setAttribute("aria-label", b.title);
    const letter = ["A", "B"][state.pair.indexOf(p)];
    b.append(p.thumb.cloneNode(), el("small", "", letter || String(i + 1).padStart(2, "0")));
    if (letter) b.dataset.side = letter;
    if (p.notes.length) b.append(el("b", "", String(p.notes.length)));
    return b;
  });
  const offset = roll.scrollLeft;
  roll.replaceChildren(...items);
  roll.scrollLeft = offset;
}
function modal(dialog, title, subtitle) {
  if (dialog.open) dialog.close();
  const head = el("header", "");
  const text = el("h2", "", title);
  text.id = "lx-title";
  const close = button("×", () => dialog.close(), "lx-close");
  close.setAttribute("aria-label", "Close panel");
  head.append(el("small", "", subtitle), text, close);
  dialog.replaceChildren(head);
  dialog.showModal();
  dialog.scrollTop = 0;
  return dialog;
}
export function lightbox(root, api) {
  root.innerHTML = markup;
  const find = (name) => root.querySelector(`.lx-${name}`);
  const dialog = find("dialog"),
    roll = find("roll");
  const open = (title, subtitle) => modal(dialog, title, subtitle);
  const state = { roll: [], pair: [], slot: 0 };
  const captions = [...root.querySelectorAll(".lx-caption")];
  const stage = theatre(root, state, (plate, n) => book.edit(plate, n));
  const book = notebook(state, open, stage, update);
  function update() {
    captions.forEach((b, i) => {
      const p = state.pair[i];
      b.querySelector("span").textContent = p.title;
      b.querySelector("small").textContent = `${p.w} × ${p.h}`;
      b.title = `${i === state.slot ? "Replace" : "Select"} ${i ? "B" : "A"} · ${p.detail}`;
      b.setAttribute("aria-pressed", String(state.slot === i));
    });
    const target = state.slot ? "B" : "A";
    find("lab strong").textContent = target;
    find("browse").title = `Load image into ${target} · Workspace links, files and imports`;
    find("review b").textContent = state.pair[0].notes.length + state.pair[1].notes.length;
    populate(roll, state, select);
    stage.render();
  }
  function select(p) {
    if (dialog.open) dialog.close();
    if (state.pair.includes(p)) state.slot = state.pair.indexOf(p);
    else {
      state.pair[state.slot] = p;
      stage.reset();
    }
    update();
    const tile = roll.children[state.roll.indexOf(p)];
    tile.focus({ preventScroll: true });
    tile.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  find("browse").onclick = () => {
    const dest = state.slot ? "B" : "A";
    library(open(`Load image ${dest}`, "Gallery · Image library"), state, select);
  };
  captions.forEach(
    (b, i) =>
      (b.onclick = () => {
        if (state.slot === i) find("browse").click();
        else {
          state.slot = i;
          update();
        }
      }),
  );
  find("swap").onclick = () => {
    state.pair.reverse();
    update();
  };
  find("review").onclick = book.review;
  find("close").onclick = api.close;
  root.onkeydown = (e) => {
    if (e.key === "Escape" && !dialog.open && stage.escape()) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  function comparePhotos(a, b) {
    const first = state.roll.find((p) => p.photo === a);
    if (!first) return;
    const other = b && state.roll.find((p) => p.photo === b);
    const second = other && other !== first ? other : state.roll.find((p) => p.photo && p !== first);
    state.pair = [first, second ?? state.pair.find((p) => p !== first)];
    state.slot = 0;
    stage.mode("Pair");
    stage.reset();
  }
  return (on, a, b) => {
    root.hidden = !on;
    if (!on) {
      dialog.close();
      stage.escape();
      return;
    }
    if (!state.pair.length) {
      state.roll = studies();
      state.pair = state.roll.slice(0, 2);
      stage.mode(root.clientWidth < 640 ? "Wipe" : "Pair");
    }
    refreshLocal(state, api);
    if (a) comparePhotos(a, b);
    update();
  };
}
