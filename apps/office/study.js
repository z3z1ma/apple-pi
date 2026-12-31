import "./study.css";
import { lampSwitch } from "./reading-art.js";
import { dress } from "./study-art.js";
import { createSources } from "./study-data.js";
import { reader } from "./study-books.js";
import { createFinder } from "./study-find.js";
import { createNotes } from "./study-notes.js";

const layout = `<header class="st-head">
<div class="st-brand"><span>Library</span><strong>Research Table</strong></div>
<button class="st-index rd-catalogue" title="Find a paper to open">Catalogue</button>
<button class="st-pad" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5V3H3v18h16V11M7 13l-1 4 4-1L22 4l-3-3ZM16 4l3 3"/></svg>Notes</button>
<button class="st-settings" aria-label="Reading options and marginalia" title="Text size &amp; reading room" aria-expanded="false">Aa</button>
<button class="st-exit" title="Leave research table · Esc" aria-label="Leave research table">×</button>
<section class="st-tools" hidden><div>Text size<button aria-label="Smaller text">A−</button><button aria-label="Larger text">A+</button></div>
<button class="st-room"><strong>Reading room →</strong><span>Browse the full shelf, annotate papers and restore reading slips.</span></button></section>
</header>
<div class="st-work"><div class="st-books"></div>
<section class="st-empty" hidden><strong></strong><p></p><button>Browse catalogue</button></section>
<aside class="st-notes" hidden></aside></div>
<dialog class="st-picker" aria-label="Catalogue"><div class="st-finder" hidden></div></dialog>
<dialog class="st-history" aria-label="Compare editions"><header><div><small>Library　/　Editions</small><h2>Compare editions</h2></div><button aria-label="Close editions">×</button></header><p></p><div class="st-list"></div></dialog>
<div class="st-notice" role="status"></div>`;
const focus = (node) => node.focus({ preventScroll: true });
const edition = (card) => Number(card.ref.split("@").at(-1));

