import { bolt, crest } from "./avatar-cloth.js";
import { el, button } from "./panes.js";

export const cuts = ["Hoodie", "Pullover", "Waistcoat", "Suit"];
export const cloths = ["Plain", "Gingham", "Breton", "Sashiko", "Garden"];
const haircuts = ["Quiff", "Bob", "Chignon", "Waves", "Ponytail", "Crop"];
const accessories = ["None", "Headphones", "Spectacles", "Pins", "Camellia"];
const pins = ["Pearl", "Compass", "Bluebird", "Peony", "None"];
const trims = { coat: "Top", accent: "Trim", pants: "Trousers", shoes: "Shoes" };
const palettes = [
  ["Canal dusk", "#254766", "#e9b668", "#263149", "#9a5940", 3, 3, 1],
  ["Sunday market", "#e49c38", "#fff2cf", "#455943", "#663932", 1, 1, 2],
  ["Ink & peony", "#873354", "#ffb493", "#38364c", "#272836", 2, 4, 3],
  ["Moss trail", "#39634c", "#f3cc8c", "#654736", "#412e34", 0, 0, 1],
  ["Sailmaker", "#f2e4ca", "#35638d", "#3d5066", "#803d39", 1, 2, 4],
  ["Night bloom", "#51437d", "#c2e0d1", "#262945", "#5b3b51", 3, 4, 0],
];
const colors = {
  cloth: [
    "#f6e8cc",
    "#dbaa73",
    "#b16b40",
    "#7c4338",
    "#e58b74",
    "#ac4136",
    "#7f2849",
    "#582e4c",
    "#ffd177",
    "#dc872b",
    "#c35430",
    "#807a44",
    "#87b29f",
    "#427761",
    "#246264",
    "#102f36",
    "#94b6d2",
    "#5176a1",
    "#374160",
    "#1f2134",
    "#b7a0c2",
    "#825684",
    "#56447f",
    "#34323c",
  ],
  hair: [
    "#19191f",
    "#302235",
    "#482c25",
    "#803b28",
    "#be6841",
    "#f1c278",
    "#f6e3ca",
    "#92847d",
    "#3e5263",
    "#844061",
    "#887cca",
    "#497c79",
  ],
  skin: [
    "#482821",
    "#643925",
    "#80432d",
    "#965436",
    "#b77051",
    "#c3855c",
    "#d89b74",
    "#efaa81",
    "#eeae91",
    "#ffcfb2",
    "#f8d8bb",
    "#ffe1c9",
  ],
  eye: [
    "#2a2536",
    "#5d352f",
    "#91502b",
    "#b77933",
    "#65783d",
    "#357359",
    "#308a89",
    "#324c74",
    "#588eb8",
    "#74578d",
    "#a04b54",
    "#545563",
  ],
};
export function group(name, ...nodes) {
  const n = el("div", "tw-" + name);
  n.append(...nodes);
  return n;
}
export function press(text, fn, name = "", hint) {
  const b = button(text, fn, name ? "tw-" + name : "");
  b.type = "button";
  if (hint) {
    b.title = hint;
    b.setAttribute("aria-label", hint);
  }
  return b;
}
function ink(node, look) {
  for (const key of ["coat", "accent", "pants", "shoes", "hair", "skin", "eye"])
    node.style.setProperty("--tw-" + key, look[key]);
}

