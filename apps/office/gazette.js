import "./gazette.css";
import { edition } from "./gazette-data.js";
import { engrave } from "./gazette-art.js";

const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const front = "Front page",
  watch = "Attention",
  fresh = "New in print";
const pad = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${String(d.getFullYear()).padStart(4, "0")}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function offset(day, days) {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + days);
  return dayKey(d);
}
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = "gz-" + cls;
  if (text) n.textContent = text;
  return n;
}
function button(text, action, cls) {
  const b = el("button", cls, text);
  b.type = "button";
  b.onclick = action;
  return b;
}
function print(kind, seed) {
  const c = el("canvas", kind);
  c.dataset.seed = seed;
  c.dataset.kind = kind;
  c.setAttribute("aria-hidden", "true");
  return c;
}
function ellipsis(text, max) {
  const copy = text.trim().replace(/\s+/g, " ");
  if (copy.length <= max) return copy;
  const slice = copy.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
  const end = slice.lastIndexOf(" ");
  return (end > max * 0.65 ? slice.slice(0, end) : slice) + "…";
}
function byline(card) {
  return [card.author, clock.format(new Date(card.stamp))].filter(Boolean).join(" · ");
}
function headline(card) {
  return card.title || card.body.split("\n", 1)[0] || card.ref;
}
function snippet(card, head) {
  // The article keeps the source text; print the lead without emphasis marks.
  const prose = card.body
    .trim()
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ");
  const prefix = head.replace(/…$/, "");
  if (!prose.startsWith(prefix)) return prose;
  const rest = prose.slice(prefix.length).trim();
  if (!rest) return "";
  return head.endsWith("…") ? "…" + rest : rest;
}
function stub(card, read, lead = false) {
  const b = button("", () => read(card), lead ? "lead" : "stub");
  const label = [card.section, card.action, card.attention && "Pending when compiled"].filter(Boolean).join(" · ");
  const head = ellipsis(headline(card), lead ? 110 : 82);
  const remainder = snippet(card, head);
  b.append(el("span", "label", label), el("strong", "headline", head), el("span", "by", byline(card)));
  if (remainder) {
    const copy = el("span", "copy", ellipsis(remainder, lead ? 430 : 155));
    if (remainder.length >= 275) copy.classList.add("gz-pair");
    if (/^\p{L}/u.test(remainder)) copy.classList.add("gz-initial");
    b.append(copy);
  }
  b.title = `Read ${card.ref}`;
  return b;
}
function columns(cards, read) {
  const body = el("div", "columns");
  for (const card of cards) body.append(stub(card, read));
  return body;
}
function spread(rows, seed, read) {
  const [lead, ...rest] = rows;
  const body = el("div", "spread"),
    left = el("div", "front"),
    right = el("div", "rail");
  left.append(print("banner", seed), stub(lead, read, true));
  body.append(left);
  if (rest.length) {
    for (const row of rest.slice(0, 2)) right.append(stub(row, read));
    body.append(right);
  }
  return [body, columns(rest.slice(2), read)];
}
function masthead(issue) {
  const head = el("header", "nameplate"),
    title = el("h1");
  title.append(el("span", null, "The Campus"), print("seal", issue.key), el("span", null, "Gazette"));
  const line = el("div", "line");
  line.append(
    el("span", null, "Apple Pi"),
    el("time", null, longDate.format(issue.date)),
    el("span", null, issue.compiled ? `Read ${clock.format(issue.compiled)} local` : "Local edition"),
  );
  head.append(title, line);
  return head;
}
function readerTools(card, api) {
  const actions = el("div", "actions");
  const carried = () => api.getBag().find((c) => c.ref === card.ref);
  const label = () => (carried() ? "Put away" : "Carry");
  const carry = button(label(), () => {
    api.carry(card);
    carry.textContent = label();
    update();
  });
  function update() {
    const held = carried();
    carry.title =
      held && held.body !== card.body
        ? "Your bag has a different excerpt of this source. Put it away to carry this one."
        : "";
  }
  update();
  actions.append(carry);
  if (window.applePi?.open) actions.append(button("Open source ↗", () => window.applePi.open(card.ref)));
  const decision = /^decision:(\d+)@(\d+)$/.exec(card.ref);
  if (decision && api.decision)
    actions.append(button("Decision table", () => api.decision(+decision[1], +decision[2])));
  const author = card.agents[0];
  if (author && api.getPeople?.().has(author)) actions.append(button("Visit desk", () => api.visit(author)));
  return actions;
}
// Compare only editions of the same object. A matching title or author isn't
// evidence that two projects, proposals or decisions belong together.
function objectKey(card) {
  return card.ref.replace(/@\d+$/, "");
}
function timeline(card, rows, read) {
  const chain = rows.filter((row) => objectKey(row) === objectKey(card)).sort((a, b) => a.stamp.localeCompare(b.stamp));
  if (chain.length < 2) return;
  const line = el("nav", "chain");
  line.setAttribute("aria-label", "Events for this source in the selection");
  for (const step of chain) {
    const b = button("", () => read(step));
    const edition = step.ref.match(/@(\d+)$/)?.[1];
    b.append(
      el("time", null, clock.format(new Date(step.stamp))),
      el("strong", null, step.action),
      el("span", null, edition && `@${edition}`),
    );
    b.title = [step.ref, step.author, step.stamp].filter(Boolean).join(" · ");
    if (step === card) {
      b.disabled = true;
      b.setAttribute("aria-current", "step");
    }
    line.append(b);
  }
  return line;
}
function article(card, rows, read, api) {
  const page = el("div", "reader"),
    body = el("article"),
    aside = el("aside");
  const label = el("div", "label", [card.section, card.action].filter(Boolean).join(" · "));
  body.append(label, el("h2", null, headline(card)), el("div", "by", byline(card)), readerTools(card, api));
  body.append(el("code", null, card.ref));
  if (card.subtitle) body.append(el("div", "source", card.subtitle));
  const line = timeline(card, rows, read);
  if (line) body.append(line);
  body.append(el("div", "original", card.body));
  aside.append(print("plate", card.ref));
  const others = rows.filter((c) => objectKey(c) !== objectKey(card));
  const more = others.filter((c) => card.agents[0] && c.agents.includes(card.agents[0]));
  if (others.length) {
    aside.append(el("h3", null, more.length ? "From the same desk" : "In this edition"));
    for (const row of (more.length ? more : others).slice(0, 3)) aside.append(stub(row, read));
  }
  page.append(body, aside);
  return page;
}
function sections(cards) {
  const groups = new Map();
  const active = cards.filter((c) => c.attention);
  if (active.length) groups.set(watch, active);
  for (const c of cards) {
    if (!groups.has(c.section)) groups.set(c.section, []);
    groups.get(c.section).push(c);
  }
  // Give small desks an above-the-fold spot even on very busy days.
  const top = new Set(active.slice(0, 1));
  for (const rows of groups.values()) top.add(rows[0]);
  return new Map([[front, [...new Set([...top, ...cards])]], ...groups]);
}
function browse(issue, current, choose) {
  const nav = el("nav", "tabs");
  nav.setAttribute("aria-label", "Newspaper sections");
  for (const [key, rows] of issue.groups) {
    const tab = button(key, () => choose(key));
    if (key === fresh) tab.title = "Records not in the previous print of this edition";
    tab.append(el("sup", null, String(rows.length)));
    tab.setAttribute("aria-pressed", String(key === current));
    nav.append(tab);
  }
  return nav;
}
function colophon(issue) {
  const footer = el("footer");
  footer.append(
    el("strong", null, "The Campus Gazette"),
    el(
      "span",
      null,
      `Local calendar day · compiled ${issue.compiled.toLocaleString()}. ${issue.comparison} ${issue.limits}`,
    ),
  );
  return footer;
}
function eventKey(card) {
  return `${card.ref}:${card.stamp}:${card.action}`;
}
function makeIssue(day, cut, previous) {
  const cards = cut.cards.slice().sort((a, b) => b.stamp.localeCompare(a.stamp));
  const groups = sections(cards);
  const compiled = new Date();
  let comparison = "";
  if (previous?.key === day && !previous.errors.length && !cut.errors.length) {
    const seen = new Set(previous.cards.map(eventKey));
    const added = cards.filter((c) => !seen.has(eventKey(c)));
    comparison = `${added.length} ${added.length === 1 ? "item" : "items"} not in the previous print (${previous.compiled.toLocaleString()}).`;
    if (added.length) groups.set(fresh, added);
  }
  return { ...cut, key: day, date: new Date(`${day}T12:00:00`), compiled, groups, comparison };
}
function chrome(root, api) {
  root.innerHTML = `<div class="gz-tray">
    <div class="gz-tools">
      <button aria-label="Previous day">‹</button><input type="date" aria-label="Edition date" min="1970-01-01">
      <button aria-label="Next day">›</button><button>Today</button><button>Refresh</button>
      <input type="search" placeholder="Find in this edition" aria-label="Find in this edition" maxlength="128">
      <button aria-label="Close newspaper">×</button>
    </div><div class="gz-status" role="status"></div>
    <div class="gz-fold" tabindex="0" role="region" aria-label="Newspaper"><div class="gz-sheet"></div></div></div>`;
  const [prev, next, today, refresh, close] = root.querySelectorAll("button");
  close.onclick = api.close;
  const [date, search] = root.querySelectorAll("input");
  return {
    prev,
    next,
    today,
    refresh,
    date,
    search,
    fold: root.querySelector(".gz-fold"),
    sheet: root.querySelector(".gz-sheet"),
    status: root.querySelector(".gz-status"),
  };
}
function matches(rows, text) {
  const words = text.toLowerCase().split(/\s+/);
  return rows.filter((c) => {
    const corpus = [c.title, c.subtitle, c.author, c.action, c.ref, c.body, c.section].join("\n").toLowerCase();
    return words.every((word) => corpus.includes(word));
  });
}
export function gazette(root, api) {
  const { prev, next, today, refresh, date, search, fold, sheet, status } = chrome(root, api);
  let issue,
    serial = 0,
    section = front,
    selected,
    origin,
    scroll = 0,
    sequence = [];
  const plates = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const c = entry.target;
      if (c.clientWidth) engrave(c, c.dataset.seed, c.dataset.kind);
    }
  });
  function render(animate = false) {
    plates.disconnect();
    sheet.replaceChildren();
    const text = search.value.trim();
    const all = issue.groups.get(front);
    sequence = text ? matches(all, text) : issue.groups.get(section);
    if (selected) inside();
    else cover(text);
    sheet.append(colophon(issue));
    for (const plate of sheet.querySelectorAll("canvas")) plates.observe(plate);
    fold.scrollTop = 0;
    fold.scrollLeft = 0;
    if (animate) turn();
  }
  function cover(text) {
    sheet.append(masthead(issue), browse(issue, text ? "" : section, choose));
    if (text)
      sheet.append(el("h3", null, `${sequence.length} ${sequence.length === 1 ? "match" : "matches"} in this edition`));
    else if (section === fresh) sheet.append(el("div", "delta", issue.comparison));
    if (!sequence.length) quiet(text);
    else if (section === front && !text) sheet.append(...spread(sequence, issue.key, read));
    else sheet.append(columns(sequence, read));
  }
  function turn() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const current of sheet.getAnimations()) current.cancel();
    sheet.animate(
      [
        { transform: "perspective(1450px) rotateY(-9deg)", opacity: 0.8 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 290, easing: "cubic-bezier(.12,.76,.26,1)" },
    );
  }
  function quiet(text) {
    const empty = el("div", "quiet");
    empty.append(print("banner", issue.key));
    const note = issue.errors.length
      ? "Some sections could not be read."
      : "No items in the available records for this day.";
    empty.append(el("h2", null, text ? "No results" : note));
    if (text) empty.append(button("Clear search", () => choose(front)));
    sheet.append(empty);
  }
  function inside() {
    const n = sequence.indexOf(selected),
      nav = el("nav", "jump");
    const back = button("← Edition", returnToPage),
      earlier = button("‹", () => read(sequence[n - 1])),
      later = button("›", () => read(sequence[n + 1]));
    earlier.disabled = n <= 0;
    later.disabled = n >= sequence.length - 1;
    earlier.setAttribute("aria-label", "Previous story");
    later.setAttribute("aria-label", "Next story");
    nav.append(
      back,
      el("strong", null, "The Campus Gazette"),
      earlier,
      el("span", null, `${n + 1} / ${sequence.length}`),
      later,
    );
    sheet.append(nav, el("div", "edition", longDate.format(issue.date)), article(selected, sequence, read, api));
  }
  function returnToPage() {
    selected = null;
    render(true);
    fold.scrollTop = scroll;
    (sheet.querySelectorAll(".gz-stub,.gz-lead")[origin] ?? fold).focus({ preventScroll: true });
  }
  function read(card) {
    if (!selected) {
      scroll = fold.scrollTop;
      origin = sequence.indexOf(card);
    }
    selected = card;
    render(true);
    fold.focus({ preventScroll: true });
  }
  function choose(name) {
    section = name;
    search.value = "";
    selected = null;
    render(true);
    fold.focus({ preventScroll: true });
  }
  function setDay(key) {
    date.max = dayKey(new Date());
    date.value = key;
    prev.disabled = key <= date.min;
    next.disabled = key >= date.max;
  }
  function unavailable(key) {
    plates.disconnect();
    const empty = el("div", "quiet");
    empty.append(
      print("banner", key),
      el("h2", null, "The press is offline"),
      el("p", null, "This paper is typeset from workspace records. Open it in Apple Pi or refresh to try again."),
    );
    sheet.replaceChildren(masthead({ key, date: new Date(`${key}T12:00:00`) }), empty);
    for (const c of sheet.querySelectorAll("canvas")) plates.observe(c);
    fold.scrollTop = 0;
  }
  async function load(key) {
    const id = ++serial;
    setDay(key);
    status.textContent = "Setting type…";
    fold.inert = search.disabled = refresh.disabled = true;
    try {
      const data = await edition(new Date(`${key}T12:00:00`), () => id === serial);
      if (id !== serial) return;
      issue = makeIssue(key, data, issue);
      section = front;
      selected = null;
      search.value = "";
      status.textContent = issue.errors.join(" · ");
      render(true);
    } catch {
      if (id !== serial) return;
      status.textContent = issue ? "Read failed · previous edition retained." : "Workspace read unavailable";
      if (issue) setDay(issue.key);
      else unavailable(key);
    } finally {
      if (id === serial) {
        fold.inert = refresh.disabled = false;
        search.disabled = !issue;
      }
    }
  }
  prev.onclick = () => load(offset(date.value, -1));
  next.onclick = () => load(offset(date.value, 1));
  today.onclick = () => load(dayKey(new Date()));
  refresh.onclick = () => load(date.value);
  date.onchange = () =>
    date.validity.valid && date.value ? load(date.value) : setDay(issue?.key ?? dayKey(new Date()));
  search.oninput = () => {
    selected = null;
    section = front;
    render();
  };
  root.addEventListener("keydown", (e) => {
    if (e.isComposing || e.key !== "Escape" || fold.inert) return;
    if (selected) returnToPage();
    else if (search.value) choose(front);
    else return;
    e.stopPropagation();
    e.preventDefault();
  });
  root.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.target.matches("input") || fold.inert) return;
    if (!selected || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const next = sequence[sequence.indexOf(selected) + (e.key === "ArrowLeft" ? -1 : 1)];
    e.preventDefault();
    if (next) read(next);
  });
  return (on) => {
    root.hidden = !on;
    if (!on) {
      serial++;
      plates.disconnect();
      return;
    }
    if (!issue) {
      void load(dayKey(new Date()));
      return;
    }
    setDay(issue.key);
    status.textContent = issue.errors.join(" · ");
    fold.inert = search.disabled = refresh.disabled = false;
    if (selected) {
      const tools = sheet.querySelector(".gz-actions");
      tools.replaceWith(readerTools(selected, api));
    }
    for (const c of sheet.querySelectorAll("canvas")) plates.observe(c);
  };
}
