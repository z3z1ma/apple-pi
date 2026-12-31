import "./press-copy.css";
import { el, button } from "./panes.js";
import { blockName } from "./press-forme.js";
import { drawProof } from "./gallery-prints.js";
import { album, localId } from "./workspace.js";

const limit = 240;
const photoRefs = new WeakMap();
function exposure(item) {
  if (!photoRefs.has(item)) photoRefs.set(item, `photo:${localId()}`);
  const { canvas, date, title, caption, credits } = item;
  return {
    ref: photoRefs.get(item),
    local: true,
    kind: "photo",
    title: caption || title,
    subtitle: [caption && title, date.toLocaleString(), `${canvas.width} × ${canvas.height}`]
      .filter(Boolean)
      .join(" · "),
    photo: canvas,
    credits,
  };
}
function copy(source, size = Infinity) {
  const k = Math.min(1, size / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * k));
  canvas.height = Math.max(1, Math.round(source.height * k));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}
// A Gallery impression in the Bag names the plates and inks. Rebuild it
// only for the selected paper, never for every row in the drawer.
function illustration(card) {
  if (!card.local || !card.ref.startsWith("gallery:waterline:")) return card;
  const photo = el("canvas", "");
  photo.width = 480;
  photo.height = 640;
  return drawProof(photo.getContext("2d"), card.ref) ? { ...card, photo } : card;
}
function origin({ ref, title, local }) {
  return { ref, title, local: !!local };
}
// Keep a small colophon even if a print is itself used as a plate. Never
// keep the editing document, a whole manuscript, or another photo alive.
function colophon(blocks) {
  const sources = new Map();
  for (const block of blocks) {
    if (!block.ref) continue;
    for (const source of [origin(block), ...(block.credits ?? [])]) sources.set(JSON.stringify(source), source);
  }
  return [...sources.values()];
}
function print(canvas, doc, title) {
  if (album.length >= 24)
    return { ok: false, message: "Photos full · Delete a photo from Trash on a campus computer." };
  try {
    album.unshift({ canvas: copy(canvas), title, date: new Date(), deleted: false, credits: colophon(doc.blocks) });
  } catch {
    return { ok: false, message: "Couldn’t make a print. Your proof is still here." };
  }
  document.dispatchEvent(new Event("shoeboxchange"));
  return { ok: true, message: "Printed to Photos · This visit only" };
}
function imprint(source) {
  const line = el("div", "pc-credit");
  line.append(el("strong", "", source.title), el("code", "", `${source.local ? "This visit · " : ""}${source.ref}`));
  return line;
}
function plate(page, card, put) {
  const picture = copy(card.photo, 800);
  picture.setAttribute("aria-label", card.title);
  page.append(picture);
  if (card.credits?.length) {
    const info = el("details", "pc-credits");
    info.append(el("summary", "", `Sources on this print · ${card.credits.length}`), ...card.credits.map(imprint));
    page.append(info);
  }
  // The halftone screen samples only 118 dots along the long edge. A
  // detached working print avoids retaining full negatives in undo history.
  return button(
    card.kind === "photo" ? "Set photo" : "Set print",
    () => {
      picture.remove();
      put({ photo: picture, credits: card.credits });
    },
    "pc-set",
  );
}
// A keyboard or a tap can pick a line; the reader also permits a precise
// selection across lines. Count code points, but range offsets are UTF-16.
function pick(reader, from, length) {
  // Focusing a caret scrolls it into view; focusing a range does not.
  reader.setSelectionRange(from, from);
  reader.focus();
  reader.setSelectionRange(from, from + length);
}
function nextLine(reader) {
  const { value, selectionEnd } = reader;
  const rest = value.slice(selectionEnd).trimStart() || value.trimStart();
  const from = value.length - rest.length;
  let line = [...rest.split("\n", 1)[0]].slice(0, limit).join("");
  if (/^\S/u.test(rest.slice(line.length))) line = line.replace(/\s+\S*$/u, "");
  pick(reader, from, line.length);
}
function selection(raw, reader) {
  let { selectionStart: from, selectionEnd: to } = reader;
  if (from === to) return raw;
  // The textarea normalizes CRLF to LF. Cut from the actual paper.
  for (const { index } of raw.matchAll(/\r\n/g)) {
    if (index >= to) break;
    if (index < from) from++;
    to++;
  }
  return raw.slice(from, to);
}
function finder(reader, query) {
  // Literal matches on the original string preserve offsets even when case
  // folding changes the number of characters in the surrounding text.
  const needle = query && query.length <= limit && new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  if (!needle || !needle.test(reader.value)) return button("Next line ↓", () => nextLine(reader));
  return button("Find next ↓", () => {
    const from = reader.selectionEnd;
    const next = needle.exec(reader.value.slice(from));
    const hit = next ?? needle.exec(reader.value);
    pick(reader, (next ? from : 0) + hit.index, hit[0].length);
  });
}
function manuscript(page, card, put, query) {
  const reader = el("textarea", "pc-reader");
  reader.value = card.body;
  reader.setSelectionRange(0, 0);
  reader.readOnly = true;
  reader.setAttribute("aria-label", "Select words from the source");
  const tip = el("div", "pc-tip");
  const count = el("span", "");
  count.role = "status";
  tip.append(count, finder(reader, query));
  page.append(reader, tip);
  const set = button(
    "",
    () => {
      const text = update();
      if (!set.disabled) put({ text });
    },
    "pc-set",
  );
  function update() {
    const text = selection(card.body, reader);
    const n = [...text].length;
    const picked = reader.selectionStart !== reader.selectionEnd;
    count.textContent = picked ? `${n} / ${limit} selected` : `Highlight up to ${limit} characters.`;
    set.textContent = picked ? "Set selection" : "Set passage";
    set.disabled = !text.trim() || n > limit || !text.isWellFormed();
    return text;
  }
  reader.onselect = reader.onselectionchange = reader.onkeyup = reader.onpointerup = update;
  update();
  return set;
}
function placement(block) {
  if (!block) return null;
  const row = el("div", "pc-placement");
  row.role = "radiogroup";
  row.setAttribute("aria-label", "Where to set this source");
  let chosen = false;
  function option(label) {
    const wrap = el("label", ""),
      radio = el("input", "");
    radio.type = "radio";
    radio.name = "pc-place";
    radio.onclick = () => {
      chosen = true;
    };
    wrap.title = label;
    wrap.append(radio, el("span", "", label));
    row.append(wrap);
    return radio;
  }
  const add = option("New block"),
    replace = option(`Replace “${blockName(block)}”`);
  return {
    mount(parent, card) {
      parent.append(row);
      if (!chosen) {
        const match = (block.kind === "text") === !card.photo;
        (match ? replace : add).checked = true;
      }
    },
    replacing: () => replace.checked,
  };
}
function preview(view, card, warning, select, place, query) {
  const page = el("div", "pc-sheet"),
    actions = el("div", "pc-actions");
  const put = (fields) => select({ ...origin(card), ...fields }, place?.replacing() ?? false);
  const label = [card.local ? "Local copy" : card.kind, card.subtitle].filter(Boolean).join(" · ");
  const head = el("div", "pc-cite");
  head.append(el("small", "", label), el("strong", "", card.title));
  if (card.kind !== "photo") head.append(el("code", "", card.ref));
  if (warning) head.append(el("b", "", warning));
  page.append(head);
  const title = button("Set title", () => put({ text: card.title }));
  title.disabled = !card.title.trim() || [...card.title].length > limit || !card.title.isWellFormed();
  actions.append(title);
  if (card.photo) actions.append(plate(page, card, put));
  else if (typeof card.body === "string" && card.body.trim()) actions.append(manuscript(page, card, put, query));
  const finish = el("div", "pc-finish");
  place?.mount(finish, card);
  finish.append(actions);
  view.replaceChildren(page, finish);
}
function entry(card, choose) {
  const row = button("", () => choose(row, card), "pc-entry");
  row.tabIndex = -1;
  row.title = `${card.title}\n${card.ref}`;
  if (card.photo) row.append(copy(card.photo, 128));
  const text = el("span", "");
  text.append(el("small", "", card.subtitle || card.kind), el("b", "", card.title));
  row.append(text);
  return row;
}
const empty = {
  Ideas: "No ideas on the office shelf yet.",
  Bag: "Carry a paper or a note to bring it here.",
  Photos: "Press C while exploring to take a photo, or print your own poster here first.",
};
function step(event) {
  const { key, target } = event;
  if (target.parentElement !== event.currentTarget) return;
  const next = {
    ArrowDown: target.nextElementSibling,
    ArrowRight: target.nextElementSibling,
    ArrowUp: target.previousElementSibling,
    ArrowLeft: target.previousElementSibling,
    Home: target.parentElement.firstElementChild,
    End: target.parentElement.lastElementChild,
  }[key];
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.click();
}
function browse(dialog, api, block, select) {
  const place = placement(block);
  const data = api.getData();
  const shelves = { Ideas: data.ideas ?? [], Bag: api.getBag(), Photos: album.filter((p) => !p.deleted).map(exposure) };
  const tabs = el("div", "pc-tabs"),
    search = el("input", "pc-search"),
    list = el("div", "pc-list"),
    view = el("div", "pc-view");
  search.type = "search";
  search.placeholder = "Find words, title or reference…";
  search.setAttribute("aria-label", "Search this drawer");
  const drawer = el("div", "pc-drawer");
  list.role = "group";
  list.setAttribute("aria-label", "Sources · Browse with arrow keys");
  list.onkeydown = step;
  drawer.append(tabs, search, list);
  dialog.append(drawer, view);
  let shelf;
  function choose(row, card) {
    const previous = list.querySelector("[aria-current]");
    if (previous) {
      previous.removeAttribute("aria-current");
      previous.tabIndex = -1;
    }
    row.tabIndex = 0;
    row.setAttribute("aria-current", "true");
    preview(view, illustration(card), data.errors?.[card.kind], select, place, search.value.trim());
  }
  function filter() {
    const query = search.value.trim().toLowerCase();
    const cards = shelves[shelf].filter((c) =>
      [c.title, c.body, c.subtitle, c.ref].join(" ").toLowerCase().includes(query),
    );
    list.replaceChildren(...cards.map((c) => entry(c, choose)));
    list.scrollTop = list.scrollLeft = 0;
    if (cards.length) choose(list.firstElementChild, cards[0]);
    else {
      const error = shelf === "Ideas" && data.errors?.ideas;
      const note = query ? "No matches in this drawer." : error || empty[shelf];
      view.replaceChildren(el("p", "pc-empty", note));
    }
  }
  search.oninput = filter;
  const names = Object.keys(shelves);
  const first = names.find((name) => shelves[name].length) ?? names[0];
  for (const name of names) {
    const tab = button(`${name} ${shelves[name].length}`, () => {
      shelf = name;
      for (const b of tabs.children) b.setAttribute("aria-pressed", String(b === tab));
      search.value = "";
      filter();
    });
    tabs.append(tab);
  }
  tabs.children[names.indexOf(first)].click();
}
export function createCopy(api, { insert }) {
  let current;
  const close = () => current?.close();
  function open(root, block) {
    close();
    const dialog = el("dialog", "pc-copy");
    current = dialog;
    dialog.setAttribute("aria-label", "Add a source");
    const bar = el("div", "pc-bar");
    bar.append(el("strong", "", "Source drawer"), button("Close", close));
    dialog.append(bar);
    browse(dialog, api, block, (piece, replace) => {
      dialog.close();
      insert(piece, false, replace);
    });
    dialog.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        dialog.close();
      }
    };
    dialog.onclose = () => {
      dialog.remove();
      if (current === dialog) current = null;
    };
    root.append(dialog);
    dialog.showModal();
  }
  return { open, close, print };
}
