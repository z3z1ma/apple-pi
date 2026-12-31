import "./theatre-store.css";
import { el, btn } from "./theatre-ui.js";
import { renderSlide, layouts, themes } from "./theatre-slide.js";
import { isTheatreRef } from "./theatre-source-data.js";

const key = "theatre/editions";
const format = "office-theatre/1";
const damaged = "The shared programme is unreadable. Nothing was replaced.";
const conflict = "Shared talks changed during review. Reopen this review to share your edition.";
const full = "The shared programme is full. No editions were removed.";

function check(ok, message = damaged) {
  if (!ok) throw Error(message);
}
function fields(value, allowed) {
  check(
    value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((k) => allowed.includes(k)),
  );
}
function text(value, limit, label) {
  check(typeof value === "string" && value.length <= limit, `${label} must be at most ${limit} characters.`);
  check(
    value.isWellFormed() && !/[\p{Cc}\u202a-\u202e]/u.test(value.replace(/[\r\n\t]/g, "")),
    `${label} contains invalid or hidden control characters.`,
  );
  check(
    !/\b(?:data:[^\s,]*,|blob:\S|file:\/\/)/i.test(value),
    `${label} contains embedded data or a local address. Remove it before sharing.`,
  );
  return value;
}
function citation(source, shared) {
  if (shared) fields(source, ["ref", "title", "kind", "local"]);
  const { ref, title, kind, local } = source;
  check(
    local === false && typeof ref === "string" && ref.length <= 2048 && isTheatreRef(ref),
    "Only exact workspace references can be shared. Remove this source before publishing.",
  );
  return Object.freeze({
    ref,
    title: text(title, 250, "Source title"),
    kind: text(kind, 64, "Source kind"),
    local: false,
  });
}
// Rebuild on a strict allowlist. No draft IDs, notes, photos, local references
// or serialization hooks cross into the object shown in review and written.
function slideCopy(input, index, shared) {
  if (shared) fields(input, ["layout", "title", "body", "source"]);
  const { layout, source } = input;
  check(
    layouts.some((item) => item.id === layout),
    `Choose a layout for slide ${index + 1}.`,
  );
  const title = text(input.title, 120, `Slide ${index + 1} title`);
  const body = text(input.body, 500, `Slide ${index + 1} text`);
  check(
    title.trim() || body.trim(),
    `Add a title or text to slide ${index + 1}. Photos and presenter notes stay private.`,
  );
  const out = { layout, title, body };
  if (source !== undefined && (shared || source.local !== true)) out.source = citation(source, shared);
  return Object.freeze(out);
}
function copy(deck, shared = false) {
  if (shared) fields(deck, ["title", "theme", "slides"]);
  const title = text(deck.title, 120, "Talk title");
  const { theme, slides } = deck;
  check(title.trim(), "Give your talk a title before publishing.");
  check(
    themes.some((item) => item.id === theme),
    "Choose a theme before publishing.",
  );
  check(Array.isArray(slides) && slides.length > 0 && slides.length <= 80, "A talk needs 1–80 slides.");
  return Object.freeze({ title, theme, slides: Object.freeze(Array.from(slides, (s, i) => slideCopy(s, i, shared))) });
}
// Publication order supplies stable edition numbers and presentation IDs. It
// is separate from the host revision, which guards the entire append.
function identify(talk, revision) {
  const id = `theatre-${revision}`;
  const slides = talk.slides.map((s, i) => Object.freeze({ ...s, id: `${id}-${i + 1}` }));
  return Object.freeze({ ...talk, slides: Object.freeze(slides), id, revision });
}
function programme(talks) {
  const value = Object.freeze({ format, talks: Object.freeze(talks) });
  check(talks.length <= 256 && new TextEncoder().encode(JSON.stringify(value)).length <= 3 * 1024 * 1024, full);
  return value;
}
function snapshot({ value, revision }) {
  if (revision === null && value === undefined) return { revision, talks: [] };
  check(Number.isSafeInteger(revision) && revision > 0);
  fields(value, ["format", "talks"]);
  check(value.format === format && Array.isArray(value.talks) && value.talks.length <= 256);
  const talks = Array.from(value.talks, (t) => copy(t, true));
  programme(talks);
  return { revision, talks };
}
async function read(state) {
  let entry;
  try {
    entry = await state.read(key);
  } catch {
    throw Error("Could not read shared talks. Try again when connected.");
  }
  try {
    return snapshot(entry);
  } catch {
    throw Error(damaged);
  }
}
async function prepare(state, draft) {
  const talk = copy(draft);
  const { revision, talks } = await read(state);
  const json = JSON.stringify(talk);
  check(!talks.some((t) => JSON.stringify(t) === json), "This exact edition is already in the theatre.");
  const value = programme([...talks, talk]);
  return { revision, value, deck: identify(talk, value.talks.length) };
}
async function publish(state, { revision, value }) {
  try {
    const result = await state.set(key, value, revision);
    check(Number.isSafeInteger(result) && result > 0);
  } catch (error) {
    if (error?.status === 409) throw Error(conflict);
    throw Error("Publication not confirmed. Check shared talks before trying again.");
  }
}