// Flat pattern drawings use the same dyes as the figure in the mirror.
const necklines = [
  `<path fill="var(--tw-coat)" d="M23 17Q17 1 37 2Q56 1 56 18L40 27Z"/><path d="M25 10L36 21 49 10M32 19V30M41 19V28M23 45L28 37H44L49 45V49H23Z" stroke="#fff0ce"/>`,
  `<path d="M24 8Q36 28 48 8L43 6Q36 17 29 6Z" fill="var(--tw-accent)"/><path d="M20 24H52V30H20Z" fill="var(--tw-accent)" stroke="none"/><path d="M20 31H52M20 48H52" stroke="#fff0ce"/>`,
  `<path fill="var(--tw-coat)" d="M25 9L36 29 47 9 52 12 49 27 52 52 40 55 36 51 32 55 20 52 23 27 20 12Z"/><path d="M34 12H38L40 21 36 27 32 21Z" fill="var(--tw-accent)"/><path d="M36 31V49M24 41L31 40M41 40L48 41" stroke="#ffe2ac"/>`,
  `<path fill="#fff6ea" d="M26 8L36 38 46 8Z"/><path d="M34 12H38L40 24 36 33 32 24Z" fill="var(--tw-accent)"/><path d="M26 8L21 16 26 17 23 21 36 38 50 21 46 17 51 16 46 8M36 38V54"/><path d="M42 31L49 30" stroke="var(--tw-accent)" stroke-width="3"/>`,
];
function garment(i) {
  return (
    `<path fill="${i === 2 ? "#fff0d9" : "var(--tw-coat)"}" d="M27 7L14 13Q9 16 8 24L2 45 12 49 21 28 19 54Q36 57 53 54L51 28 60 49 70 45 64 24Q62 14 58 13L45 7Q36 15 27 7Z"/><path stroke="var(--tw-accent)" stroke-width="3" d="M4 42L13 45M59 45L68 42"/>` +
    necklines[i]
  );
}
const hair = [
  "M17 33Q10 21 18 14L14 7Q30 10 40 3Q61 1 56 33L50 24 43 18Q30 25 21 22Z",
  "M12 44Q8 6 36 6T60 44L52 48 49 23 21 23 20 48Z",
  "M18 35Q10 13 27 10Q23 1 36 1T45 10Q64 19 54 35L49 24 38 16Q33 21 22 23Z",
  "M15 43Q4 37 12 28Q5 19 17 15Q16 6 29 7Q38 1 45 7Q58 4 58 16Q68 21 61 30Q67 47 51 45L50 24Q43 18 40 21Q28 15 22 26L21 47Z",
  "M16 32Q10 7 33 7Q45 1 55 11Q69 12 63 38L67 50Q54 46 53 29L48 20Q32 15 22 24Z",
  "M17 31Q13 6 36 6T55 31L50 21 44 21 37 17 27 20 21 19Z",
];
function cut(i) {
  return `<ellipse cx="36" cy="31" rx="18" ry="22" fill="var(--tw-skin)"/><path d="${hair[i]}" fill="var(--tw-hair)"/><path d="M31 43Q36 47 41 43"/><path stroke="#302724" stroke-width="3" d="M28 32V34M44 32V34"/>`;
}
function drawing(path) {
  const n = el("span", "tw-drawing");
  n.innerHTML = `<svg aria-hidden="true" viewBox="0 0 72 60" fill="none" stroke="#3f3026" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  return n;
}
function tile(key, i) {
  if (key === "outfit") return drawing(garment(i));
  if (key === "cut") return drawing(cut(i));
  const chip = el("canvas", key === "fabric" ? "tw-chip" : "tw-medal");
  chip.width = 180;
  chip.height = key === "fabric" ? 108 : 180;
  chip.dataset.print = key;
  chip.setAttribute("aria-hidden", "true");
  return chip;
}
function section(title, content) {
  return group("section", el("h3", "", title), content);
}
function choices(ctx, key, title, names, picture = false) {
  const grid = group(picture ? "tiles" : "chips");
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", title);
  grid.style.setProperty("--count", names.length);
  names.forEach((name, i) => {
    const b = press(name, () => ctx.change({ [key]: i }), "option");
    b.dataset.field = key;
    b.dataset.value = i;
    if (picture) b.prepend(tile(key, i));
    grid.append(b);
  });
  return section(title, grid);
}
function spool(ctx, key, value) {
  const b = press("", () => ctx.change({ [key]: value }), "swatch", value);
  b.style.setProperty("--dye", value);
  b.dataset.field = key;
  b.dataset.value = value;
  return b;
}
function bank(ctx, key, title, palette) {
  const custom = el("input", "tw-tint");
  custom.type = "color";
  custom.dataset.tint = key;
  custom.setAttribute("aria-label", "Custom " + title.toLowerCase() + " color");
  custom.title = custom.getAttribute("aria-label");
  custom.onchange = () => ctx.change({ [key]: custom.value });
  const dye = el("label", "tw-custom", "Custom");
  dye.append(custom);
  const hex = el("input", "tw-hex");
  hex.dataset.hex = key;
  hex.type = "text";
  hex.maxLength = 7;
  hex.autocomplete = "off";
  hex.spellcheck = false;
  hex.setAttribute("aria-label", title + " hex color");
  hex.onchange = () => {
    const match = /^#?([\da-f]{6})$/i.exec(hex.value.trim());
    if (match) ctx.change({ [key]: "#" + match[1].toLowerCase() });
    else {
      hex.value = ctx.look[key];
      ctx.say("Use six hex digits, like #246264");
    }
  };
  hex.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) hex.blur();
  };
  const head = group("label", el("h3", "", title), group("row", hex, dye));
  return group("section", head, group("colors", ...palette.map((v) => spool(ctx, key, v))));
}
function channels(ctx) {
  const slots = group("slots");
  for (const [key, name] of Object.entries(trims)) {
    const b = press(name, () => ctx.tab("Dyes", key), "slot");
    const s = el("span", "tw-silk");
    s.style.background = `var(--tw-${key})`;
    b.prepend(s);
    b.setAttribute("aria-pressed", String(ctx.page === "Dyes" && ctx.dye === key));
    slots.append(b);
  }
  return slots;
}
function proportions(ctx) {
  const box = group("sliders");
  for (const [key, name, min, max] of [
    ["height", "Height", 0.94, 1.07],
    ["width", "Frame", 0.89, 1.1],
  ]) {
    const ruler = el("input", "");
    ruler.type = "range";
    ruler.min = min;
    ruler.max = max;
    ruler.step = 0.001;
    ruler.dataset.shape = key;
    ruler.oninput = () => ctx.adjust({ [key]: ruler.valueAsNumber });
    ruler.onchange = () => ctx.change({ [key]: ruler.valueAsNumber });
    const tag = el("label", "", name);
    tag.append(ruler);
    box.append(tag);
  }
  return section("Proportions", box);
}
function lookTile(name, style, fn) {
  const tile = press("", fn, "look", "Try " + name);
  const swatches = Object.keys(trims).map((key) => el("span", "tw-" + key));
  const tag = group(
    "ticket",
    el("strong", "", name),
    el("small", "", cloths[style.fabric] + " · " + cuts[style.outfit]),
  );
  ink(tile, style);
  tile.append(group("patch", ...swatches), tag);
  return tile;
}
function collection(ctx) {
  const rack = group("rack");
  for (const [name, coat, accent, pants, shoes, outfit, fabric, brooch] of palettes) {
    const style = { coat, accent, pants, shoes, outfit, fabric, brooch };
    rack.append(lookTile(name, style, () => ctx.change(style)));
  }
  return section("House collection", rack);
}
function saved(ctx) {
  const shelf = group("saved");
  const save = press("Keep this look", ctx.save, "save");
  shelf.append(group("label", el("h3", "", "My looks"), save));
  for (const item of ctx.saved) {
    const wear = lookTile(item.name, item.style, () => ctx.change(item.style));
    const del = press("×", () => ctx.remove(item), "delete", "Remove " + item.name);
    shelf.append(group("item", wear, del));
  }
  if (!ctx.saved.length)
    shelf.append(el("p", "tw-sub", "Keep a fitting here to try it again. Looks and photos last for this window only."));
  return shelf;
}
export function samples(ctx) {
  if (ctx.page === "Outfit")
    return [
      choices(ctx, "outfit", "Cut", cuts, true),
      choices(ctx, "fabric", "Cloth", cloths, true),
      choices(ctx, "brooch", "Brooch & back motif", pins, true),
      section("Colors", channels(ctx)),
    ];
  if (ctx.page === "Features")
    return [
      choices(ctx, "cut", "Hairstyle", haircuts, true),
      choices(ctx, "accessory", "Accessories", accessories),
      bank(ctx, "hair", "Hair", colors.hair),
      bank(ctx, "skin", "Skin", colors.skin),
      bank(ctx, "eye", "Eyes", colors.eye),
      proportions(ctx),
    ];
  if (ctx.page === "Dyes") return [channels(ctx), bank(ctx, ctx.dye, trims[ctx.dye], colors.cloth), collection(ctx)];
  return [saved(ctx), collection(ctx), press("Original appearance", () => ctx.change(ctx.initial), "reset")];
}
function paint(canvas, look) {
  const cache = look.coat + look.accent;
  if (canvas.dataset.dyes === cache) return;
  canvas.dataset.dyes = cache;
  const c = canvas.getContext("2d");
  const value = Number(canvas.parentNode.dataset.value);
  c.save();
  c.clearRect(0, 0, canvas.width, canvas.height);
  if (canvas.dataset.print === "fabric") {
    c.scale(0.5, 0.5);
    bolt(c, { ...look, fabric: value });
  } else {
    c.translate(90, 90);
    crest(c, { ...look, brooch: value });
    if (value === 4) {
      c.strokeStyle = "#85683b";
      c.lineWidth = 5;
      c.beginPath();
      c.arc(0, 0, 68, 0, Math.PI * 2);
      c.moveTo(-45, 45);
      c.lineTo(45, -45);
      c.stroke();
    }
  }
  c.restore();
}
export function updateSamples(root, look) {
  for (const c of root.querySelectorAll("[data-print]")) paint(c, look);
  ink(root, look);
  for (const b of root.querySelectorAll("[data-field]"))
    b.setAttribute("aria-pressed", String(b.dataset.value === String(look[b.dataset.field])));
  for (const c of root.querySelectorAll("[data-hex]")) c.value = look[c.dataset.hex];
  for (const c of root.querySelectorAll("[data-tint]")) c.value = look[c.dataset.tint];
  for (const c of root.querySelectorAll("[data-shape]")) c.value = look[c.dataset.shape];
}
