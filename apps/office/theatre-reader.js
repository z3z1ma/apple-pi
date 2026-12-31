import "./theatre-reader.css";
import { renderSlide } from "./theatre-slide.js";
import { el, btn } from "./theatre-ui.js";

function folio(i) {
  return String(i + 1).padStart(2, "0");
}

function indexEntry(deck, i, go) {
  const slide = deck.slides[i];
  const item = btn("", () => go(i), "th-rd-entry");
  const title = slide.title || slide.body || `Slide ${i + 1}`;
  item.setAttribute("aria-label", `Slide ${i + 1}: ${title}`);
  const cover = el("span", "th-rd-cover");
  cover.setAttribute("aria-hidden", "true");
  cover.append(renderSlide(slide, { deck, index: i, thumb: true }));
  item.append(el("span", "th-rd-no", folio(i)), cover, el("span", "th-rd-label", title));
  return item;
}

function heading(deck, api) {
  const head = el("header", "th-rd-head");
  const name = el("div", "th-rd-name");
  name.append(el("span", "th-rd-caption", `Shared edition · No. ${deck.revision}`), el("h1", "", deck.title));
  name.title = deck.title;
  const text = btn(
    "Text",
    () => {
      const on = text.getAttribute("aria-pressed") !== "true";
      text.setAttribute("aria-pressed", String(on));
      api.read(on);
    },
    "th-rd-btn",
  );
  text.title = "Read the exact slide text instead of the artwork";
  text.setAttribute("aria-pressed", "false");
  const fork = btn("Fork", api.fork, "th-rd-btn");
  fork.title = "Make a private, editable copy of this edition";
  head.append(
    btn("‹ Theatre", api.exit, "th-rd-btn"),
    name,
    text,
    fork,
    btn("▶  Present", api.play, "th-rd-btn th-rd-primary"),
  );
  return head;
}

function shortcut(event, index, go, last) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
  const key = {
    ArrowRight: index + 1,
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    ArrowLeft: index - 1,
    Home: 0,
    End: last,
  }[event.key];
  if (typeof key !== "number") return;
  event.preventDefault();
  go(key);
}

export function reader(root, deck, api) {
  const page = el("section", "th-rd");
  const rail = el("nav", "th-rd-index");
  rail.setAttribute("aria-label", "Slides");
  const rows = deck.slides.map((_, i) => indexEntry(deck, i, go));
  rail.append(...rows);
  const screen = el("div", "th-rd-screen");
  const frame = el("div", "th-rd-frame");
  const sheet = el("article", "th-rd-sheet");
  sheet.tabIndex = 0;
  sheet.hidden = true;
  screen.append(frame, sheet);
  function read(on) {
    sheet.hidden = !on;
    frame.hidden = on;
  }
  const foot = el("footer", "th-rd-foot");
  const question = btn("", () => api.inspect(deck.slides[index]), "th-rd-btn");
  const prev = btn("←", () => go(index - 1), "th-rd-btn");
  const next = btn("→", () => go(index + 1), "th-rd-btn");
  prev.setAttribute("aria-label", "Previous slide");
  next.setAttribute("aria-label", "Next slide");
  const count = el("output", "th-rd-count");
  foot.append(prev, count, next, question);
  page.append(
    heading(deck, { ...api, read, fork: () => api.fork(index), play: () => api.play(index) }),
    rail,
    screen,
    foot,
  );
  root.append(page);
  let index;
  function draw(i) {
    const slide = deck.slides[i];
    frame.replaceChildren(renderSlide(slide, { deck, index: i }));
    sheet.replaceChildren(el("span", "th-rd-caption", `${folio(i)}  /  ${deck.title}`));
    if (slide.title) sheet.append(el("h2", "", slide.title));
    if (slide.body) sheet.append(el("p", "", slide.body));
    if (slide.source) sheet.append(el("code", "", slide.source.ref));
    sheet.scrollTop = 0;
    count.textContent = `${folio(i)} / ${folio(rows.length - 1)}`;
    question.textContent = slide.source ? "Source & question" : "Ask a question";
    prev.disabled = i === 0;
    next.disabled = i === rows.length - 1;
  }
  function go(i) {
    if (i < 0 || i >= rows.length) return;
    const focused = rail.contains(document.activeElement);
    const arrow = document.activeElement;
    if (rows[index]) {
      rows[index].removeAttribute("aria-current");
      rows[index].tabIndex = -1;
    }
    index = i;
    draw(i);
    rows[i].setAttribute("aria-current", "true");
    rows[i].tabIndex = 0;
    if (focused) rows[i].focus({ preventScroll: true });
    if (arrow === prev && prev.disabled) next.focus({ preventScroll: true });
    if (arrow === next && next.disabled) prev.focus({ preventScroll: true });
    rows[i].scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  go(0);
  page.onkeydown = (e) => {
    if (e.target === sheet && !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    shortcut(e, index, go, rows.length - 1);
  };
  return go;
}
