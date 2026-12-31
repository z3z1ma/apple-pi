import "./bindery.css";
import { el, button } from "./panes.js";
import { sheet, confirmCut, clippings, illustrations } from "./bindery-clips.js";
import { press } from "./bindery-press.js";
import { shelf, reviewBook, canOpen } from "./bindery-store.js";

const layout = `
  <div class="bd-bar">
    <h1><svg viewBox="0 0 56 44" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 10Q18 8 28 18Q38 8 53 10V36Q40 34 28 42Q16 34 3 36ZM8 5Q20 5 28 15Q36 5 48 5M28 18V42M18 31Q5 24 13 19T31 26T43 21L31 4M35 6L29 1L31 9"/></svg>The Bindery</h1>
    <div class="bd-nav"><button class="bd-key bd-edit">Write</button><button class="bd-key bd-read">Read</button></div>
    <span class="bd-status"></span>
    <button class="bd-key bd-shelf">Shared shelf</button>
    <button class="bd-key bd-review">Review to share…</button>
    <button class="bd-key bd-exit" aria-label="Leave bindery" title="Leave bindery · Esc">×</button>
  </div>
  <div class="bd-bench">
    <div class="bd-pad">
      <div class="bd-list" aria-label="Chapters"></div>
      <div class="bd-editor"></div>
      <div class="bd-stamp">Private draft · Lost on reload, including pictures.</div>
    </div>
    <div class="bd-proof"></div>
  </div>`;
