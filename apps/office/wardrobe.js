import "./wardrobe.css";
import { el } from "./panes.js";
import { album } from "./workspace.js";
import { dressing } from "./avatar.js";
import { fitting } from "./fitting.js";
import { mirror, memento } from "./wardrobe-print.js";
import { samples, updateSamples, press, group, cuts, cloths } from "./wardrobe-samples.js";

const seed = "Camellia afternoon";
const pages = ["Outfit", "Dyes", "Features", "Looks"];
const poses = { stand: "Stand", walk: "Walk", greet: "Wave", read: "Read" };
const same = (a, b) => Object.keys(a).every((key) => a[key] === b[key]);
function description(look) {
  return `${cloths[look.fabric]} ${cuts[look.outfit]}`;
}
function nameOf(ctx) {
  return ctx.saved.find((item) => same(item.style, ctx.look))?.name ?? description(ctx.look);
}
function shop() {
  const brand = group("brand");
  brand.innerHTML = `<svg viewBox="0 0 72 52" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
 <ellipse cx="13" cy="12" rx="10" ry="7" transform="rotate(28 13 12)"/><ellipse cx="13" cy="40" rx="10" ry="7" transform="rotate(-28 13 40)"/>
 <path d="M21 16L68 46Q58 47 34 31L21 20M21 36L68 6Q58 5 34 21L21 32M30 26L10 15M30 26L10 37"/><circle cx="33" cy="26" r="4" fill="#163834"/>
 </svg><span>Tailor’s <em>Mirror</em></span>`;
  return brand;
}
function pop(ctx, title) {
  const d = el("dialog", "tw-dialog");
  d.setAttribute("aria-label", title);
  const exit = press("×", () => d.close(), "close", "Cancel");
  d.append(group("bar", el("h2", "", title), exit));
  d.onclose = () => d.remove();
  ctx.root.append(d);
  return d;
}
function field(label, value, maxLength) {
  const input = el("input", "tw-text");
  input.type = "text";
  input.maxLength = maxLength;
  input.value = value.slice(0, maxLength);
  input.autocomplete = "off";
  input.setAttribute("aria-label", label);
  return input;
}
function saveLook(ctx) {
  const d = pop(ctx, "Keep a look");
  const name = field("Look name", nameOf(ctx), 36);
  const add = press(
    "Keep in Looks",
    () => {
      ctx.saved.unshift({ name: name.value.trim(), style: ctx.look });
      ctx.api.sound("paper");
      d.close();
      ctx.tab("Looks");
    },
    "primary",
  );
  name.oninput = () => (add.disabled = !name.value.trim());
  name.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) add.click();
  };
  d.append(el("p", "tw-sub", "Saved in this window, including colors and features."), name, add);
  d.showModal();
  name.focus();
  name.select();
}
function removeLook(ctx, item) {
  const d = pop(ctx, "Remove this look?");
  const del = press(
    "Remove",
    () => {
      ctx.saved.splice(ctx.saved.indexOf(item), 1);
      d.close();
      ctx.tab("Looks");
    },
    "primary",
  );
  d.append(
    el("strong", "", item.name),
    el("p", "tw-sub", "Your fitting, worn outfit and photos will not change."),
    del,
  );
  d.showModal();
}
function addPhoto(canvas, title) {
  if (album.length >= 24) return false;
  canvas.remove();
  canvas.className = "";
  canvas.setAttribute("aria-label", title);
  album.unshift({ canvas, title, date: new Date(), deleted: false });
  document.dispatchEvent(new CustomEvent("shoeboxchange"));
  return true;
}
function portrait(ctx) {
  const d = pop(ctx, "Studio portrait");
  const title = field("Title", nameOf(ctx), 36);
  const caption = field(
    "Caption",
    `${poses[ctx.pose]} · ${description(ctx.look)} · ${new Date().toLocaleDateString()}`,
    66,
  );
  const print = el("canvas", "tw-print");
  print.setAttribute("aria-label", "Preview of the print for Photos");
  const note = el("p", "tw-sub", "A private print in Photos, for this window only.");
  note.setAttribute("role", "status");
  const sitter = ctx.fit.capture();
  function develop() {
    memento(print, ctx.glass, sitter, title.value, caption.value, ctx.look);
  }

  const add = press(
    "Add to Photos",
    () => {
      if (!addPhoto(print, title.value.trim() || "Studio portrait")) {
        note.textContent = "Roll full. Empty Trash in Photos before adding this print.";
        return;
      }
      add.disabled = true;
      ctx.api.sound("paper");
      d.close();
      ctx.say("Saved to Photos");
    },
    "primary",
  );
  title.oninput = caption.oninput = develop;
  const close = press("Retake", () => d.close(), "secondary", "Return to the mirror and try another pose");
  const form = group(
    "form",
    el("label", "", "Title"),
    title,
    el("label", "", "Caption"),
    caption,
    note,
    group("row", close, add),
  );
  d.append(group("proof", print, form));
  ctx.api.sound("camera");
  develop();
  d.showModal();
}
function studio(ctx) {
  const glass = el("canvas", "tw-glass"),
    stage = group("stage");
  glass.setAttribute("aria-hidden", "true");
  ctx.glass = glass;
  const frame = group("frame", glass, stage);
  const holder = group("holder", frame);
  const zoom = press("Face", () => ctx.fit.zoom(ctx.zoom > 1.5 ? 1 : 2.4), "zoom");
  const turn = (dir) => () => ctx.fit.turn(ctx.yaw + (dir * Math.PI) / 4);
  const front = press("Reset", () => ctx.fit.reset(), "", "Face forward at full length");
  const view = group(
    "view",
    press("↶", turn(-1), "turn", "Turn left"),
    press("↷", turn(1), "turn", "Turn right"),
    zoom,
    front,
  );
  const pose = group("poses");
  for (const [name, text] of Object.entries(poses)) {
    const b = press(text, () => choose(name));
    b.dataset.pose = name;
    pose.append(b);
  }
  function choose(name) {
    ctx.pose = name;
    ctx.fit.pose(name);
    for (const b of pose.children) b.setAttribute("aria-pressed", String(name === b.dataset.pose));
  }
  function onView(yaw, level) {
    ctx.yaw = yaw;
    ctx.zoom = level;
    zoom.textContent = level > 1.5 ? "Body" : "Face";
    zoom.title = level > 1.5 ? "Show full length" : "Zoom to face";
  }
  const hint = el("small", "tw-hint", "Drag to turn · Scroll to zoom");
  const node = group("studio", holder, group("controls", pose, view), hint);
  function start() {
    mirror(glass);
    ctx.fit = fitting(stage, ctx.look, ctx.api.getReduced, onView);
    onView(0, 1);
    choose(ctx.pose);
    if (ctx.page === "Features") ctx.fit.zoom(2.4);
  }
  return { node, start };
}
function fittingBook(ctx) {
  const tabs = group("tabs");
  const body = group("body");
  const heading = group("status");
  heading.setAttribute("role", "status");
  const restore = press("Revert", () => ctx.change(ctx.worn), "revert", "Restore what you are wearing");
  const wear = press(
    "Wear & return",
    () => {
      ctx.api.wear(ctx.look);
      ctx.worn = ctx.look;
      ctx.api.close();
      ctx.api.notice("Outfit on · V switches third-person view");
    },
    "primary",
  );
  const footer = group("footer", heading, restore, wear);
  const book = group("book", tabs, body, footer);
  const buttons = pages.map((name) => press(name, () => ctx.tab(name)));
  tabs.append(...buttons);
  function tab(name, dye = ctx.dye) {
    if (ctx.page === "Features" && name !== "Features") ctx.fit.zoom(1);
    if (ctx.page !== "Features" && name === "Features") ctx.fit.zoom(2.4);
    const index = pages.indexOf(name);
    const refocus = body.contains(document.activeElement);
    ctx.page = name;
    ctx.dye = dye;
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    body.replaceChildren(...samples(ctx));
    body.scrollTop = 0;
    if (refocus) buttons[index].focus({ preventScroll: true });
    sync();
  }
  function sync() {
    updateSamples(book, ctx.look);
    const changed = !same(ctx.look, ctx.worn);
    restore.disabled = !changed;
    heading.replaceChildren(el("strong", "", nameOf(ctx)), el("span", "", changed ? "Fitting only" : "Wearing now"));
  }
  return { book, tab, sync };
}
function containFocus(root, event) {
  const controls = [...root.querySelectorAll("button:enabled,input")].filter((n) => n.getClientRects().length);
  const [first, last] = [controls[0], controls.at(-1)];
  if (document.activeElement !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
function shortcuts(ctx, event) {
  if (ctx.root.querySelector("dialog[open]")) return;
  if (event.key === "Tab") return containFocus(ctx.root, event);
  if (event.target.matches("input")) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    ctx.undo(event.shiftKey ? 1 : -1);
  }
}
function cuttingRoom(ctx) {
  const { node, start } = studio(ctx);
  const { book, tab, sync } = fittingBook(ctx);
  const close = press("×", ctx.api.close, "close", "Close without wearing · Esc");
  const prev = press("Undo", () => ctx.undo(-1), "undo", "Undo fitting · ⌘/Ctrl Z");
  const next = press("Redo", () => ctx.undo(1), "redo", "Redo fitting · ⇧ ⌘/Ctrl Z");
  const photo = press("Portrait…", () => portrait(ctx), "camera");
  const header = group("header", shop(), prev, next, photo, close);
  const message = el("div", "tw-message");
  message.setAttribute("role", "status");
  let timer, preview;
  // A slider drag previews at the display rate and makes one undo entry on release.
  function adjust(patch) {
    cancelAnimationFrame(preview);
    preview = requestAnimationFrame(() => ctx.fit.dress({ ...ctx.look, ...patch }));
  }
  function say(text) {
    clearTimeout(timer);
    message.textContent = text;
    timer = setTimeout(() => (message.textContent = ""), 4200);
  }
  function apply() {
    cancelAnimationFrame(preview);
    prev.disabled = !ctx.index;
    next.disabled = ctx.index === ctx.history.length - 1;
    if (ctx.look !== ctx.history[ctx.index]) {
      ctx.look = ctx.history[ctx.index];
      ctx.fit.dress(ctx.look);
    }
    sync();
  }
  function undo(delta) {
    if (!ctx.history[ctx.index + delta]) return;
    ctx.index += delta;
    apply();
  }
  function change(patch) {
    const next = dressing(seed, { ...ctx.look, ...patch });
    if (!same(ctx.look, next)) {
      ctx.history.splice(++ctx.index, Infinity, next);
      if (ctx.history.length > 64) {
        ctx.history.shift();
        ctx.index--;
      }
    }
    apply();
  }
  ctx.root.onkeydown = (e) => shortcuts(ctx, e);
  ctx.root.replaceChildren(header, group("main", node, book), message);
  Object.assign(ctx, {
    change,
    tab,
    undo,
    say,
    adjust,
    save: () => saveLook(ctx),
    remove: (item) => removeLook(ctx, item),
  });
  start();
  tab(ctx.page);
  apply();
  ctx.root.querySelector(".tw-tabs [aria-pressed=true]").focus({ preventScroll: true });
  return () => {
    clearTimeout(timer);
    cancelAnimationFrame(preview);
    ctx.fit.dispose();
    ctx.root.onkeydown = null;
    for (const key of ["fit", "glass", "tab", "change", "undo", "adjust", "say", "save", "remove"]) delete ctx[key];
    ctx.root.replaceChildren();
  };
}
export function wardrobe(root, api) {
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Tailor’s Mirror");
  root.setAttribute("aria-modal", "true");
  const initial = dressing(seed);
  const ctx = {
    root,
    api,
    history: [initial],
    look: initial,
    index: 0,
    initial,
    worn: initial,
    page: "Outfit",
    dye: "coat",
    pose: "stand",
    saved: [],
  };
  let dispose;
  return (on) => {
    root.querySelector("dialog[open]")?.close();
    dispose?.();
    dispose = null;
    if (!on) return;
    dispose = cuttingRoom(ctx);
  };
}
