import { el } from "./panes.js";
import { tool, openOriginal } from "./sources-paper.js";
import { openable } from "./sources-library.js";
import { plate } from "./herbarium-plate.js";
import { species, commonNames } from "./germination.js";

export function row(cls, ...nodes) {
  const n = el("div", "hb-" + cls);
  n.append(...nodes);
  return n;
}
export function label(text) {
  return el("span", "hb-label", text);
}
export function action(text, fn, cls = "", hint = text) {
  return tool(text, hint, fn, cls ? "hb-" + cls : "");
}
export function source(ref, notify) {
  const line = row("ref", el("code", "", ref));
  if (window.applePi?.open && openable(ref)) line.append(openOriginal(ref, notify));
  return line;
}
const engraving = {
  anthurium: "Anthurium andraeanum",
  monstera: "Monstera deliciosa",
  bird: "Strelitzia reginae",
  passionflower: "Passiflora caerulea",
  wisteria: "Wisteria floribunda",
  lotus: "Nelumbo nucifera",
  fern: "Polystichum munitum",
};
export function illustration(card, width) {
  const c = el("canvas", "hb-art");
  c.width = width;
  c.height = Math.round((width * 500) / 420);
  c.setAttribute("aria-hidden", "true");
  plate(c, species(card), card.slug);
  return c;
}
const calendar = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });
function date(card) {
  return Number.isFinite(Date.parse(card.timestamp)) ? calendar.format(new Date(card.timestamp)) : "";
}
export function details(card) {
  return [card.author, date(card)].filter(Boolean).join(" · ") || card.subtitle;
}
export function dialog(root, title, cls) {
  const d = el("dialog", "hb-dialog hb-" + cls);
  d.setAttribute("aria-label", title);
  const close = action("×", () => d.close(), "close", "Close " + title);
  close.setAttribute("aria-label", close.title);
  d.append(row("dialog-head", el("h2", "", title), close));
  d.onclose = () => d.remove();
  d.onclick = (e) => {
    if (e.target === d && !d.matches(":hover")) d.close();
  };
  root.append(d);
  return d;
}
function enlarge(ctx, card) {
  const name = species(card);
  const d = dialog(ctx.root, commonNames[name], "loupe");
  const canvas = illustration(card, 1260);
  const view = row("magnified", canvas);
  const zoom = action("Magnify", () => {
    const on = view.classList.toggle("hb-zoom");
    zoom.textContent = on ? "Fit plate" : "Magnify";
    if (on) {
      view.scrollTop = (view.scrollHeight - view.clientHeight) / 2;
      view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
    }
  });
  canvas.onclick = () => zoom.click();
  d.append(view, row("caption", el("i", "", engraving[name]), zoom));
  d.showModal();
}
function chronology(ctx, card) {
  const editions = ctx.editions.get(card.slug);
  const nav = el("section", "hb-rings");
  const head = row("caption", label("Editions"));
  const current = editions.indexOf(card),
    other = editions[current + 1];
  if (other)
    head.append(action("Compare earlier", () => ctx.compare(other, card), "link", "Compare these two exact editions"));
  else if (current > 0) head.append(action("Compare latest", () => ctx.compare(card, editions[0]), "link"));
  const rail = row("rail");
  for (const item of [...editions].reverse()) {
    const b = action("", () => ctx.visit(item), "edition", details(item) + " · " + item.ref);
    b.append(el("span", "", `r${item.revision}`));
    b.setAttribute("aria-label", "Read revision " + item.revision + " · " + details(item));
    if (item === card) b.setAttribute("aria-current", "true");
    rail.append(b);
  }
  nav.append(head, rail);
  return nav;
}
export function portrait(ctx, card) {
  const name = species(card);
  const sheet = el("section", "hb-plate");
  const lift = action("", () => enlarge(ctx, card), "lift", "Enlarge botanical plate · " + commonNames[name]);
  lift.setAttribute("aria-label", lift.title);
  lift.append(illustration(card, 840), el("span", "hb-plus", "＋"));
  const caption = row("legend", el("em", "", engraving[name]), el("span", "", commonNames[name]));
  const top = row("caption", label("Botanical plate"), label("Nº " + card.revision));
  const frame = row("frame", top, lift, caption);
  sheet.append(frame, chronology(ctx, card));
  return sheet;
}
const nameOf = {
  parent: ["Parent", "Companion"],
  citation: ["Cites", "Cited by"],
  record: ["Recorded link · outgoing", "Recorded link · incoming"],
};
export function neighbors(data) {
  const byRef = new Map(data.cards.map((c) => [c.ref, []]));
  function add(ref, target, edge, incoming) {
    const group = byRef.get(ref);
    const name = nameOf[edge.relation]?.[Number(incoming)];
    if (name && target !== ref) group?.push({ name, target, reason: edge.reason });
  }
  for (const link of data.links) {
    add(link.from, link.to, link, false);
    add(link.to, link.from, link, true);
  }
  for (const c of data.cards) {
    const list = byRef.get(c.ref);
    for (const target of c.refs)
      if (!list.some((e) => e.target === target && ["Cites", "Parent"].includes(e.name)))
        list.push({ name: "Cites", target });
  }
  return byRef;
}
function branch(ctx, card, edge) {
  const { target, name, reason } = edge;
  const remote = ctx.cards.get(target);
  const part = el("section", "hb-branch");
  part.append(label(name));
  if (remote) {
    const button = action(remote.title, () => ctx.visit(remote), "turn", remote.ref);
    part.append(button);
  }
  if (reason) part.append(el("p", "hb-reason", reason));
  part.append(source(target, ctx.notify));
  if (remote) part.append(action("Compare →", () => ctx.compare(card, remote), "link", "Read both ideas side by side"));
  return part;
}
export function connections(ctx, card) {
  const body = el("section", "hb-trace");
  const list = ctx.near.get(card.ref);
  body.append(
    el("h2", "", "Connections"),
    el("p", "hb-reason", "Recorded for this exact edition. Select a linked title to follow it."),
  );
  if (!list.length) body.append(el("p", "", "No recorded connections in this selection."));
  for (const edge of list) body.append(branch(ctx, card, edge));
  return body;
}
