import "./theatre.css";
import { localId } from "./workspace.js";
import { el, btn } from "./theatre-ui.js";
import { lobby, editions } from "./theatre-lobby.js";
import { createEditor } from "./theatre-editor.js";
import { createSources } from "./theatre-source.js";
import { createTheatreStore } from "./theatre-store.js";
import { present } from "./theatre-stage.js";
import { reader } from "./theatre-reader.js";

function discard(root, deck, remove) {
  const dialog = el("dialog", "th-discard private-surface");
  dialog.setAttribute("aria-label", "Discard private draft");
  const buttons = el("footer");
  buttons.append(
    btn("Keep draft", () => dialog.close()),
    btn(
      "Discard draft",
      () => {
        dialog.close();
        remove();
      },
      "th-danger",
    ),
  );
  dialog.append(
    el("h2", "", `Discard “${deck.title || "Untitled talk"}”?`),
    el("p", "", "This cannot be undone. Any shared editions will stay in the theatre."),
    buttons,
  );
  dialog.onclose = () => dialog.remove();
  root.append(dialog);
  dialog.showModal();
}

function blank() {
  return { id: localId(), title: "", body: "", notes: "", layout: "auto" };
}

// The public edition is a snapshot, never the editor's backing object. Give
// the new talk its own identity right through the sequence of slide IDs.
function copy(deck) {
  const title = `Copy of ${deck.title}`.slice(0, 120).replace(/[\uD800-\uDBFF]$/, "");
  return {
    title,
    theme: deck.theme,
    slides: structuredClone(deck.slides).map((s) => ({ ...s, id: localId(), notes: "" })),
  };
}

function focusPage(page) {
  if (!page.contains(document.activeElement)) page.querySelector("button:enabled")?.focus({ preventScroll: true });
}

export function theatre(root, api) {
  root.classList.add("private-surface");
  const page = el("div", "th-page");
  root.append(page);
  const store = createTheatreStore();
  const sources = createSources(root, api);
  const drafts = [];
  const positions = new WeakMap();
  let version = 0,
    current,
    editor,
    stage;

  function reset() {
    version++;
    current = null;
    sources.close();
    stage?.close();
    store.close();
    root.querySelector(".th-discard")?.close();
    editor?.destroy();
    editor = null;
    page.replaceChildren();
  }
  function create({ slides = [blank()], title = "Untitled talk", theme = "folio" } = {}, index = 0) {
    const deck = { id: localId(), title: title.replace(/[\r\n]+/g, " "), theme, slides };
    drafts.unshift(deck);
    positions.set(deck, index);
    open(deck);
  }
  function remove(deck) {
    discard(root, deck, () => {
      const i = drafts.indexOf(deck);
      if (i >= 0) drafts.splice(i, 1);
      home();
    });
  }
  function home() {
    reset();
    const programme = lobby({
      drafts,
      shared: [],
      loading: true,
      open,
      remove,
      exit: api.close,
      create: (theme) => create({ theme }),
      importSlides: () =>
        sources.pick((slides) => {
          const first = slides.find((slide) => slide.source?.local === false && slide.title.trim());
          create({ slides, title: first?.title });
        }),
    });
    page.append(programme);
    focusPage(page);
    // Only replace the shared shelf. A slow read must not interrupt a
    // private action or put the theatre back over an editor or a show.
    async function refresh(event) {
      const button = event?.currentTarget;
      if (button) button.disabled = true;
      const ticket = version;
      let shared = [],
        error;
      try {
        shared = await store.load();
      } catch {
        error = "Shared talks could not be refreshed.";
      }
      if (ticket !== version) return;
      const section = editions({ shared, error, open, retry: refresh });
      const old = programme.querySelector(".th-editions");
      const starters = programme.querySelector(".th-starters");
      const focused = old.contains(document.activeElement);
      old.remove();
      if (drafts.length || shared.length) starters.before(section);
      else starters.after(section);
      if (focused || (button && document.activeElement === document.body))
        section.querySelector("button").focus({ preventScroll: true });
    }
    void refresh();
  }
  function play(index, go) {
    const deck = current;
    stage = present({
      root,
      deck,
      index,
      reduced: api.getReduced(),
      onInspect: (slide) => sources.inspect(slide, deck),
      onClose: (i) => {
        stage = null;
        if (current !== deck) return;
        if (i !== index) go(i);
        focusPage(page);
      },
    });
  }
  function edit(deck) {
    function go(i) {
      positions.set(deck, i);
      editor.show(deck, i);
      focusPage(page);
    }
    editor = createEditor(page, {
      changed: (d, i) => positions.set(d, i),
      pick: (i) =>
        sources.pick((slides) => {
          if (current !== deck) return;
          deck.slides.splice(i + 1, 0, ...slides);
          go(i + 1);
        }, 80 - deck.slides.length),
      inspect: (slide) => sources.inspect(slide, deck),
      play: (i) => play(i, go),
      review: () => store.review(root, deck, open),
      exit: home,
    });
    go(positions.get(deck) ?? 0);
  }
  function open(deck) {
    reset();
    current = deck;
    if (deck.revision == null) return edit(deck);
    const go = reader(page, deck, {
      exit: home,
      play: (i) => play(i, go),
      fork: (i) => create(copy(deck), i),
      inspect: (slide) => sources.inspect(slide, deck),
    });
    focusPage(page);
  }
  function back(e) {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    if (e.repeat) return;
    if (current) home();
    else api.close();
  }
  root.addEventListener("keydown", (e) => {
    e.stopPropagation();
    back(e);
  });
  // WebKit leaves focus on the document on mouse clicks. Remember the
  // invoking control before showModal() so native focus return still works.
  root.addEventListener(
    "click",
    (e) => {
      if (document.activeElement === document.body) e.target.closest("button")?.focus({ preventScroll: true });
    },
    true,
  );
  function fallback(e) {
    if (!root.inert && e.target === document.body) back(e);
  }
  return (on) => {
    if (on) {
      window.addEventListener("keydown", fallback, true);
      home();
    } else {
      window.removeEventListener("keydown", fallback, true);
      reset();
    }
  };
}
