import "./theatre-lobby.css";
import { el, btn } from "./theatre-ui.js";
import { renderSlide, themes } from "./theatre-slide.js";
import { proscenium } from "./theatre-lobby-art.js";

function marquee({ exit, create, importSlides }) {
  const banner = el("header", "th-marquee");
  const arch = el("img", "th-arch");
  arch.src = proscenium;
  arch.alt = "";
  const line = el("div", "th-marquee-top");
  line.append(btn("← Campus", exit, "th-lobby-back"), el("span", "", "The Gallery  /  09"));
  const buttons = el("div", "th-marquee-actions");
  buttons.append(
    btn("＋ New talk", () => create(), "th-admit"),
    btn("Start from sources", importSlides, "th-collect"),
  );
  banner.append(
    arch,
    line,
    el("h1", "", "Gallery Theatre"),
    el("p", "", "Build a talk from your bag, workspace sources or photos."),
    buttons,
  );
  return banner;
}
function section(heading, caption) {
  const root = el("section", "th-shelf");
  const line = el("div", "th-shelf-heading");
  line.append(el("h2", "", heading), el("span", "", caption));
  const row = el("div", "th-bills");
  root.append(line, row);
  return { root, row, line };
}
function playbill(label, deck, action, imprint) {
  const card = el("div", "th-bill");
  const button = btn("", action, "th-bill-open");
  const paper = el("div", "th-bill-paper");
  button.setAttribute("aria-label", label);
  button.title = label;
  const stub = el("span", "th-stub");
  stub.append(el("span", "", imprint), el("span", "", "↗"));
  const cover = el("div", "th-cover");
  cover.setAttribute("aria-hidden", "true");
  cover.append(renderSlide(deck.slides[0], { deck, index: 0, thumb: true }));
  paper.append(cover, stub);
  button.append(paper);
  card.append(button);
  return card;
}
function starters(api) {
  const { root, row } = section("Start with a theme", "Opens a blank private talk");
  root.classList.add("th-starters");
  for (const theme of themes) {
    const deck = { title: theme.name, theme: theme.id, slides: [{ layout: "title", title: theme.name, body: "" }] };
    const card = playbill("New talk · " + theme.name, deck, () => api.create(theme.id), theme.name);
    const palette = el("span", "th-palette");
    for (const ink of [theme.background, theme.ink, theme.accent]) {
      const chip = el("span");
      chip.style.background = ink;
      palette.append(chip);
    }
    card.querySelector(".th-stub").prepend(palette);
    row.append(card);
  }
  return root;
}
function programme(deck, api, shared) {
  const title = deck.title.trim() || "Untitled talk";
  const n = deck.slides.length;
  const code = shared ? `Edition ${String(deck.revision).padStart(3, "0")}` : "Private";
  const imprint = `${code}  ·  ${n} ${n === 1 ? "slide" : "slides"}`;
  const bill = playbill(`${title} — ${imprint}`, deck, () => api.open(deck), imprint);
  const name = el("span", "th-bill-name", title);
  name.dir = "auto";
  bill.querySelector("button").append(name);
  if (!shared) {
    const remove = btn("Discard", () => api.remove(deck), "th-bill-remove");
    remove.setAttribute("aria-label", `Discard draft: ${title}`);
    bill.append(remove);
  }

  return bill;
}
// Only the first page needs artwork to browse a full season. Search all the
// slides, not just the visible covers, without indexing private speaker notes.
function matches(deck, query) {
  const includes = (value) => value?.toLowerCase().includes(query);
  return (
    includes(deck.title) ||
    deck.slides.some((slide) => includes(slide.title) || includes(slide.body) || includes(slide.source?.title))
  );
}
function search(shared, onChange) {
  const field = el("input", "th-bill-search");
  field.type = "search";
  field.autocomplete = "off";
  field.placeholder = "Search talks, slides or sources";
  field.setAttribute("aria-label", shared ? "Search shared talks" : "Search private drafts");
  field.oninput = () => onChange(field.value.trim().toLowerCase());
  field.onkeydown = (event) => {
    if (event.key !== "Escape" || !field.value || event.isComposing) return;
    event.preventDefault();
    field.value = "";
    onChange("");
  };
  return field;
}
function browse({ line, row, root }, api, shared) {
  const all = shared ? api.shared : api.drafts;
  const size = shared ? 20 : 4;
  let results = all;
  const count = el("span");
  count.setAttribute("role", "status");
  const more = btn(shared ? "Show more talks" : "Show more drafts", () => append(true), "th-lobby-back");
  function append(move) {
    const start = row.childElementCount;
    for (const deck of results.slice(start, start + size)) row.append(programme(deck, api, shared));
    const shown = row.childElementCount;
    count.textContent = shown ? `${shown} of ${results.length}` : "No matches";
    more.hidden = shown >= results.length;
    if (move) row.children[start]?.querySelector("button").focus();
  }
  append(false);
  if (all.length <= size && all.length <= 8) return;
  const controls = el("div", "th-playbill-filter");
  if (all.length > 8)
    controls.append(
      search(shared, (query) => {
        results = query ? all.filter((deck) => matches(deck, query)) : all;
        row.replaceChildren();
        append(false);
      }),
    );
  controls.append(count);
  line.after(controls);
  root.append(more);
}
function drafts(api) {
  const shelf = section("Private drafts", "This session only · Reloading clears drafts");
  browse(shelf, api, false);
  return shelf.root;
}
export function editions(api) {
  const { root, row, line } = section("Shared talks", "Workspace editions");
  root.classList.add("th-editions");
  const retry = btn("Refresh", api.retry, "th-lobby-back");
  retry.disabled = api.loading;
  line.append(retry);
  const status = el("p", "th-shelf-status");
  status.setAttribute("role", "status");
  if (api.loading) status.textContent = "Checking the programme…";
  else if (api.error) status.textContent = api.error;
  else if (!api.shared.length)
    status.textContent = "No talks published yet. A draft stays private until you review and share it.";
  if (status.textContent) line.after(status);
  browse({ root, row, line }, api, true);
  return root;
}
export function lobby(api) {
  const root = el("div", "th-lobby");
  const main = el("main", "th-playhouse");
  main.append(marquee(api));
  if (api.drafts.length) main.append(drafts(api));
  if (api.drafts.length || api.shared.length) main.append(editions(api), starters(api));
  else main.append(starters(api), editions(api));
  root.append(main);
  return root;
}
