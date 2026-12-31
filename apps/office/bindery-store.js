import "./bindery-store.css";
import { el, button } from "./panes.js";

const key = "journal/shelf";
const format = "office-journal/1";
const covers = ["pine", "ink", "clay", "plum"];
const maxBytes = 3 * 1024 * 1024;
const changed = "The shelf changed. Reopen the review before publishing.";
const damaged = "The shared shelf is unreadable. Nothing was replaced.";
const unavailable = "The shared shelf is unavailable. Your draft is still here.";

// Shared pages are data, never routes or app markup. Permit only the internal
// citations that can be produced by the Office paper drawers.
const localAddress = [
  /^(?:task|run|observation|message):[1-9]\d*$/,
  /^decision:[1-9]\d*@[1-9]\d*$/,
  /^state:workspace\/(?:ideas|direction\/live)\/[a-z0-9][a-z0-9-]{0,79}@[1-9]\d*$/,
  /^agent:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/,
  /^entry:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/[\w-]+$/,
];
export function canOpen(ref) {
  return typeof ref === "string" && ref.length <= 2048 && localAddress.some((pattern) => pattern.test(ref));
}
function check(ok, message = damaged) {
  if (!ok) throw Error(message);
}
function fields(value, allowed) {
  check(
    value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((k) => allowed.includes(k)),
  );
}
function text(value, max, name) {
  check(
    typeof value === "string" && value.length <= max,
    `${name} must be at most ${max.toLocaleString()} characters.`,
  );
  check(
    value.isWellFormed() && !/[\p{Cc}\u202a-\u202e]/u.test(value.replace(/[\r\n\t]/g, "")),
    `${name} contains invalid or hidden control characters.`,
  );
  return value;
}
function source(p, out) {
  if (p.local === true || (p.ref === undefined && p.quote === undefined)) return;
  check(canOpen(p.ref), "This source cannot be cited in a shared edition. Remove the clipping first.");
  out.ref = p.ref;
  out.quote = text(p.quote, 2000, "Clipping");
  check(out.quote.trim(), "A clipping needs a passage.");
}
function chapter(p, index, shared) {
  if (shared) fields(p, ["title", "text", "caption", "ref", "quote"]);
  check(p.local === undefined || typeof p.local === "boolean");
  const out = {
    title: text(p.title, 120, "Chapter title"),
    text: text(p.text, 2000, "Chapter text"),
    caption: text(p.caption, 300, "Caption"),
  };
  source(p, out);
  check(
    out.title.trim() || out.text.trim() || out.caption.trim() || out.quote,
    `Add text or a caption to chapter ${index + 1}. Pictures and local clippings stay in the draft.`,
  );
  return Object.freeze(out);
}
// Construct exactly the data displayed in review. In particular, never spread
// a draft into shared state: even a canvas can have a custom toJSON method.
function edition(book, shared = false) {
  if (shared) fields(book, ["title", "cover", "pages"]);
  const title = text(book.title, 120, "Title");
  check(title.trim(), "Give your book a title before publishing.");
  check(covers.includes(book.cover), "Choose a cover for your book.");
  check(Array.isArray(book.pages) && book.pages.length >= 1 && book.pages.length <= 24, "A book needs 1–24 chapters.");
  const pages = Array.from(book.pages, (page, i) => chapter(page, i, shared));
  return Object.freeze({ title, cover: book.cover, pages: Object.freeze(pages) });
}
function capacity(value) {
  check(
    new TextEncoder().encode(JSON.stringify(value)).length <= maxBytes,
    "Not enough space on this shelf. Nothing was replaced.",
  );
}
function snapshot({ value, revision }) {
  if (revision === null && value === undefined) return { revision, books: Object.freeze([]) };
  check(Number.isSafeInteger(revision) && revision > 0);
  fields(value, ["format", "books"]);
  check(value.format === format && Array.isArray(value.books) && value.books.length <= 256);
  const books = Object.freeze(Array.from(value.books, (b) => edition(b, true)));
  capacity({ format, books });
  return { revision, books };
}
function append(books, book) {
  const words = JSON.stringify(book);
  check(!books.some((old) => JSON.stringify(old) === words), "This exact edition is already on the shared shelf.");
  check(books.length < 256, "The shared shelf is full. No books were removed.");
  const value = Object.freeze({ format, books: Object.freeze([book, ...books]) });
  capacity(value);
  return value;
}
export function shelf() {
  const state = window.applePi?.app?.state;
  let current,
    generation = 0,
    busy = false;
  const reviews = new WeakMap();
  async function load() {
    check(!busy, "A book is being published. Try again shortly.");
    const request = ++generation;
    current = undefined;
    let result;
    try {
      result = await state.read(key);
    } catch {
      throw Error(unavailable);
    }
    check(generation === request, changed);
    try {
      current = snapshot(result);
    } catch {
      throw Error(damaged);
    }
    return current.books;
  }
  function review(draft) {
    check(current && !busy, changed);
    const book = edition(draft);
    reviews.set(book, { base: current, value: append(current.books, book) });
    return book;
  }
  async function publish(reviewed) {
    const prepared = reviews.get(reviewed);
    check(!busy && prepared && prepared.base === current, changed);
    reviews.delete(reviewed);
    busy = true;
    current = undefined;
    try {
      const revision = await state.set(key, prepared.value, prepared.base.revision);
      check(Number.isSafeInteger(revision) && revision > 0);
      current = { revision, books: prepared.value.books };
      return reviewed;
    } catch (error) {
      if (error?.status === 409) throw Error(changed);
      throw Error("Publication not confirmed. Check the shelf before trying again.");
    } finally {
      busy = false;
    }
  }
  return { load, review, publish };
}

