import { button, el } from "./panes.js";
import { species, illustrate } from "./fishing-art.js";
import { grounds } from "./fishing-data.js";
import "./fishing-log.css";

const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const length = (cm) => `${cm} cm`;
const ground = (record) => grounds[record.cast * 2].name;
const number = (n) => String(n).padStart(2, "0");
const byId = (id) => species.find((fish) => fish.id === id);
function strip(cls, ...nodes) {
  const node = el("div", cls);
  node.append(...nodes);
  return node;
}
function turn(sign, label, fn) {
  const b = button(sign, fn, "fl-turn");
  b.setAttribute("aria-label", label);
  b.title = label;
  return b;
}
function print(fish, width) {
  const paper = el("canvas", "fl-print");
  paper.width = width;
  paper.height = width / 2;
  paper.setAttribute("aria-hidden", "true");
  illustrate(paper, fish.id);
  return paper;
}

// Each plate has its own scale; the vermilion mark follows the longest specimen.
function ruler(fish, best) {
  const scale = el("div", "fl-scale");
  const top = Math.ceil(fish.max / 10) * 10;
  scale.append(el("span", "", "0"), el("span", "", String(top / 2)), el("span", "", length(top)));
  if (best) {
    const tick = el("i", "");
    tick.style.left = `${(best.cm / top) * 100}%`;
    scale.append(tick);
  }
  return scale;
}
function plate(fish, stat, landing) {
  const figure = strip("fl-figure", print(fish, 1024));
  if (stat) {
    const stamp = el("span", "fl-stamp", "Landed");
    stamp.append(el("b", "", date.format(new Date((landing ?? stat.first).at))));
    stamp.title = landing ? "Selected landing" : "First landing in this window";
    figure.append(stamp);
  }
  return strip(
    "fl-plate",
    el("h2", "", fish.name),
    el("i", "fl-latin", fish.latin),
    figure,
    ruler(fish, stat?.best),
    strip(
      "fl-size",
      el("span", "", landing ? `Landed · ${length(landing.cm)}` : `${fish.min}–${length(fish.max)}`),
      el("strong", "", stat ? `Best · ${length(stat.best.cm)}` : "Not landed yet"),
    ),
    el("div", "fl-ground", landing ? `${ground(landing)} · ${time.format(new Date(landing.at))}` : fish.habitat),
    el("p", "fl-note", fish.note),
  );
}
function indexRow(fish, stat, thumbnail, choose) {
  const b = button("", () => choose(fish), "fl-entry");
  b.dataset.id = fish.id;
  b.append(thumbnail, el("span", "", fish.name), el("small", "", stat ? `×${stat.count}` : "—"));
  b.title = stat ? `Longest · ${length(stat.best.cm)}` : fish.habitat;
  return b;
}
function logRow(record, choose) {
  const fish = byId(record.id),
    when = new Date(record.at);
  const b = button("", () => choose(fish, record), "fl-entry fl-row");
  const label = el("span", "", fish.name);
  label.append(el("small", "", ground(record)));
  const day = el("small", "", date.format(when));
  day.append(el("small", "", time.format(when)));
  b.append(day, label, el("strong", "", length(record.cm)));
  return b;
}
function ledger(sound) {
  const stats = new Map(),
    log = [],
    thumbs = new Map();
  let fish = species[0],
    history = false;
  const body = el("div", "fl-list"),
    caption = el("div", "fl-caption"),
    image = el("div", "fl-image");
  const guide = button("Field guide", () => show(false)),
    entries = button("", () => show(true));
  const left = strip("fl-left", strip("fl-tabs", guide, entries), body, caption);
  const page = el("div", "fl-folio");
  const right = strip(
    "fl-right",
    strip(
      "fl-nav",
      turn("←", "Previous fish", () => step(-1)),
      page,
      turn("→", "Next fish", () => step(1)),
    ),
    image,
  );
  const spread = strip("fl-spread", left, right);
  image.setAttribute("aria-live", "polite");
  function step(delta) {
    choose(species[(species.indexOf(fish) + species.length + delta) % species.length]);
  }
  function choose(next, entry) {
    sound("paper");
    draw(next, entry);
    spread.scrollTop = right.scrollTop = 0;
  }
  function draw(next, entry) {
    fish = next;
    page.textContent = `Plate ${number(species.indexOf(fish) + 1)} / ${number(species.length)}`;
    const landing = history ? (entry ?? log.find((c) => c.id === fish.id)) : undefined;
    image.replaceChildren(plate(fish, stats.get(fish.id), landing));
    body.querySelectorAll("button").forEach((b, i) => {
      b.setAttribute("aria-current", String(history ? landing === log[i] : b.dataset.id === fish.id));
    });
  }
  function list() {
    guide.setAttribute("aria-pressed", String(!history));
    entries.setAttribute("aria-pressed", String(history));
    body.replaceChildren();
    body.scrollTop = 0;
    if (history) {
      for (const c of log) body.append(logRow(c, choose));
      if (!log.length)
        body.append(el("p", "fl-empty", "Land a fish to record its length, time and fishing ground here."));
    } else {
      for (const f of species) {
        if (!thumbs.has(f.id)) thumbs.set(f.id, print(f, 176));
        body.append(indexRow(f, stats.get(f.id), thumbs.get(f.id), choose));
      }
    }
  }
  function show(isHistory) {
    sound("paper");
    history = isHistory;
    list();
    draw(fish);
  }
  function open(id) {
    caption.textContent = `${stats.size} of ${species.length} species landed · This window only`;
    entries.textContent = `Log · ${log.length}`;
    list();
    draw(byId(id) ?? fish);
    spread.scrollTop = left.scrollTop = right.scrollTop = 0;
  }
  function record(c) {
    const stat = stats.get(c.id) ?? { count: 0, first: c };
    const best = !stat.best || c.cm > stat.best.cm;
    if (best) stat.best = c;
    stat.count++;
    stats.set(c.id, stat);
    log.unshift(c);
    fish = byId(c.id);
    return best;
  }
  return { spread, open, record, step };
}