function words(tag, value) {
  const node = el(tag, "th-proof-words", value);
  node.dir = "auto";
  return node;
}
function leaf(deck, index) {
  const slide = deck.slides[index];
  const row = el("section", "th-proof-row");
  const frame = el("div", "th-proof-frame");
  frame.setAttribute("aria-hidden", "true");
  frame.append(renderSlide(slide, { deck, index, thumb: true }));
  const transcript = el("div", "th-proof-copy");
  transcript.append(el("div", "th-proof-label", `Slide ${String(index + 1).padStart(2, "0")}  ·  ${slide.layout}`));
  if (slide.title) transcript.append(words("h3", slide.title));
  if (slide.body) transcript.append(words("p", slide.body));
  if (slide.source) {
    const { title, kind, ref } = slide.source;
    const cite = el("aside", "th-proof-cite");
    cite.append(words("b", kind), words("div", title), words("code", ref));
    transcript.append(cite);
  }
  row.append(frame, transcript);
  return row;
}
function transcript(deck) {
  const article = el("article", "th-proof-transcript");
  article.tabIndex = 0;
  article.setAttribute("aria-label", "Complete shared text and references");
  const count = deck.slides.length;
  article.append(
    el(
      "div",
      "th-proof-label",
      `Edition ${String(deck.revision).padStart(3, "0")}  /  ${deck.theme}  /  ${count} ${count === 1 ? "slide" : "slides"}`,
    ),
    words("h2", deck.title),
  );
  article.append(...deck.slides.map((_, i) => leaf(deck, i)));
  return article;
}
function modal(root) {
  const dialog = el("dialog", "th-proof private-surface");
  dialog.setAttribute("aria-label", "Review theatre publication");
  const intro = el("header", "th-proof-head");
  intro.append(
    el("strong", "", "Publish to the office?"),
    el(
      "p",
      "",
      "Anyone in this workspace can read and copy this lasting edition. All slide text and the references below will be shared. Photos, local references and presenter notes stay private.",
    ),
  );
  const message = el("p", "th-proof-status", "Checking shared talks…");
  message.role = "status";
  const foot = el("footer", "th-proof-foot");
  const back = btn("Back to draft", () => dialog.close());
  const send = btn("Publish to office", null, "th-proof-send");
  send.disabled = true;
  foot.append(back, send);
  const actions = el("div", "th-proof-actions");
  actions.append(message, foot);
  dialog.append(intro, actions);
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.oncancel = (e) => {
    if (back.disabled) e.preventDefault();
  };
  root.append(dialog);
  dialog.showModal();
  return { dialog, back, send, message, actions };
}
export function createTheatreStore() {
  const state = window.applePi?.app?.state;
  let current;
  async function load() {
    const { talks } = await read(state);
    return talks.map((t, i) => identify(t, i + 1)).reverse();
  }
  function close() {
    current?.close();
    current = undefined;
  }
  function review(root, draft, onPublished) {
    close();
    const { dialog, back, send, message, actions } = modal(root);
    current = dialog;
    dialog.onclose = () => {
      if (current === dialog) current = undefined;
      dialog.remove();
    };
    const active = () => dialog === current && dialog.open && dialog.isConnected && !root.hidden;
    async function confirm(prepared) {
      if (!active() || send.disabled) return;
      back.disabled = send.disabled = true;
      message.textContent = "Publishing…";
      try {
        await publish(state, prepared);
      } catch (error) {
        message.textContent = error.message;
        back.disabled = false;
        return;
      }
      if (!active()) return;
      close();
      onPublished(prepared.deck);
    }
    async function show() {
      try {
        const prepared = await prepare(state, draft);
        if (!active()) return;
        actions.before(transcript(prepared.deck));
        message.textContent = "";
        send.onclick = () => confirm(prepared);
        send.disabled = false;
      } catch (error) {
        message.textContent = error.message;
      }
    }
    void show();
  }
  return { load, review, close };
}