function words(tag, text) {
  const part = el(tag, "bs-words", text);
  part.dir = "auto";
  return part;
}
function leaf(page, index) {
  const chapter = el("section", "bs-leaf");
  const running = el("span", "bs-label", `Chapter ${String(index + 1).padStart(2, "0")}`);
  chapter.append(running);
  if (page.title) chapter.append(words("h3", page.title));
  if (page.quote) chapter.append(words("blockquote", page.quote), words("code", page.ref));
  if (page.caption) chapter.append(el("span", "bs-label", "Caption"), words("p", page.caption));
  if (page.text) chapter.append(el("span", "bs-label", "Text"), words("p", page.text));
  return chapter;
}
function proof(book, omitted) {
  const pages = el("article", "bs-pages");
  pages.tabIndex = 0;
  pages.setAttribute("aria-label", "Exact shared text");
  pages.append(
    el(
      "div",
      "bs-label",
      `${book.cover} cloth　/　${book.pages.length} ${book.pages.length === 1 ? "chapter" : "chapters"}`,
    ),
    words("h2", book.title),
  );
  if (omitted)
    pages.append(
      el(
        "div",
        "bs-omitted",
        `${omitted} ${omitted === 1 ? "insert stays" : "inserts stay"} private. Pictures and local clippings are omitted, but the captions below will be shared.`,
      ),
    );
  pages.append(...book.pages.map(leaf));
  return pages;
}
function reviewDialog(root) {
  const d = el("dialog", "bs-review");
  d.setAttribute("aria-label", "Review shared edition");
  const heading = el("header", "bs-heading");
  heading.append(el("strong", "", "Publication proof"), el("span", "bs-label", "The Bindery"));
  const detail = el(
    "p",
    "bs-detail",
    "Anyone in this workspace can read the text, quotations and references below. This adds a lasting edition, not a draft. Leave out private information.",
  );
  const message = el("p", "bs-info", "Reading the shared shelf…");
  message.role = "status";
  const back = button("Back to draft", () => d.close(), "bs-back");
  const send = button("Publish to shared shelf", null, "bs-publish");
  send.disabled = true;
  const foot = el("footer", "bs-foot");
  foot.append(back, send);
  d.append(heading, detail, message, foot);
  d.oncancel = (e) => {
    if (back.disabled) e.preventDefault();
  };
  d.onclose = () => d.remove();
  root.append(d);
  d.showModal();
  return { d, detail, back, send, message };
}

// The same frozen copy is rendered and sent. The editor is never consulted
// again after the dialog opens, even if a shelf refresh arrives mid-review.
export function reviewBook(root, store, draft, onPublished) {
  const { d, detail, back, send, message } = reviewDialog(root);
  const active = () => d.open && d.isConnected && !root.hidden;
  async function confirm(book) {
    if (send.disabled || !active()) return;
    send.disabled = back.disabled = true;
    message.textContent = "Publishing…";
    try {
      await store.publish(book);
    } catch (error) {
      message.textContent = error.message;
      back.disabled = false;
      return;
    }
    if (!active()) return;
    d.close();
    onPublished(book);
  }
  async function prepare() {
    try {
      const copy = edition(draft);
      const omitted = draft.pages.filter((p) => p.image || p.local).length;
      await store.load();
      if (!active()) return;
      const reviewed = store.review(copy);
      detail.after(proof(reviewed, omitted));
      message.textContent = "";
      send.onclick = () => confirm(reviewed);
      send.disabled = false;
    } catch (error) {
      message.textContent = error.message;
    }
  }
  void prepare();
  return () => {
    if (d.open) d.close();
  };
}
