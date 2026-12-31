import "./companion-art.css";
import { appearance, wardrobe } from "./avatar.js";
import { openOriginal } from "./sources-paper.js";
import { el } from "./panes.js";
import { panorama } from "./companion-art-plates.js";
export { stamp } from "./companion-art-plates.js";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function imprint(stop) {
  const band = el("div", "carnet-imprint");
  band.append(el("span", "", stop.kind + (stop.excerpt ? " · Excerpt" : "")));
  if (!Number.isFinite(Date.parse(stop.at))) return band;
  const when = el("time", "", date.format(new Date(stop.at)));
  when.dateTime = when.title = stop.at;
  band.append(when);
  return band;
}
function colophon(ref) {
  const source = el("div", "carnet-source");
  source.append(el("span", "", "Source"), el("code", "", ref));
  if (window.applePi?.open) {
    const alert = el("span", "carnet-warning");
    alert.role = "status";
    const link = openOriginal(ref, (message) => {
      alert.textContent = message;
    });
    link.textContent = "Open original ↗";
    link.addEventListener(
      "click",
      () => {
        alert.textContent = "";
      },
      { capture: true },
    );
    source.append(link, alert);
  }
  return source;
}
export function carnet(person) {
  const style = wardrobe(appearance(person.id, person.style));
  const element = el("article", "walk-carnet");
  element.tabIndex = 0;
  function reveal(stop) {
    const picture = el("div", "carnet-picture"),
      page = el("div", "carnet-page"),
      title = el("h3", "carnet-title", stop.title),
      body = el("div", "carnet-body", stop.body);
    picture.append(panorama(stop.place, style), el("h2", "carnet-place", stop.name));
    title.dir = body.dir = "auto";
    page.append(imprint(stop));
    // Notes and returns use the first line as their itinerary teaser. Keep
    // the manuscript intact, not preceded by a second copy of its opening.
    const first = stop.body.trim().split("\n", 1)[0].trim();
    const clipped = stop.title.endsWith("…") && first.startsWith(stop.title.slice(0, -1));
    if (stop.title && stop.title !== first && !clipped) page.append(title);
    page.append(body, colophon(stop.ref));
    element.setAttribute("aria-label", `${stop.name} · ${stop.kind}`);
    element.replaceChildren(picture, page);
    element.scrollTop = 0;
  }
  return { element, reveal };
}
