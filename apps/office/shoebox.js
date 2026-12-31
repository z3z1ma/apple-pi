import "./shoebox.css";

import { el, button as control } from "./panes.js";
import { names, localId } from "./workspace.js";

function button(text, click, title = text) {
  const b = control(text, click, "sb-button");
  b.title = title;
  b.setAttribute("aria-label", title);
  return b;
}
function mount(root, kind) {
  const box = el("div", `sb-box sb-${kind}`);
  root.replaceChildren(box);
  return box;
}
function confirmRow(bar, question, action, submit, cancel) {
  const back = button("Cancel", cancel);
  const yes = button(action, submit);
  yes.classList.add("sb-danger");
  bar.replaceChildren(el("b", "sb-grow", question), back, yes);
  back.focus();
}
function empty(bin, api) {
  const card = el("div", "sb-empty");
  card.innerHTML = `<div class="sb-print"><div class="sb-land"><i></i></div></div>`;
  card.append(
    el("strong", "", bin ? `${names.trash} is empty` : "Your campus roll"),
    el("span", "", bin ? "Photos you move here can be put back." : "Press C while exploring to take a photo."),
  );
  if (bin) card.append(button(`Open ${names.photos}`, () => api.open("photos")));
  else card.append(el("small", "", "Photos stay here for this visit."));
  return card;
}
function print(item, width) {
  const c = document.createElement("canvas");
  c.width = Math.min(width, item.canvas.width);
  c.height = Math.max(1, Math.round((c.width * item.canvas.height) / item.canvas.width));
  c.getContext("2d").drawImage(item.canvas, 0, 0, c.width, c.height);
  return c;
}
// One notification per album edit, even with windows on several desks.
document.addEventListener("shoeboxchange", () => {
  for (const box of document.querySelectorAll(".sb-roll")) box.dispatchEvent(new Event("reload"));
});
function roll(root, api, bin) {
  const box = mount(root, "roll");
  let current;
  const bar = el("div", "sb-bar");
  const stage = el("div", "sb-stage");
  const strip = el("div", "sb-strip");
  const image = el("div", "sb-image");
  const caption = el("div", "sb-caption");
  const title = el("b", "sb-grow");
  const stamp = el("span", "");
  caption.append(title, stamp);
  stage.append(image, caption);
  let items;
  function change(item, remove = false) {
    const i = api.album.indexOf(item);
    if (i < 0 || !!item.deleted !== bin) return refresh();
    if (remove) api.album.splice(i, 1);
    else item.deleted = !bin;
    document.dispatchEvent(new Event("shoeboxchange"));
  }
  function select(item) {
    current = item;
    const i = items.indexOf(item);
    const prev = button("◀", () => select(items[i - 1]), "Previous photo");
    const next = button("▶", () => select(items[i + 1]), "Next photo");
    prev.disabled = !i;
    next.disabled = i === items.length - 1;
    bar.replaceChildren(prev, next, el("span", "sb-grow", `${i + 1} / ${items.length}`));
    if (bin)
      bar.append(
        button("Put Back", () => change(item)),
        button("Delete…", () =>
          confirmRow(
            bar,
            "Delete from album?",
            "Delete",
            () => change(item, true),
            () => select(item),
          ),
        ),
      );
    else
      bar.append(
        button(
          "Set Desktop",
          (e) => {
            api.setPhoto(item);
            e.currentTarget.textContent = "Desktop set ✓";
          },
          "Use as desktop picture",
        ),
        button(names.trash, () => change(item), `Move to ${names.trash}`),
      );
    image.replaceChildren(print(item, Infinity));
    title.textContent = title.title = item.title;
    stamp.textContent = item.date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    for (const thumb of strip.children) {
      const selected = thumb === strip.children[i];
      thumb.setAttribute("aria-pressed", String(selected));
      thumb.tabIndex = selected ? 0 : -1;
    }
    const thumb = strip.children[i];
    strip.scrollLeft = thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2;
  }
  function refresh() {
    items = api.album.filter((item) => !!item.deleted === bin);
    strip.replaceChildren();
    if (!items.length) {
      current = null;
      image.replaceChildren();
      box.replaceChildren(empty(bin, api));
      return;
    }
    box.replaceChildren(bar, stage, strip);
    for (const item of items) {
      const thumb = button("", () => select(item), item.title);
      thumb.append(print(item, 180));
      strip.append(thumb);
    }
    select(items.includes(current) ? current : items[0]);
  }
  strip.onkeydown = (e) => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    const i = items.indexOf(current) + step;
    if (items[i]) {
      select(items[i]);
      strip.children[i].focus();
    }
    e.preventDefault();
  };
  box.addEventListener("reload", refresh);
  refresh();
  return { refresh, destroy: () => box.remove() };
}
export function photos(root, a, api) {
  return roll(root, api, false);
}
export function trash(root, a, api) {
  return roll(root, api, true);
}

