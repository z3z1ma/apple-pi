import "./roundtable.css";
import { btn, el } from "./roundtable-ui.js";
import { roster, exchanges } from "./roundtable-data.js";
import { createTable } from "./roundtable-table.js";
import { createCrew } from "./roundtable-crew.js";
import { createReader } from "./roundtable-reader.js";
import { createMinutes } from "./roundtable-minutes.js";

function sameSeats(a, b) {
  return a.length === b.length && a.every(({ id, name }, i) => id === b[i].id && name === b[i].name);
}
function involves(message, agent) {
  return !agent || message.from.id === agent.id || message.to.some(({ id }) => id === agent.id);
}
function choose(m) {
  const matches = (message) => involves(message, m.speaker);
  return (
    m.messages.find((message) => message.id === m.selected?.id && matches(message)) ?? m.messages.find(matches) ?? null
  );
}
function merge(m, page, earlier) {
  if (earlier) return { messages: m.messages.concat(page.messages), more: page.more, nextBefore: page.nextBefore };
  // Only splice an older tail onto a refreshed head when we can prove
  // overlap. A sparse page can have a cursor but no matching messages.
  const overlap = page.more && m.messages.some((msg) => msg.id >= page.nextBefore);
  if (!overlap) return page;
  const older = m.messages.filter((msg) => msg.id < page.nextBefore);
  return { messages: page.messages.concat(older), readAt: page.readAt, nextBefore: m.nextBefore, more: m.more };
}
function emptyHistory() {
  return {
    messages: [],
    readAt: null,
    more: false,
    nextBefore: null,
    selected: null,
    speaker: null,
    loading: false,
    loadingMore: false,
  };
}
function reads(m, api, paint) {
  let rosterError = "",
    mailError = "",
    sequence = 0;
  async function loadCrew() {
    if (m.loadingCrew) return;
    m.loadingCrew = true;
    rosterError = "";
    paint();
    try {
      const all = await roster();
      m.all = all.map((agent) => ({ ...agent, style: api.getStyle(agent.id) }));
    } catch (e) {
      rosterError = `Could not refresh seats. ${e.message}`;
    }
    m.loadingCrew = false;
    paint();
  }
  function busy(earlier) {
    return m.loading || m.loadingMore || !m.crew.length || (earlier && !m.more);
  }
  async function load(earlier = false) {
    if (busy(earlier)) return;
    const ticket = ++sequence;
    m.loadingMore = earlier;
    m.loading = !earlier;
    mailError = "";
    paint();
    try {
      const page = await exchanges(m.crew, earlier ? m.nextBefore : null);
      if (ticket !== sequence) return;
      Object.assign(m, merge(m, page, earlier));
      m.selected = choose(m);
    } catch (e) {
      if (ticket !== sequence) return;
      mailError = `Could not load ${earlier ? "earlier " : ""}messages. ${e.message}`;
    }
    m.loading = m.loadingMore = false;
    paint();
  }
  function seat(crew) {
    if (sameSeats(crew, m.crew)) return paint();
    ++sequence;
    Object.assign(m, emptyHistory(), { crew });
    load();
  }
  return {
    seat,
    more: () => load(true),
    refresh: () => (m.editing ? loadCrew() : load()),
    error: () => (m.editing ? rosterError : mailError),
  };
}
const snapshot = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
function status(m) {
  if (m.editing) return m.loadingCrew ? "Reading roster…" : `${m.all.length} agents in roster`;
  if (m.loading) return "Reading messages…";
  if (m.loadingMore) return "Reading earlier messages…";
  return m.readAt ? `Snapshot · ${snapshot.format(new Date(m.readAt))}` : "No snapshot";
}
function announce(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
function header(root, actions) {
  const bar = el("header", "rt-bar"),
    brand = el("div", "rt-brand"),
    nav = el("nav", "rt-nav");
  brand.append(el("h1", null, "Roundtable"), el("span", null, "Local view · No invitations"));
  const seats = btn("Seats", () => actions.open("crew")),
    reader = btn("Exchanges", () => actions.open("reader")),
    minutes = btn("Minutes", () => actions.open("minutes"));
  const amount = el("span", "rt-amount");
  minutes.append(amount);
  nav.setAttribute("aria-label", "Roundtable pages");
  nav.append(seats, reader, minutes);
  const update = btn("↻", actions.refresh, "rt-update"),
    exit = btn("×", actions.close, "rt-exit");
  exit.title = "Close Roundtable · Keep this table until Office closes";
  exit.setAttribute("aria-label", "Close Roundtable");
  bar.append(brand, nav, update, exit);
  const foot = el("footer", "rt-foot"),
    time = el("span", "rt-time"),
    fold = btn("Hide table", actions.fold, "rt-fold");
  time.role = "status";
  const note = el("span", "rt-session", "Seats and notes last until Office closes");
  foot.append(time, note, fold);
  const warning = el("div", "rt-warning");
  warning.role = "alert";
  root.append(bar, warning, foot);
  return (m, dirty) => {
    seats.setAttribute("aria-pressed", String(m.editing));
    reader.setAttribute("aria-pressed", String(!m.editing && m.pane === "reader"));
    minutes.setAttribute("aria-pressed", String(!m.editing && m.pane === "minutes"));
    reader.disabled = minutes.disabled = dirty || !m.crew.length;
    amount.textContent = m.quotes.length ? String(m.quotes.length) : "";
    update.disabled = m.editing ? m.loadingCrew : m.loading || m.loadingMore;
    update.title = m.editing ? "Refresh roster" : "Refresh messages";
    update.setAttribute("aria-label", update.title);
    announce(time, status(m));
    fold.hidden = m.editing;
    fold.textContent = m.folded ? "Show table" : "Hide table";
    fold.setAttribute("aria-expanded", String(!m.folded));
    announce(warning, m.error);
  };
}
function escape(root, m, actions) {
  function back() {
    if (m.editing && m.crew.length) return actions.open(m.pane);
    if (!m.editing && m.pane === "minutes") return actions.open("reader");
    actions.close();
  }
  return (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || root.inert || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    if (e.isComposing || e.repeat) return;
    if (e.target.matches("textarea, input, select")) return e.target.blur();
    back();
  };
}
function mount(root, api) {
  const compact = matchMedia("(width < 540px) and (height < 545px)");
  const m = {
    ...emptyHistory(),
    all: [],
    crew: [],
    editing: true,
    pane: "reader",
    active: false,
    folded: compact.matches,
    loadingCrew: false,
  };
  const narrow = matchMedia("(width < 920px)");
  let working = [];
  const data = reads(m, api, paint);
  function open(view) {
    if (view === "crew") {
      if (m.editing) return;
      working = m.crew;
      m.editing = true;
    } else {
      if (!m.crew.length) return;
      m.pane = view;
      m.editing = false;
    }
    paint();
  }
  function preview(seats) {
    working = seats.slice();
    decorate();
  }
  function select(message) {
    m.selected = message;
    paint();
  }
  const actions = {
    open,
    preview,
    select,
    close: api.close,
    getReduced: api.getReduced,
    crew(agents) {
      m.editing = false;
      m.pane = "reader";
      m.folded = compact.matches;
      data.seat(agents.slice());
    },
    reveal(message) {
      m.speaker = null;
      m.selected = message;
      open("reader");
      reader.reveal(message);
    },
    speaker(agent) {
      m.speaker = agent;
      m.selected = choose(m);
      open("reader");
    },
    more: data.more,
    refresh: data.refresh,
    add: (quote) => minutes.add(quote),
    quotes(quotes) {
      m.quotes = quotes;
      paint();
    },
    fold() {
      m.folded = !m.folded;
      paint();
    },
  };
  const top = header(root, actions);
  const stage = el("div", "rt-stage");
  root.append(stage);
  function panel(name, create) {
    const node = el("section", `rt-panel rt-slot-${name}`);
    stage.append(node);
    const view = create(node, actions);
    return {
      ...view,
      draw(on, model) {
        node.hidden = !on;
        view.show({ ...model, visible: m.active && on });
      },
    };
  }
  const table = panel("table", createTable),
    picker = panel("seats", createCrew),
    reader = panel("reader", createReader),
    minutes = panel("minutes", createMinutes);
  m.quotes = minutes.getQuotes();
  function decorate() {
    top(m, m.editing && !sameSeats(working, m.crew));
    const visible = !narrow.matches || (!m.editing && !m.folded);
    stage.classList.toggle("rt-single", !visible);
    table.draw(visible, m.editing ? { ...m, crew: working, selected: null, speaker: null } : m);
  }
  function paint() {
    m.reduced = api.getReduced();
    m.error = data.error();
    decorate();
    picker.draw(m.editing, m);
    reader.draw(!m.editing && m.pane === "reader", m);
    minutes.draw(!m.editing && m.pane === "minutes", m);
  }
  const key = escape(root, m, actions);
  let started = false;
  return (on) => {
    m.active = on;
    root.hidden = !on;
    if (on) {
      document.addEventListener("keydown", key);
      narrow.addEventListener("change", paint);
    } else {
      document.removeEventListener("keydown", key);
      narrow.removeEventListener("change", paint);
    }
    if (on && !started) {
      started = true;
      data.refresh();
    } else paint();
  };
}

// A table lives in this Office instance. Leaving the room doesn't clear its
// notebook or trigger any new reads; neither do we persist private excerpts.
export function roundtable(root, api) {
  let show;
  return (on) => {
    if (on) show ??= mount(root, api);
    show?.(on);
  };
}
