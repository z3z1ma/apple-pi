import "./chalk-tour.css";
import { node, button, primary } from "./chalk-view.js";
import { itinerary, excerpt } from "./chalk-tour-route.js";
import { projection } from "./chalk-tour-stage.js";

const number = (i) => String(i).padStart(2, "0");
const verbs = { supports: "supports", disputes: "disputes", related: "relates to" };
function title(card) {
  return card.source?.title || card.text || "Untitled card";
}
function passage(card) {
  const article = node("article", "passage"),
    s = card.source;
  article.style.setProperty("--tint", card.color);
  article.append(node("small", "byline", s?.kind || "Note"));
  if (s) {
    article.append(node("h3", null, s.title));
    const details = node("details");
    details.append(node("summary", null, s.local ? "Local reference" : "Reference"), node("code", null, s.ref));
    article.append(details);
  }
  if (card.text) article.append(node("p", null, card.text));
  return article;
}
function read(stop) {
  const box = node("div", "reading-stop");
  box.append(passage(stop.from));
  if (!stop.link) return box;
  const { relation, text } = stop.link;
  const bridge = node("div", "bridge");
  bridge.dataset.verb = relation;
  bridge.append(node("strong", null, `↓  ${verbs[relation]}`));
  if (text) bridge.append(node("p", null, text));
  box.append(bridge, passage(stop.to));
  return box;
}
function directory(stops, go) {
  const list = node("nav", "route");
  list.setAttribute("aria-label", "Tour stops");
  list.append(node("h2", null, stops.length ? "Route" : "Drawing"));
  list.append(
    node(
      "p",
      null,
      stops.length
        ? "Follow the arrows, or choose any stop."
        : "Ink is shown together. Connect cards to walk through an argument.",
    ),
  );
  stops.forEach(({ from, link, to }, i) => {
    const row = node("button", "waypoint");
    row.type = "button";
    row.style.setProperty("--tint", from.color);
    const words = node("span");
    words.append(node("span", null, title(from)));
    if (link) {
      const verb = node("small", "verb", `↓ ${verbs[link.relation]}`);
      verb.dataset.verb = link.relation;
      words.append(verb, node("span", null, title(to)));
    }
    row.append(node("b", null, number(i + 1)), words);
    row.onclick = () => go(i + 1);
    list.append(row);
  });
  return list;
}
function stepper(dialog, go, count) {
  const row = node("footer", "walk-controls");
  const route = button("Route", () => go(0), "grid"),
    previous = button("Previous stop", () => go(index - 1), "back", true),
    next = primary(button("Next stop", () => go(index + 1), "next", true)),
    meter = node("span", "walk-count"),
    progress = node("i", "walk-line");
  meter.setAttribute("role", "status");
  let index = 0;
  row.append(route, previous, meter, next, progress, node("span", "walk-hint", "← → Step  ·  Home for route"));
  row.hidden = !count;
  dialog.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const steps = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: count,
      PageDown: index + 1,
      PageUp: index - 1,
    };
    if (!Object.hasOwn(steps, e.key)) return;
    e.preventDefault();
    go(steps[e.key]);
  };
  function update(n) {
    index = n;
    route.setAttribute("aria-pressed", String(!n));
    previous.disabled = !n;
    next.disabled = n === count;
    meter.textContent = n ? `${number(n)} / ${number(count)}` : `${count} ${count === 1 ? "stop" : "stops"}`;
    progress.style.transform = `scaleX(${n / (count || 1)})`;
  }
  return { row, update };
}
function header(snapshot, dialog, canFilter, toggle) {
  const head = node("header", "walk-head");
  const revision = snapshot.dirty || !snapshot.revision ? "Draft" : `r${snapshot.revision}`;
  const source = node("small", "walk-version", `Snapshot · ${revision}`);
  head.append(node("h2", null, "Board tour"), source);
  const scope = button("Show all", () => toggle(), "select");
  if (canFilter) head.append(scope);
  head.append(button("End tour", () => dialog.close(), "close"));
  return { head, scope };
}
function tour(ctx, snapshot, selection) {
  const dialog = node("dialog", "tour"),
    stage = node("div", "screen"),
    side = node("aside", "transcript"),
    reader = node("div", "reader"),
    tools = node("div", "walk-tools");
  dialog.setAttribute("aria-label", "Whiteboard tour");
  stage.tabIndex = 0;
  stage.setAttribute("aria-label", "Select a card or arrow. Use left and right arrow keys to move between stops.");
  const partial = excerpt(snapshot.items, selection);
  const canFilter = partial.length > 0 && partial.length < snapshot.items.length;
  const { head, scope } = header(snapshot, dialog, canFilter, () => load(!filtered));
  const projectionView = projection(
    stage,
    () => ctx.api.getReduced() || matchMedia("(prefers-reduced-motion: reduce)").matches,
    jump,
  );
  let filtered, items, stops, controls, index;
  side.append(reader, tools);
  dialog.append(head, stage, side);
  ctx.root.append(dialog);
  dialog.onclose = () => {
    projectionView.dispose();
    dialog.remove();
  };
  function locate(stop) {
    const target = [stop.from, stop.link, stop.to].filter(Boolean);
    const live = new Map(ctx.store.items.map((i) => [i.id, i]));
    if (target.some((i) => JSON.stringify(live.get(i.id)) !== JSON.stringify(i))) {
      tools.replaceChildren(node("span", null, "This stop changed. End the tour to see the new board."));
      return;
    }
    dialog.close();
    ctx.locate(target.map((i) => i.id));
  }
  function showActions(stop) {
    tools.hidden = !stop;
    tools.replaceChildren();
    if (!stop) return;
    tools.append(
      button("On board", () => locate(stop), "fit"),
      button("Ask…", () => ctx.ask([stop.link || stop.from], snapshot), "ask"),
    );
  }
  function jump(id) {
    // Repeated taps cycle through all incident edges of the same card.
    for (let offset = 0; offset < stops.length; offset++) {
      const i = (index + offset) % stops.length;
      const { from, to, link } = stops[i];
      if (from.id === id || to?.id === id || link?.id === id) return go(i + 1);
    }
  }
  function go(n) {
    if (n < 0 || n > stops.length) return;
    index = n;
    const stop = stops[n - 1];
    projectionView.show(items, stop);
    controls.update(n);
    reader.replaceChildren(stop ? read(stop) : directory(stops, go));
    reader.scrollTop = 0;
    showActions(stop);
    if (!dialog.contains(document.activeElement)) stage.focus({ preventScroll: true });
  }
  function load(subset) {
    filtered = subset;
    items = subset ? partial : snapshot.items;
    stops = itinerary(items);
    scope.querySelector("span").textContent = subset ? "Show all" : "Selection only";
    scope.title = subset ? "Show entire board" : "Show selection only";
    scope.setAttribute("aria-label", scope.title);
    controls?.row.remove();
    controls = stepper(dialog, go, stops.length);
    dialog.append(controls.row);
    go(stops.length === 1 ? 1 : 0);
  }
  dialog.showModal();
  load(canFilter);
  stage.focus({ preventScroll: true });
}
export function tourPanel(ctx) {
  return () => {
    const { items, revision, dirty } = ctx.store;
    if (!items.length) return ctx.notice("Add a note or sketch to start a tour.");
    tour(ctx, { items, revision, dirty }, ctx.selection());
  };
}