// Only the latest explicit choice can turn a page. Closing the picker or
// leaving the library invalidates even a read that is already on the wire.
function requests(table, q) {
  const status = q("notice");
  let token = 0,
    timer;
  function notice(text) {
    clearTimeout(timer);
    (table.querySelector("dialog[open]") ?? table).append(status);
    status.textContent = text;
    if (text)
      timer = setTimeout(() => {
        status.textContent = "";
      }, 5200);
  }
  function cancel() {
    token++;
    notice("");
  }
  async function read(get, apply, failed = notice) {
    const id = ++token;
    notice("");
    const wait = setTimeout(() => {
      if (token === id) notice("Reading the original…");
    }, 330);
    let result;
    try {
      result = await get();
    } catch (error) {
      if (token === id) {
        notice("");
        failed(error.message || "This paper could not be opened.");
      }
      return;
    } finally {
      clearTimeout(wait);
    }
    if (token !== id) return;
    notice("");
    apply(result);
  }
  return { notice, cancel, read };
}
function editions(q, sources, task, pair) {
  const history = q("history"),
    list = q("list");
  const close = () => {
    task.cancel();
    history.close();
  };
  history.querySelector("button").onclick = close;
  history.oncancel = () => task.cancel();
  function entry(card, current) {
    const button = document.createElement("button");
    const heading = document.createElement("strong"),
      body = document.createElement("span");
    heading.textContent = card.subtitle;
    body.textContent = card.body;
    button.append(heading, body);
    button.onclick = () =>
      task.read(
        () => sources.resolve(card.ref),
        (other) => {
          close();
          pair(edition(other) < edition(current) ? [other, current] : [current, other]);
        },
      );
    return button;
  }
  return (current) => {
    const intro = history.querySelector("p");
    intro.textContent = "Looking up neighboring editions…";
    list.replaceChildren();
    history.showModal();
    task.read(
      () => sources.versions(current.ref),
      (cards) => {
        const others = cards.filter((c) => c.ref !== current.ref);
        intro.textContent = others.length
          ? `Choose an edition to read alongside “${current.title}” (edition ${edition(current)}). Earlier text opens on the left.`
          : `No other readable editions near ${current.ref}.`;
        list.replaceChildren(...others.map((c) => entry(c, current)));
        list.scrollTop = 0;
      },
      (message) => {
        intro.textContent = message;
      },
    );
  };
}
function options(table, q, session, marginalia) {
  const tools = q("tools"),
    settings = q("settings");
  const [less, more] = tools.querySelectorAll("button");
  function resize(delta) {
    const size = Math.max(14, Math.min(24, (session.size ?? 18) + delta));
    table.style.setProperty("--rd-size", `${size}px`);
    less.disabled = size === 14;
    more.disabled = size === 24;
    session.size = size;
  }
  function show(on) {
    settings.setAttribute("aria-expanded", String(on));
    tools.hidden = !on;
  }
  less.onclick = () => resize(-1);
  more.onclick = () => resize(1);
  q("room").onclick = marginalia;
  settings.onclick = () => {
    show(tools.hidden);
    if (!tools.hidden) focus(less.disabled ? more : less);
  };
  function outside(e) {
    if (!tools.contains(e.target) && e.target !== settings) show(false);
  }
  table.onpointerdown = outside;
  table.addEventListener("focusin", outside);
  return {
    reset() {
      show(false);
      resize(0);
    },
    escape() {
      if (tools.hidden) return false;
      show(false);
      focus(settings);
      return true;
    },
  };
}
function pad(q, api, task, reopen) {
  const toggle = q("pad"),
    aside = q("notes");
  function show(on) {
    aside.hidden = !on;
    toggle.setAttribute("aria-expanded", String(on));
  }
  function closeNotes() {
    show(false);
    focus(toggle);
  }
  const notes = createNotes(aside, { ...api, notice: task.notice, closeNotes }, { reopen });
  toggle.onclick = () => {
    show(aside.hidden);
    if (!aside.hidden) notes.focus();
  };
  return {
    show,
    quote(quote) {
      show(true);
      notes.add(quote);
    },
    escape() {
      if (aside.hidden || (!q("books").hidden && q("books").getClientRects().length)) return false;
      closeNotes();
      return true;
    },
  };
}
function catalogue(q, api, sources, task, active, open) {
  const picker = q("picker");
  const finder = createFinder(q("finder"), {
    ...api,
    sources: sources.list,
    resolve: sources.resolve,
    versions: sources.versions,
    active,
    open,
    cancelRead: task.cancel,
    close,
  });
  function close() {
    if (!picker.open) return;
    task.cancel();
    finder.hide();
    picker.close();
  }
  picker.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  return {
    close,
    choose(slot) {
      task.cancel();
      picker.showModal();
      finder.show(slot);
    },
    refresh() {
      if (picker.open) finder.refresh();
    },
  };
}
function placement(books, card, slot) {
  const next = books.slice();
  const here = next.findIndex((c) => c.ref === card.ref);
  if (here >= 0 && here !== slot) next.reverse();
  else next[slot] = card;
  return next.filter(Boolean);
}
function shelves(q, task, api, sources) {
  let books = [],
    active = 0,
    lastShelf;
  const notes = pad(q, api, task, reopen);
  const finder = catalogue(q, api, sources, task, () => books, open);
  const compare = editions(q, sources, task, (cards) => {
    show(cards, 1);
    deck.focus();
  });
  const deck = reader(q("books"), {
    ...api,
    choose: (slot) => finder.choose(slot),
    quote: (quote) => notes.quote(quote),
    notice: task.notice,
    focus(ref) {
      active = Math.max(
        0,
        books.findIndex((c) => c.ref === ref),
      );
    },
    compare(ref) {
      compare(books.find((c) => c.ref === ref));
    },
  });
  const empty = q("empty");
  q("index").onclick = () => finder.choose(books.length < 2 ? books.length : active);
  empty.querySelector("button").onclick = () => finder.choose(0);
  q("picker").onclose = () => {
    // Opening the catalogue may have interrupted initial loading.
    if (books.length || !empty.isConnected || q("picker").open) return;
    lastShelf = undefined;
    refresh();
  };
  function show(cards, index) {
    books = cards;
    active = index;
    empty.hidden = !!books.length;
    q("books").hidden = !books.length;
    if (books.length) deck.show(books, index);
  }
  function reveal(card, slot, start, end) {
    const next = placement(books, card, slot);
    const index = next.findIndex((c) => c.ref === card.ref);
    if (!q("books").getClientRects().length) notes.show(false);
    show(next, index);
    deck.focus();
    if (start != null)
      requestAnimationFrame(() => {
        if (books === next && q("books").isConnected) deck.reveal(card.ref, start, end);
      });
  }
  function open(card, slot, locate) {
    task.read(
      () => sources.resolve(card.ref),
      (paper) => {
        const hit = locate(paper);
        finder.close();
        reveal(paper, slot, hit?.start, hit?.end);
      },
    );
  }
  function reopen(quote) {
    const here = books.findIndex((c) => c.ref === quote.ref);
    task.read(
      () => sources.resolve(quote.ref),
      (card) => {
        if (card.field !== quote.field || card.body.slice(quote.start, quote.end) !== quote.text) {
          task.notice("The passage could not be verified. Your extract is unchanged.");
          return;
        }
        reveal(card, here < 0 ? active : here, quote.start, quote.end);
      },
    );
  }
  function blank(title, detail) {
    show([], 0);
    empty.querySelector("strong").textContent = title;
    empty.querySelector("p").textContent = detail;
  }
  // A carried item can be a valid reference without any readable prose.
  // Try at most two further catalogue entries, never a shelf-wide fetch.
  function start(refs, cards = []) {
    const batch = refs.slice(0, 2 - cards.length);
    task.read(
      () => Promise.allSettled(batch.map(sources.resolve)),
      (results) => {
        const found = cards.concat(results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])));
        if (found.length < 2 && refs.length > batch.length) return start(refs.slice(batch.length), found);
        if (!found.length) return blank("Could not open these papers", results[0].reason.message);
        show(found, 0);
        if (found.length < batch.length + cards.length)
          task.notice("One paper was unavailable. Choose another from the catalogue.");
      },
    );
  }
  function refresh() {
    if (q("picker").open) return finder.refresh();
    if (books.length) return;
    const refs = sources
      .list()
      .slice(0, 4)
      .map((c) => c.ref);
    const key = refs.join(" ");
    if (lastShelf === key) return;
    lastShelf = key;
    if (!refs.length) return blank("Choose a paper", "Browse the shelf or look up an exact workspace reference.");
    blank("Opening the library…", "Checking the original papers.");
    start(refs);
  }
  return {
    notes,
    refresh,
    find() {
      if (!books.length) return finder.choose(0);
      if (!q("books").getClientRects().length) notes.show(false);
      deck.find();
    },
    resume() {
      if (books.length) show(books, active);
      else {
        lastShelf = undefined;
        refresh();
      }
    },
    suspend() {
      finder.close();
      q("history").close();
      task.cancel();
    },
  };
}

