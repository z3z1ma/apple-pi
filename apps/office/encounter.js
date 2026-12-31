import "./encounter.css";
import { el, button } from "./panes.js";
import { appearance, wardrobe } from "./avatar.js";
import { portrait } from "./encounter-portrait.js";
import { backdrop, bookplate, paper } from "./encounter-print.js";
import { journal, source, carry } from "./encounter-journal.js";
import { writeLetter } from "./encounter-letter.js";

function portraitPage(ctx, canvas, previous, back) {
  const { person, api, style } = ctx;
  const page = el("section", "en-cover");
  const frame = el("div", "en-frame");
  const scene = el("div", "en-scene");
  const glass = el("canvas", "en-glass");
  backdrop(glass, person, style);
  canvas.setAttribute("aria-label", `Portrait of ${person.name} · wave hello`);
  const wave = el("span", "en-wave", "Tap to wave");
  wave.append(el("span", "", " · Drag to turn"));
  scene.append(glass, canvas, wave);
  frame.append(scene);
  const caption = el("div", "en-caption");
  const bio = el("div", "en-bio");
  const heading = el("h1", "", person.name);
  heading.title = person.name;
  const desk = api.getDesk(person.id);
  const label = desk < 0 ? "Guest" : `Desk ${desk + 1}`;
  const state = el("span", "en-state", person.state);
  state.dataset.state = person.state;
  bio.append(state, source(label, `agent:${person.id}`, "en-agent"));
  const actions = el("footer", "en-actions");
  const card = api.find(`agent:${person.id}`);
  if (card) actions.append(carry(api, card, "+ Take card"));
  const visit = button("Visit desk →", () => api.visit(person.id), "en-visit");
  actions.append(visit);
  caption.append(heading, bio, actions);
  if (desk < 0) caption.append(el("small", "", "Visiting assigns desk 8 this session."));
  page.append(frame, caption);
  if (previous) {
    const b = button(`← ${previous.name}`, back, "en-return");
    b.title = `Return to ${previous.name}`;
    page.append(b);
  }
  return page;
}
function titlePage(ctx, page, view) {
  const { person, saved, style, api } = ctx;
  const title = el("header", "en-title");
  const crest = el("canvas", "en-crest");
  bookplate(crest, person, style);
  const type = el("div", "");
  const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  type.append(el("h2", "", "Field journal"), el("small", "", `Visit at ${time}`));
  title.append(crest, type);
  if (!window.applePi?.state || !window.applePi.draft) return title;
  function label() {
    return saved.refs.length || saved.text ? "Resume letter" : "Write a letter";
  }
  const write = button(label(), () => ctx.write(), "en-write");
  ctx.write = (item, quote) => {
    api.sound("paper");
    const letter = writeLetter(ctx, item, quote);
    view.hidden = write.hidden = true;
    page.append(letter);
    letter.querySelector("textarea").focus();
  };
  // Each letter is temporary; disposing its DOM cancels pending handoffs.
  ctx.back = () => {
    api.sound("paper");
    page.querySelector(".en-letter").remove();
    write.textContent = label();
    view.hidden = write.hidden = false;
    write.focus();
  };
  title.append(write);
  return title;
}
function journalPage(ctx) {
  const page = el("section", "en-page");
  const texture = el("canvas", "en-paper");
  paper(texture, ctx.person, ctx.style);
  const view = el("div", "en-view");
  view.setAttribute("role", "region");
  view.setAttribute("aria-label", "Records sampled for this visit");
  page.append(texture, titlePage(ctx, page, view), view);
  journal(view, ctx);
  return page;
}
function cycle(e) {
  if (e.key !== "Tab") return;
  const items = [...e.currentTarget.querySelectorAll("button:enabled,textarea,[tabindex='0']")].filter(
    (node) => node.getClientRects().length,
  );
  const first = items[0],
    last = items.at(-1);
  if (e.target !== (e.shiftKey ? first : last)) return;
  e.preventDefault();
  (e.shiftKey ? last : first).focus();
}

export function encounter(root, api) {
  const notes = new Map();
  let face, visit;
  // meet() replaces the entire active panel through the campus router.
  // Only a synchronous jump from one journal should carry over the trail.
  let trail = [];
  function jump(id, path) {
    trail = path;
    api.meet(id);
    trail = [];
  }
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.onkeydown = cycle;
  root.onclick = (e) => {
    if (e.target === root) api.close();
  };
  return (on, id) => {
    visit?.abort();
    face?.hide();
    face = undefined;
    root.replaceChildren();
    if (!on) return;
    root.classList.toggle("en-still", api.getReduced());
    const person = api.getPeople().get(id);
    const album = el("div", "en-album");
    const close = button("×", () => api.close(), "en-close");
    close.setAttribute("aria-label", "Back to campus");
    album.append(close);
    root.append(album);
    if (!person) {
      root.setAttribute("aria-label", "Visit unavailable");
      album.append(el("p", "", "This colleague is no longer here."));
      return;
    }
    root.setAttribute("aria-label", `Meet ${person.name}`);
    if (!notes.has(id)) notes.set(id, { text: "", refs: [], section: "papers", place: {} });
    const seed = appearance(id, api.getStyle(id));
    const canvas = el("canvas", "en-face");
    const path = trail;
    const meet = (peer) => jump(peer, [...path.slice(-31), { id, name: person.name }]);
    const previous = path.at(-1);
    visit = new AbortController();
    const ctx = { api, person, style: wardrobe(seed), saved: notes.get(id), meet, signal: visit.signal };
    album.append(
      portraitPage(ctx, canvas, previous, () => jump(previous.id, path.slice(0, -1))),
      journalPage(ctx),
    );
    face = portrait(canvas, api.getReduced);
    face.show(seed);
  };
}
