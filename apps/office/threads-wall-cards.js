import { el, button } from "./panes.js";
import { threadsMark, threadsGuide } from "./threads-art.js";

function control(action, icon, text, label) {
  const b = button("", action, "thw-control");
  b.title = label;
  b.setAttribute("aria-label", label);
  b.append(threadsMark(icon, 16));
  if (text) b.append(el("span", "", text));
  return b;
}
function tools(actions, focus, c, neighbor, full = false) {
  const row = el("div", "thw-tools");
  if (neighbor) {
    row.append(control(() => actions.open(c.ref), "pull", "Pull", `Make ${c.ref} the focus and inspect its threads`));
    if (c.ref !== focus.ref)
      row.append(
        control(
          () => actions.connect(focus, c),
          "threads",
          full ? "Connect" : "",
          "Draw a private connection to " + c.ref,
        ),
      );
  } else row.append(control(() => actions.read(c.ref), "reader", "Read", "Read " + c.ref));
  row.append(control(() => actions.pin(c), "pin", full || !neighbor ? "Pin" : "", "Add to Case: " + c.ref));
  return row;
}
function source(e) {
  return [e.linkRef, e.by].filter(Boolean).join(" · ");
}
function relation(edge, focus) {
  if (!edge) return "Focus";
  const out = edge.from === focus.ref;
  if (edge.kind === "citation") return out ? "Focus cites" : "Cites focus";
  if (edge.kind === "revision") return out ? "Earlier version" : "Later version";
  if (edge.kind === "private") return out ? "Private · from focus" : "Private · to focus";
  return edge.label;
}
function description(e) {
  return [e.kind === "private" ? "Private connection" : "Recorded thread", e.label, `${e.from} → ${e.to}`, source(e)]
    .filter(Boolean)
    .join("\n");
}
function identify(slot, c, edge) {
  slot.dataset.ref = c.ref;
  if (edge?.kind === "private") slot.classList.add("thw-private");
  if (!edge) slot.classList.add("thw-focus");
}
function slip(c, edge, focus, actions) {
  const card = el("div", "thw-slip"),
    read = button("", () => actions.read(c.ref), "thw-read"),
    name = c.title || c.ref,
    eyebrow = el("span", "thw-eyebrow");
  identify(card, c, edge);
  read.title = [name, c.ref, edge && description(edge)].filter(Boolean).join("\n");
  read.setAttribute("aria-label", `Read ${read.title}`);
  eyebrow.append(threadsMark(c.kind, 18), el("bdi", "", relation(edge, focus)));
  read.append(eyebrow, el("bdi", "thw-name", name));
  if (!edge) read.append(el("bdi", "thw-body", c.body || c.subtitle));
  read.append(el("bdi", "thw-ref", c.ref));
  card.append(read, tools(actions, focus, c, !!edge));
  return card;
}
export function placeSlip(scene, n, focus, actions, plan) {
  const slot = el("div", "thw-slot"),
    c = n.edge?.card ?? focus;
  Object.assign(slot.style, {
    left: `${n.x - n.w / 2}px`,
    top: `${n.y - n.h / 2}px`,
    width: `${n.w}px`,
    height: `${n.h}px`,
  });
  const card = slip(c, n.edge, focus, actions);
  slot.append(card);
  const direction = (other) => {
    if (plan.vertical) return other.y > n.y ? "bottom" : "top";
    return other.x > n.x ? "right" : "left";
  };
  const sides = n.edge ? [direction(plan.mid)] : new Set(plan.leaves.map(direction));
  for (const side of sides) {
    const stud = el("span", "thw-stud");
    stud.dataset.side = side;
    slot.append(stud);
  }
  scene.append(slot);
}
function line(c, edge, focus, actions) {
  const row = el("li", "thw-line"),
    read = button("", () => actions.read(c.ref), "thw-line-read");
  identify(row, c, edge);
  const badge = el(
    "div",
    "thw-eyebrow",
    edge ? (edge.kind === "private" ? "Private connection" : "Recorded thread") : "Focus",
  );
  badge.prepend(threadsMark(c.kind, 18));
  read.append(el("bdi", "", c.title || c.ref));
  row.append(badge, read, el("bdi", "thw-ref", c.ref));
  if (edge) {
    const relation = el("div", "thw-relation");
    relation.append(el("bdi", "", edge.from), el("span", "", " → "), el("bdi", "", edge.to));
    row.append(el("bdi", "thw-label", edge.label), relation);
    if (source(edge)) row.append(el("bdi", "thw-source", source(edge)));
  }
  row.append(tools(actions, focus, c, !!edge, true));
  return row;
}
export function ledger(model, actions) {
  const { card, edges } = model,
    list = el("ol", "thw-lines");
  list.setAttribute("aria-label", `Focus and ${edges.length} threads`);
  list.append(line(card, null, card, actions));
  for (const e of edges) list.append(line(e.card, e, card, actions));
  if (!edges.length) list.append(el("li", "thw-line", "No threads shown for this record."));
  return list;
}
export function welcome(actions) {
  const guide = el("div", "thw-welcome");
  guide.append(
    threadsGuide(),
    el("strong", "", "Follow a thread"),
    el("p", "", "Find a record to see what it cites and what points back. Read a card, or pull it into focus."),
    control(() => actions.search(), "search", "Find a record", "Find a record"),
  );
  return guide;
}
