import { el } from "./panes.js";
import { plate, stringArt } from "./threads-wall-layout.js";
import { camera } from "./threads-wall-camera.js";
import { placeSlip, ledger, welcome } from "./threads-wall-cards.js";
import "./threads-wall.css";

function keyboard(e, cam, page) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const controls = {
    ArrowLeft: () => cam.move(45, 0),
    ArrowRight: () => cam.move(-45, 0),
    ArrowUp: () => cam.move(0, 45),
    ArrowDown: () => cam.move(0, -45),
    "+": () => cam.zoom(1),
    "=": () => cam.zoom(1),
    "-": () => cam.zoom(-1),
    0: cam.fit,
    Home: cam.fit,
    PageDown: () => page(1),
    PageUp: () => page(-1),
  };
  if (!Object.hasOwn(controls, e.key)) return;
  e.preventDefault();
  controls[e.key]();
}
function sameBoard(model, old) {
  if (!old || model.card !== old.card || model.edges.length !== old.edges.length) return false;
  return model.edges.every((edge, i) => {
    const prior = old.edges[i];
    return (
      edge === prior ||
      (edge.kind === "private" && edge.id === prior.id && edge.label === prior.label && edge.card === prior.card)
    );
  });
}
function jumpTo(model, old) {
  if (!old || old.card?.ref !== model.card?.ref) return 0;
  const ids = new Set(old.edges.map((e) => e.id));
  return model.edges.findIndex((e) => e.kind === "private" && !ids.has(e.id));
}
function mark(panel, selected) {
  for (const slot of panel.querySelectorAll("[data-ref]")) {
    const read = slot.querySelector("button");
    if (selected === slot.dataset.ref) read.setAttribute("aria-current", "true");
    else read.removeAttribute("aria-current");
  }
}
export function threadsWall(root, a, api, state, actions) {
  const view = (state.wall ??= { index: 0 }),
    panel = el("div", "thw"),
    stage = el("div", "thw-stage"),
    scene = el("div", "thw-scene"),
    book = el("div", "thw-book"),
    bar = el("div", "thw-bar");
  bar.innerHTML = `<button type="button" title="Fit plate · 0" aria-label="Fit plate"></button><span class="thw-tip"><span class="thw-key">Recorded</span><span class="thw-key thw-private">Private</span><span>Drag to pan · Scroll to zoom</span></span><button type="button" title="Previous plate · Page Up" aria-label="Previous plate">‹</button><span role="status"></span><button type="button" title="Next plate · Page Down" aria-label="Next plate">›</button>`;
  const [indicator, tip, prev, count, next] = bar.children,
    cam = camera(stage, scene, indicator);
  stage.hidden = bar.hidden = book.hidden = true;
  stage.tabIndex = 0;
  stage.role = "group";
  stage.setAttribute(
    "aria-label",
    "Thread wall. Arrows to pan, plus and minus to zoom, zero to fit, Page Up and Down to change plates.",
  );
  stage.append(scene);
  panel.append(stage, bar, book);
  root.append(panel);
  let model, plan, guide;
  function paint(reset) {
    if (!model?.card || view.ledger || !stage.clientWidth || !stage.clientHeight) return;
    const hadFocus = scene.contains(document.activeElement);
    plan = plate(model, stage.clientWidth, stage.clientHeight, view.index);
    const { first, size, leaves, mid } = plan,
      total = model.edges.length;
    scene.replaceChildren();
    stringArt(scene, plan, model.card.ref);
    for (const n of [mid, ...leaves]) placeSlip(scene, n, model.card, actions, plan);
    count.textContent = total ? `Threads ${first + 1}–${first + leaves.length} of ${total}` : "No threads shown";
    tip.hidden = !total;
    prev.hidden = next.hidden = total <= size;
    prev.disabled = !first;
    next.disabled = first + size >= total;
    mark(scene, model.selected?.ref);
    cam.show(plan, reset);
    if (hadFocus) stage.focus({ preventScroll: true });
  }
  function page(delta) {
    if (!plan) return;
    const target = plan.first + delta * plan.size;
    if (target < 0 || target >= model.edges.length) return;
    view.index = target;
    paint(true);
    if (document.activeElement === document.body) stage.focus({ preventScroll: true });
  }
  function draw(reset) {
    const empty = !model.card;
    stage.hidden = bar.hidden = empty || !!view.ledger;
    book.hidden = empty || !view.ledger;
    if (empty) {
      plan = null;
      scene.replaceChildren();
      book.replaceChildren();
      guide ??= welcome(actions);
      panel.append(guide);
      return;
    }
    guide?.remove();
    if (view.ledger) {
      plan = null;
      scene.replaceChildren();
      book.replaceChildren(ledger(model, actions));
      mark(book, model.selected?.ref);
      if (reset) book.scrollTop = 0;
    } else {
      book.replaceChildren();
      paint(reset);
    }
  }
  function reveal(ref) {
    // A private annotation and a citation may point to the same record.
    // Keep the visible copy on screen rather than jumping to its twin.
    const visible = !view.ledger && plan?.leaves.find((n) => n.edge.card.ref === ref);
    const i = model.edges.findIndex((e) => (visible ? e.id === visible.edge.id : e.card.ref === ref));
    if (i >= 0) view.index = i;
    if (view.ledger) {
      book.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
    } else if (i >= 0 && !visible) paint(true);
  }
  function update(nextModel) {
    const old = model;
    model = nextModel;
    if (sameBoard(model, old)) {
      mark(panel, model.selected?.ref);
      if (old.selected?.ref !== model.selected?.ref) reveal(model.selected?.ref);
      return;
    }
    const fresh = jumpTo(model, old);
    if (fresh >= 0) {
      view.index = fresh;
      cam.fit();
    }
    draw(fresh >= 0);
  }
  indicator.onclick = cam.fit;
  prev.onclick = () => page(-1);
  next.onclick = () => page(1);
  stage.onkeydown = (e) => keyboard(e, cam, page);
  const observer = new ResizeObserver(() => paint());
  observer.observe(stage);
  return {
    update,
    zoom: cam.zoom,
    fit: cam.fit,
    ledger(show) {
      view.ledger = show;
      if (model) draw(false);
    },
    destroy() {
      observer.disconnect();
      panel.remove();
    },
  };
}