const key = (title, action, extra = "") => button(title, action, `bd-key ${extra}`);
const folio = (n) => String(n).padStart(2, "0");
const limit = 24;
function field(page, name, max, hint, update) {
  const box = el("label", `bd-field bd-${name}`),
    meter = el("span", "bd-tag"),
    input = el(name === "title" ? "input" : "textarea", "");
  const label =
    name === "text" ? "Your writing" : name === "title" ? (page.pages ? "Book title" : "Chapter title") : "Caption";
  input.value = page[name];
  input.maxLength = max;
  input.placeholder = hint;
  input.setAttribute("aria-label", label);
  const show = () => {
    meter.textContent = `${label}   ·   ${input.value.length} / ${max}`;
  };
  input.oninput = () => {
    page[name] = input.value;
    show();
    update(name);
  };
  show();
  box.append(meter, input);
  return box;
}
function cloth(book, update) {
  const group = el("div", "bd-row");
  for (const color of ["pine", "ink", "clay", "plum"]) {
    const swatch = key(
      color,
      () => {
        book.cover = color;
        for (const item of group.children) item.setAttribute("aria-pressed", String(item === swatch));
        update();
      },
      "bd-swatch",
    );
    swatch.dataset.cloth = color;
    swatch.setAttribute("aria-pressed", String(book.cover === color));
    group.append(swatch);
  }
  return group;
}
function attached(page, remove) {
  const card = el("div", "bd-attached");
  if (page.image) {
    const small = el("canvas", "");
    const scale = 170 / Math.max(page.image.width, page.image.height);
    small.width = Math.max(1, Math.round(scale * page.image.width));
    small.height = Math.max(1, Math.round(scale * page.image.height));
    small.getContext("2d").drawImage(page.image, 0, 0, small.width, small.height);
    card.append(small, el("span", "bd-detail", "Illustration · Local only"));
  } else {
    card.append(
      el("div", "bd-quote", page.quote),
      el("div", "bd-detail", `${page.local ? "Local only · " : ""}${page.ref}`),
    );
  }
  card.append(key("Detach", remove));
  return card;
}
// Only pan the tab strip. Scrolling ancestors would pull a narrow-screen
// reader away from the book on every turn.
function reveal(list) {
  const current = list.querySelector("[aria-current]");
  if (!current || !list.clientWidth) return;
  if (current === list.firstChild) {
    list.scrollLeft = 0;
    return;
  }
  const gap = list.firstChild.offsetWidth + 20;
  const left = current.offsetLeft - list.scrollLeft;
  if (left < gap) list.scrollLeft += left - gap;
  else if (left + current.offsetWidth > list.clientWidth - 12)
    list.scrollLeft += left + current.offsetWidth - list.clientWidth + 12;
}
function sortable(list, book, selected, select, move) {
  let from = null;
  list.replaceChildren(key("Cover", () => select(0)));
  book.pages.forEach((page, i) => {
    const row = key("", () => select(i + 1));
    row.append(el("b", "", folio(i + 1)), el("span", "", page.title || "Untitled"));
    row.title = `${page.title || "Untitled"} · Drag to reorder`;
    row.draggable = true;
    row.ondragstart = (e) => {
      from = i;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", folio(i + 1));
    };
    row.ondragover = (e) => {
      if (from === null) return;
      e.preventDefault();
      row.classList.add("bd-over");
    };
    row.ondragleave = () => row.classList.remove("bd-over");
    row.ondragend = () => {
      from = null;
    };
    row.ondrop = (e) => {
      e.preventDefault();
      row.classList.remove("bd-over");
      if (from !== null) move(from, i);
    };
    list.append(row);
  });
  const current = list.children[selected];
  current.setAttribute("aria-current", "page");
  reveal(list);
}
async function browse(root, store, read) {
  const { body, finish } = sheet(root, "Shared shelf");
  body.textContent = "Reading the shelf…";
  try {
    const books = await store.load();
    body.replaceChildren(
      el(
        "div",
        "bd-detail",
        books.length
          ? "Text editions · Reading a book leaves your draft intact."
          : "No books yet. Review your draft to share a text edition.",
      ),
    );
    for (const [index, book] of books.entries()) {
      const row = button(
        "",
        () => {
          finish();
          read(book);
        },
        "bd-result bd-edition",
      );
      row.dataset.cloth = book.cover;
      row.append(
        el("strong", "", book.title),
        el(
          "span",
          "bd-detail",
          `No. ${folio(books.length - index)} · ${book.pages.length} ${book.pages.length === 1 ? "chapter" : "chapters"}`,
        ),
      );
      body.append(row);
    }
  } catch (err) {
    body.textContent = err.message;
  }
}
export function bindery(root, api) {
  root.innerHTML = layout;
  const get = (cls) => root.querySelector(`.bd-${cls}`),
    editor = get("editor"),
    list = get("list"),
    store = shelf();
  const book = { title: "", cover: "pine", pages: [] };
  let chapter = 0,
    reading = false,
    edition,
    reader,
    cancelReview,
    timer,
    arrival;
  const resize = new ResizeObserver(() => reveal(list));
  list.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = [...list.children].indexOf(e.target);
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: book.pages.length }[e.key];
    if (next >= 0 && next <= book.pages.length) select(next);
  };
  const room = () => book.pages.length < limit;
  function refresh(writing = false) {
    cancelAnimationFrame(timer);
    reader.show(edition ?? book, edition ? 0 : chapter, { writing });
  }
  function changed(name) {
    if (chapter && name === "title") {
      const row = list.children[chapter];
      row.lastChild.textContent = book.pages[chapter - 1].title || "Untitled";
      row.title = `${row.lastChild.textContent} · Drag to reorder`;
      reveal(list);
    }
    cancelAnimationFrame(timer);
    timer = requestAnimationFrame(() => refresh(name !== "caption"));
  }
  function select(index) {
    chapter = index;
    write();
    list.children[index].focus({ preventScroll: true });
    refresh();
  }
  function move(from, to) {
    const [page] = book.pages.splice(from, 1);
    book.pages.splice(to, 0, page);
    select(to + 1);
  }
  function add(attachment) {
    if (!room()) return api.notice("One book holds 24 chapters");
    book.pages.push({ title: "", text: "", caption: "", ...attachment });
    select(book.pages.length);
    editor.querySelector("input").focus();
  }
  function drop() {
    confirmCut(
      root,
      `Remove chapter ${folio(chapter)}?`,
      "Its writing and attachments will be lost from this draft.",
      () => {
        book.pages.splice(chapter - 1, 1);
        select(Math.min(chapter, book.pages.length));
      },
    );
  }
  function tools() {
    const row = el("div", "bd-row"),
      addPage = key("+ Chapter", () => add(), "bd-main");
    addPage.disabled = !room();
    row.append(addPage);
    if (chapter) {
      const prev = key("Earlier", () => move(chapter - 1, chapter - 2)),
        next = key("Later", () => move(chapter - 1, chapter));
      prev.disabled = chapter === 1;
      next.disabled = chapter === book.pages.length;
      row.append(prev, next, key("Remove", drop));
    }
    return row;
  }
  function insert(page) {
    function place(attachment) {
      if (!page) return add(attachment);
      Object.assign(page, attachment);
      select(chapter);
    }
    const row = el("div", "bd-row");
    row.append(
      key("Clip from bag", () => clippings(root, api, place)),
      key("Photos & prints", () => illustrations(root, api, place)),
    );
    return row;
  }
  function cover() {
    editor.append(
      field(book, "title", 120, "Name your book…", changed),
      el("div", "bd-tag", "Bookcloth"),
      cloth(book, () => refresh()),
    );
    if (room())
      editor.append(el("div", "bd-tag", book.pages.length ? "Add a chapter" : "Begin with…"), tools(), insert());
    editor.append(
      el(
        "div",
        "bd-detail",
        "Turn the pages to edit a chapter. Drag tabs to reorder. Choose Read to hide the tools and leaf through your book.",
      ),
    );
    if (book.pages.length || book.title)
      editor.append(
        key("New book…", () =>
          confirmCut(
            root,
            "Remove this draft?",
            "Start again with a blank book. Published editions will not change.",
            () => {
              book.title = "";
              book.pages = [];
              book.cover = "pine";
              select(0);
            },
          ),
        ),
      );
  }
  function write() {
    sortable(list, book, chapter, select, move);
    editor.replaceChildren();
    editor.scrollTop = 0;
    if (!chapter) return cover();
    const page = book.pages[chapter - 1];
    editor.append(tools(), field(page, "title", 120, `Chapter ${folio(chapter)}`, changed));
    if (page.image || page.quote)
      editor.append(
        attached(page, () =>
          confirmCut(root, "Detach this insert?", "Your writing and caption will stay.", () => {
            delete page.image;
            delete page.quote;
            delete page.ref;
            delete page.local;
            select(chapter);
          }),
        ),
      );
    else editor.append(insert(page));
    editor.append(
      field(page, "caption", 300, "A note beneath the plate…", changed),
      field(page, "text", 2000, "What would you like to remember?", changed),
    );
  }
  function mode(read, shared) {
    reading = read;
    edition = shared;
    get("pad").hidden = reading;
    get("bench").classList.toggle("bd-full", reading);
    get("edit").setAttribute("aria-pressed", String(!reading));
    get("edit").textContent = shared ? "My draft" : "Write";
    get("read").setAttribute("aria-pressed", String(reading));
    get("review").hidden = !!shared;
    get("status").textContent = shared ? "Shared edition" : "Window draft";
    get("bench").scrollTop = 0;
    if (!read) write();
    refresh();
    if (read) get("proof").querySelector(".bp-volume").focus({ preventScroll: true });
  }
  get("edit").onclick = () => mode(false);
  get("read").onclick = () => {
    if (!reading) mode(true);
  };
  get("exit").onclick = api.close;
  get("shelf").onclick = () => browse(root, store, (b) => mode(true, b));
  get("review").onclick = () => {
    cancelReview = reviewBook(root, store, book, () => api.notice("Text edition published · Shared shelf"));
  };
  root.onkeydown = (e) => {
    if (e.key !== "Escape" || !reading || root.querySelector("dialog[open]")) return;
    e.preventDefault();
    mode(false);
    get("edit").focus();
  };
  async function onOpen(ref) {
    if (!canOpen(ref)) return;
    try {
      await window.applePi.open(ref);
    } catch {
      api.notice("Source unavailable");
    }
  }
  function onTurn(index) {
    cancelAnimationFrame(timer);
    if (edition) return;
    chapter = index;
    if (!reading) write();
  }
  function clear() {
    resize.disconnect();
    arrival?.disconnect();
    cancelReview?.();
    cancelReview = null;
    cancelAnimationFrame(timer);
    for (const dialog of root.querySelectorAll("dialog[open]")) dialog.close();
    reader?.destroy();
    reader = null;
  }
  return function show(on, card) {
    clear();
    if (!on) return;
    resize.observe(list);
    reader = press(get("proof"), { onOpen, onTurn, getReduced: api.getReduced });
    mode(false);
    if (!card) return;
    function clip() {
      if (root.inert) return;
      arrival.disconnect();
      if (room()) clippings(root, api, add, card);
      else api.notice("One book holds 24 chapters");
    }
    arrival = new MutationObserver(clip);
    arrival.observe(root, { attributes: true, attributeFilter: ["inert"] });
    clip();
  };
}