// Use the office's existing bounded snapshots, including labelled earlier
// editions. Shuffling changes only the point of entry into the same shelf.
function tideMail(api) {
  const paper = el("article", "fl-letter"),
    deck = el("select", "");
  deck.setAttribute("aria-label", "Workspace idea edition");
  paper.tabIndex = 0;
  let cards = [],
    current,
    seen = new Set();
  const seal = el("div", "fl-seal");
  seal.setAttribute("aria-hidden", "true");
  seal.innerHTML = `<svg viewBox="0 0 100 82" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="54" cy="40" r="36"/><circle cx="54" cy="40" r="32.8" stroke-dasharray="1 3"/>
    <g transform="translate(54 40) rotate(38)"><path d="M-4-21v10c0 4-7 4-7 9v21q0 4 4 4H7q4 0 4-4V-2c0-5-7-5-7-9v-10zM-5-20H5M-4-16H4M-7 7V1q0-3 3-4M-7 12v2"/>
    <path d="M-3 2H7V18H-3zM0 6h4M0 9h4M0 12h3" stroke-width="1.2"/></g>
    <path d="M4 47q7-4 14 0t14 0t14 0t14 0t14 0t14 0M4 53q7-4 14 0t14 0t14 0t14 0t14 0t14 0M4 59q7-4 14 0t14 0t14 0t14 0t14 0t14 0"/>
  </svg>`;
  const held = () => api.getBag().some((c) => c.ref === current.ref);
  const keep = button("", () => {
    api.carry(current);
    sync();
  });
  function sync() {
    keep.textContent = held() ? "Put away" : "Keep in bag";
    keep.title = (held() ? "Remove from" : "Keep in") + " this window’s private bag";
  }
  const notice = el("span", "fl-warning");
  notice.setAttribute("role", "status");
  const original = button("Original ↗", async () => {
    const target = current;
    try {
      await window.applePi.open(target.ref);
    } catch {
      if (target === current) notice.textContent = "Could not open original.";
    }
  });
  original.hidden = !window.applePi?.open;
  const again = button("Another", () => {
    api.sound("bottle");
    read(random());
  });
  const bar = strip("fl-tools", el("span", "", "Workspace ideas"), deck, again);
  const tools = strip("fl-tools", notice, original, keep);
  const view = strip("fl-mail", bar, paper, tools);
  function random() {
    let fresh = cards.filter((c) => !seen.has(c.ref));
    if (!fresh.length) {
      seen.clear();
      fresh = cards.filter((c) => c.ref !== current?.ref);
    }
    return fresh[Math.floor(Math.random() * fresh.length)] ?? cards[0];
  }
  function read(card) {
    const offset = current?.ref === card.ref ? paper.scrollTop : 0;
    current = card;
    seen.add(card.ref);
    deck.value = card.ref;
    notice.textContent = api.getData().errors?.ideas ?? "This window only";
    paper.replaceChildren(
      seal,
      el("div", "fl-by", `Workspace idea · ${card.subtitle}`),
      el("h2", "", card.title),
      el("code", "", card.ref),
      el("p", "", card.body),
    );
    paper.scrollTop = offset;
    sync();
  }
  deck.onchange = () => read(cards[deck.selectedIndex]);
  function open(bottle) {
    const data = api.getData();
    cards = data.ideas ?? [];
    tools.hidden = bar.hidden = !cards.length;
    if (!cards.length) {
      paper.replaceChildren(
        el("h2", "", "Workspace ideas"),
        el("p", "", data.errors?.ideas ?? "No idea editions on the shelf yet."),
        button("Check again", () => open(false)),
      );
      return;
    }
    seen = new Set(cards.filter((c) => seen.has(c.ref)).map((c) => c.ref));
    deck.replaceChildren(...cards.map((c, i) => new Option(`${i + 1} · ${c.title} — ${c.subtitle}`, c.ref)));
    again.disabled = cards.length === 1;
    const last = cards.find((c) => c.ref === current?.ref);
    read(!bottle && last ? last : random());
  }
  return { view, open };
}