// This desk lives only in this instance. In particular, never pass a quote,
// synthesis or source body into the reading-room bookmark or slip exporter.
export function research(root, api, session, marginalia) {
  const table = document.createElement("div");
  table.className = "st-table";
  table.innerHTML = layout;
  dress(table);
  const q = (cls) => table.querySelector(`.st-${cls}`);
  const tools = options(table, q, session, marginalia);
  q("exit").onclick = api.close;
  const shelf = shelves(q, requests(table, q), api, createSources(api));
  let first = true;
  function shortcut(e) {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "f") return false;
    shelf.find();
    return true;
  }
  table.onkeydown = (e) => {
    if (e.defaultPrevented || e.isComposing || table.querySelector("dialog[open]")) return;
    if (shortcut(e) || (e.key === "Escape" && (tools.escape() || shelf.notes.escape()))) {
      e.stopPropagation();
      e.preventDefault();
    }
  };
  return {
    refresh: shelf.refresh,
    attach() {
      root.append(table);
      q("head").prepend(lampSwitch(root, session));
      tools.reset();
      if (first) shelf.notes.show(table.clientWidth >= 1140);
      first = false;
      shelf.resume();
      focus(q("index"));
    },
    detach() {
      shelf.suspend();
      table.querySelector(".rd-lamp")?.remove();
      table.remove();
    },
  };
}
