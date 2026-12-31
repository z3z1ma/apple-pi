import "./motion-reels.css";
import { asset, scene } from "./motion-assets.js";
import { readReels } from "./motion-reel-store.js";
import { render } from "./motion-stage.js";

const number = (i) => String(i).padStart(2, "0");
function el(tag, cls, text) {
  const e = document.createElement(tag);
  e.className = `mr-${cls}`;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(label, action, cls = "action") {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = () => {
    if (b.isConnected && b.closest("dialog")?.open) action();
  };
  return b;
}
// Two brass spools with a torn, perforated leader threaded underneath.
function crest() {
  const reel = (x, y, r, angle) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${r / 22})">
    <circle cy="3" r="22" fill="#b95337"/><circle r="22" fill="#ffcb72" stroke="#ffe2a1"/>
    <circle r="18" fill="none" stroke="#b16c39" stroke-width="1.5"/>
    ${Array.from({ length: 5 }, (_, i) => `<circle transform="rotate(${72 * i})" cy="-11" r="4.4" fill="#17253b"/>`).join("")}
    <circle r="3" fill="#fc775d" stroke="#17253b" stroke-width="1.5"/></g>`;
  return `<svg aria-hidden="true" viewBox="0 0 86 60">
  <path fill="#fc775d" d="M4 40Q42 51 80 29L84 41Q45 62 1 52L6 47Z"/>
  <path fill="none" stroke="#17253b" stroke-width="5" stroke-dasharray="4 4" d="M7 47Q42 56 82 35"/>
  ${reel(59, 22, 16, 8)}${reel(23, 25, 21, -12)}
  <path fill="#81dbcb" d="M48 0l2 4 4 1-4 2-2 4-1-4-4-2 4-1zM78 9l1 5 5 1-5 2-1 5-2-5-5-2 5-1z"/></svg>`;
}
function dialog(close) {
  const d = el("dialog", "case");
  d.setAttribute("aria-label", "Reel case");
  const head = el("div", "head"),
    brand = el("div", "brand");
  brand.append(el("span", "label", "Motion studio"), el("h2", "title", "Reel case"));
  head.innerHTML = crest();
  head.append(brand, button("Close", close, "close"));
  const body = el("div", "body"),
    status = el("p", "status");
  status.role = "status";
  d.append(head, status, body);
  d.onkeydown = d.onkeyup = (e) => e.stopPropagation();
  d.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  return { d, body, status };
}
function viewer(movie) {
  const deck = el("div", "deck"),
    image = el("div", "image");
  image.setAttribute("aria-hidden", "true");
  const wheel = el("input", "wheel"),
    readout = el("span", "time");
  wheel.type = "range";
  wheel.min = "0";
  wheel.max = "10";
  wheel.step = "0.1";
  wheel.value = "0";
  wheel.setAttribute("aria-label", "Scrub silent preview");
  function draw() {
    const t = wheel.valueAsNumber;
    // Use exactly the stage renderer, with a validated movie and escaped type.
    image.innerHTML = render(movie, t);
    readout.textContent = `${t.toFixed(1)}s`;
    wheel.setAttribute("aria-valuetext", `${t.toFixed(1)} seconds`);
  }
  wheel.oninput = draw;
  draw();
  deck.append(image, el("span", "caption", "Silent preview"), wheel, readout);
  return deck;
}
function contents(movie) {
  const list = el("div", "contents");
  for (const layer of movie.objects) {
    const name = asset(layer.asset).label;
    const row = el("p", "layer", `${name} · ${layer.keys.length} ${layer.keys.length === 1 ? "key" : "keys"}`);
    if (layer.text) row.append(" · ", el("bdi", "text", `“${layer.text}”`));
    list.append(row);
  }
  const raw = el("details", "raw");
  raw.append(el("summary", "summary", "Full film data"));
  raw.ontoggle = () => {
    if (raw.open && raw.childElementCount === 1) raw.append(el("pre", "data", JSON.stringify(movie, null, 2)));
  };
  list.append(raw);
  return list;
}
function card(movie, caption) {
  const panel = el("article", "film");
  const title = el("h3", "name", movie.title || "Untitled");
  title.dir = "auto";
  const count = movie.objects.length;
  const music = movie.music ? `Score · ${movie.music.title || "Untitled"}` : "No score";
  const notes = el("details", "notes");
  const summary = el(
    "summary",
    "summary",
    `${scene(movie.bg).label} · ${count} ${count === 1 ? "layer" : "layers"} · ${music}`,
  );
  notes.append(summary, contents(movie));
  panel.append(el("div", "label", caption), title, viewer(movie), notes);
  return panel;
}
function catalog(reels, choose, refresh) {
  const shelf = el("aside", "shelf"),
    head = el("div", "row");
  const own = button("In the studio", () => choose(-1), "entry");
  head.append(el("span", "label", `Shared · ${reels.length}`), button("Refresh", refresh, "refresh"));
  const list = el("div", "list");
  const buttons = reels.map(({ title }, i) => {
    const b = button("", () => choose(i), "entry");
    b.append(el("span", "number", number(reels.length - i)), el("bdi", "short", title));
    b.role = "option";
    return b;
  });
  if (buttons.length) {
    list.role = "listbox";
    list.setAttribute("aria-label", "Shared reels");
    list.append(...buttons);
    list.onkeydown = (e) => {
      const i = buttons.indexOf(e.target),
        last = buttons.length - 1;
      const next = { Home: 0, End: last, ArrowUp: Math.max(i - 1, 0), ArrowDown: Math.min(i + 1, last) }[e.key];
      if (!Number.isInteger(next)) return;
      e.preventDefault();
      choose(next);
      buttons[next].focus();
    };
  } else list.append(el("p", "empty", "No shared reels yet. Be the first to screen a film here."));
  shelf.append(own, head, list);
  return {
    shelf,
    select: (i) => {
      own.setAttribute("aria-pressed", String(i === -1));
      buttons.forEach((b, j) => {
        b.tabIndex = j === Math.max(0, i) ? 0 : -1;
        b.setAttribute("aria-selected", String(i === j));
      });
    },
  };
}
function foot(hint, ...controls) {
  const bar = el("div", "foot");
  bar.append(el("p", "hint", hint), ...controls);
  return bar;
}
export function reels(root, api) {
  const { d, body, status } = dialog(close);
  root.append(d);
  let generation = 0,
    pending;
  const active = (request) => d.isConnected && d.open && request === generation;
  function close() {
    generation++;
    d.close();
    body.replaceChildren();
    status.textContent = "";
  }
  function load(movie) {
    api.load(movie);
    close();
    api.notice("Opened a copy. Undo restores your last film.");
  }
  function browse(base, selected = -1) {
    const draft = api.movie(),
      match = base.match(draft);
    const preview = el("div", "preview"),
      { shelf, select } = catalog(base.reels, choose, refresh);
    function choose(i) {
      status.textContent = "";
      select(i);
      const shared = base.reels[i];
      const caption = shared ? `Shared reel · ${number(base.reels.length - i)}` : "In the studio";
      const panel = card(shared ?? draft, caption);
      if (match !== -1 && (!shared || i === match)) {
        panel.append(
          foot(
            `Reel ${number(base.reels.length - match)} is in the studio. Edit it to share a new version.`,
            button("Back to studio", close),
          ),
        );
      } else if (shared) {
        panel.append(
          foot(
            "Replace your film. Undo restores it.",
            button("Remix a copy", () => load(shared)),
          ),
        );
      } else {
        panel.append(
          foot(
            "Share an editable copy.",
            button("Review & share…", () => review(base, draft)),
          ),
        );
      }
      preview.replaceChildren(panel);
    }
    choose(selected);
    body.replaceChildren(shelf, preview);
  }
  function review(base, draft) {
    let prepared;
    try {
      prepared = base.review(draft);
    } catch (error) {
      status.textContent = error.message;
      d.scrollTop = 0;
      return;
    }
    status.textContent = "";
    const panel = card(prepared.movie, "Review publication");
    const back = button(
      "Back",
      () => {
        browse(base);
        body.querySelector(".mr-action").focus();
      },
      "back",
    );
    const publish = button("Publish", () => confirm(prepared));
    publish.setAttribute("aria-label", "Publish to workspace");
    panel.append(
      foot(
        "Everyone in this workspace can keep, play and remix the whole film, including hidden layers, text and any attached score. Shared copies stay in the case.",
        publish,
        back,
      ),
    );
    body.replaceChildren(panel);
    back.focus({ preventScroll: true });
    d.scrollTop = 0;
  }
  function failure(message) {
    status.textContent = message;
    const retry = button("Refresh reels", refresh);
    body.replaceChildren(retry);
    retry.focus();
  }
  async function confirm(prepared) {
    const request = ++generation;
    status.textContent = "Publishing…";
    body.replaceChildren();
    try {
      pending = prepared.publish();
      const base = await pending;
      if (!active(request)) return;
      browse(base, 0);
      status.textContent = "Published to the workspace.";
      body.querySelector("[aria-selected=true]").focus();
    } catch (error) {
      if (active(request)) failure(error.message);
    } finally {
      pending = undefined;
    }
  }
  async function refresh() {
    const request = ++generation;
    status.textContent = "Reading shared reels…";
    body.replaceChildren();
    try {
      if (pending) await pending;
      if (!active(request)) return;
      const base = await readReels();
      if (active(request)) browse(base);
    } catch (error) {
      if (active(request)) failure(error.message);
    }
  }
  function open() {
    if (!d.isConnected || d.open) return;
    api.pause();
    d.showModal();
    d.scrollTop = 0;
    void refresh();
  }
  // The dialog owns its snapshot, not a subscription to live stage edits.
  return {
    open,
    close,
    refresh() {},
    tick() {},
    destroy() {
      close();
      d.remove();
    },
  };
}