const pads = new Map();
const colors = { Lemon: "#fff095", Mint: "#c4efbd", Sky: "#bbdffd", Rose: "#ffcccd" };
function sheet() {
  return { body: "", color: "Lemon" };
}
export function notes(root, _a, api) {
  if (!pads.has(api.space)) pads.set(api.space, { pages: [sheet()], index: 0 });
  const pad = pads.get(api.space);
  const pages = pad.pages;
  const box = mount(root, "pad");
  const bar = el("div", "sb-bar");
  const input = el("textarea", "sb-text");
  input.placeholder = "Jot something down…";
  input.setAttribute("aria-label", "Sticky note");
  const foot = el("div", "sb-foot");
  const quote = el("select", "sb-button");
  quote.setAttribute("aria-label", "Quote from bag");
  function insert(card) {
    if (input.readOnly) throw Error("Finish discarding or cancel before adding a quote.");
    const ref = card.local ? "" : card.ref;
    const text = [card.title, ref, card.body].filter(Boolean).join("\n").replace(/^/gm, "› ");
    const end = input.selectionEnd;
    input.setRangeText(`${end ? "\n" : ""}${text}\n`, end, end, "end");
    input.oninput();
    input.focus();
    quote.value = "";
  }
  api.note = insert;
  function refresh() {
    const bag = api.getBag();
    quote.replaceChildren(new Option("Quote from Bag…", ""));
    if (!bag.length) {
      const hint = new Option("Bag is empty", "");
      hint.disabled = true;
      quote.add(hint);
    }
    bag.forEach((card, i) => quote.add(new Option(card.title, String(i))));
    quote.onchange = () => {
      const card = bag[quote.value];
      if (!card) return;
      insert(card);
    };
  }
  quote.onpointerdown = refresh;
  quote.onfocus = refresh;
  const carry = button("Carry Copy", () => {
    const body = input.value.trim();
    api.carry({
      ref: `sticky:${localId()}`,
      local: true,
      kind: "note",
      agents: [],
      title: body.split("\n")[0].slice(0, 72),
      subtitle: "Sticky note",
      body,
    });
    refresh();
  });
  foot.append(el("span", "sb-grow", "This visit only"), quote, carry);
  box.append(bar, input, foot);
  function show(i) {
    pad.index = i;
    const page = pages[i];
    quote.disabled = input.readOnly = false;
    input.value = page.body;
    if (page.selection) input.setSelectionRange(...page.selection);
    input.scrollTop = page.top ?? 0;
    input.onselect = input.onblur = () => {
      page.selection = [input.selectionStart, input.selectionEnd];
    };
    input.onscroll = () => {
      page.top = input.scrollTop;
    };
    input.oninput = () => {
      page.body = input.value;
      carry.disabled = !page.body.trim();
    };
    input.oninput();
    box.style.backgroundColor = colors[page.color];
    const prev = button("◀", () => show(i - 1), "Previous note");
    prev.disabled = !i;
    const next = button("▶", () => show(i + 1), "Next note");
    next.disabled = i === pages.length - 1;
    bar.replaceChildren(
      prev,
      el("b", "", `${i + 1}/${pages.length}`),
      next,
      button(
        "+",
        () => {
          pages.push(sheet());
          show(pages.length - 1);
          input.focus();
        },
        "New note",
      ),
      button(
        "−",
        () => {
          function discard() {
            pages.splice(i, 1);
            if (!pages.length) pages.push(sheet());
            show(Math.min(i, pages.length - 1));
          }
          if (!page.body.trim()) discard();
          else {
            quote.disabled = input.readOnly = true;
            confirmRow(bar, "Discard note?", "Discard", discard, () => show(i));
          }
        },
        "Discard note",
      ),
      el("span", "sb-grow"),
    );
    for (const [name, color] of Object.entries(colors)) {
      const swatch = button(
        "",
        () => {
          page.color = name;
          show(i);
        },
        name,
      );
      swatch.style.background = color;
      swatch.classList.add("sb-color");
      swatch.setAttribute("aria-pressed", String(page.color === name));
      bar.append(swatch);
    }
  }
  refresh();
  show(pad.index);
  return {
    refresh,
    destroy: () => {
      input.onblur();
      delete api.note;
      box.remove();
    },
  };
}