export function catchbook(root, api) {
  const book = el("dialog", ""),
    log = ledger(api.sound),
    mail = tideMail(api);
  book.id = "fishing-log";
  book.setAttribute("aria-label", "South Shore catchbook");
  const close = () => book.close();
  const fish = button("Catchbook", () => show(false)),
    ideas = button("Bottles", () => show(true));
  ideas.title = "Read workspace ideas without waiting for a bottle";
  const shut = button("Close", close);
  shut.autofocus = true;
  const head = strip("fl-head", el("span", "", "South Shore"), fish, ideas, shut);
  book.onkeydown = (e) => {
    if (log.spread.hidden || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    if (!e.repeat) log.step(e.key === "ArrowLeft" ? -1 : 1);
  };
  book.append(head, log.spread, mail.view);
  root.append(book);
  function show(reading, id, bottle = false) {
    api.sound(bottle ? "bottle" : "paper");
    fish.setAttribute("aria-pressed", String(!reading));
    ideas.setAttribute("aria-pressed", String(reading));
    mail.view.hidden = !reading;
    log.spread.hidden = reading;
    // Scroll resets need layout; a closed dialog retains offsets but ignores new ones.
    if (!book.open) book.showModal();
    if (reading) mail.open(bottle);
    else log.open(id);
  }
  return {
    record: log.record,
    open: (id) => show(false, id),
    close,
    isOpen: () => book.open,
    bottle: () => show(true, undefined, true),
    available: () => !!api.getData().ideas?.length,
  };
}
