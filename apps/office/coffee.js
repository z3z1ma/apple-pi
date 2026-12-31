import "./coffee.css";
import { coffeeArt } from "./coffee-art.js";
import { pastry } from "./coffee-pastry.js";
import { station } from "./coffee-service.js";

const menu = {
  roast: { bright: "Light", house: "House", dark: "Dark" },
  dairy: { black: "Black", whole: "Whole", oat: "Oat" },
  cup: { "#fff1cb": "Ivory", "#14766a": "Jade", "#be3b24": "Poppy" },
  pastry: { none: "None", melon: "Melon pan", berry: "Berry cake", roll: "Tea roll" },
};
const notes = {
  bright: "Yuzu peel & orange blossom",
  house: "Black cherry & dark chocolate",
  dark: "Walnut, smoke & burnt sugar",
};
const drinks = { black: "espresso", whole: "latte", oat: "oat latte" };
const name = (s) => `${menu.roast[s.roast]} ${drinks[s.dairy]}`;
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = `ko-${cls}`;
  return node;
}
function button(text, click, cls) {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = click;
  return b;
}
function icon(key, value) {
  const art = el("canvas");
  art.width = art.height = 128;
  const c = art.getContext("2d");
  c.translate(64, 64);
  c.scale(0.8, 0.8);
  if (key === "pastry") pastry(c, value);
  else {
    c.beginPath();
    c.arc(0, 0, 61, 0, Math.PI * 2);
    c.fillStyle = value;
    c.fill();
    c.lineWidth = 6;
    c.strokeStyle = "#5c3b27ba";
    c.stroke();
    c.beginPath();
    c.arc(0, 0, 42, 3.5, 5);
    c.lineWidth = 9;
    c.strokeStyle = "#fff7db75";
    c.stroke();
  }
  return art;
}
function row(s, key, label, change) {
  const group = el("div", null, "choice");
  group.role = "group";
  group.setAttribute("aria-label", label);
  const caption = el("span", label);
  group.append(caption);
  for (const [value, title] of Object.entries(menu[key])) {
    const b = button(title, () => {
      s[key] = value;
      group.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
      b.setAttribute("aria-pressed", "true");
      change();
    });
    b.setAttribute("aria-pressed", String(s[key] === value));
    if (key === "cup" || (key === "pastry" && value !== "none")) b.prepend(icon(key, value));
    group.append(b);
  }
  group.dataset.key = key;
  return group;
}
function order(box, s, start, paint) {
  const note = el("p", notes[s.roast], "note");
  const title = el("h2", name(s));
  function update() {
    note.textContent = notes[s.roast];
    title.textContent = name(s);
    paint(s);
  }
  box.append(
    title,
    note,
    row(s, "roast", "Roast", update),
    row(s, "dairy", "Milk", update),
    row(s, "cup", "Cup", update),
    row(s, "pastry", "Bakery", update),
    button("Brew by hand", () => start("manual"), "main"),
    button("Make it for me", () => start("all"), "link"),
  );
}
const guide = {
  grind: ["Grind the beans", "Turn the crank on the left. Two and a half turns, either way.", "Grind for me"],
  brew: ["Pull a double", "Hold the red knob on the right. Pull down for a faster shot.", "Pull for me"],
  milk: ["Pour your pattern", "Draw on the coffee. Linger for a pool of foam, sweep quickly to pull it into a leaf."],
};
function bar(box, s, service) {
  const [heading, hint, assist] = guide[s.stage],
    { start, auto } = service;
  const progress = el("progress");
  progress.max = 1;
  progress.value = s.stage === "brew" ? s.coffee : s.grind;
  progress.setAttribute("aria-label", heading);
  box.append(el("h2", heading), el("p", hint, "guide"));
  if (s.stage === "milk") {
    const tools = el("div", null, "pours");
    if (auto()) tools.append(button("Stop pour", () => start("pause")));
    else
      tools.append(
        button("Rosetta", () => start("leaf")),
        button("Heart", () => start("heart")),
      );
    tools.append(button("Clear", () => start("clear")));
    box.append(
      tools,
      button("Serve", () => start("serve"), "main"),
    );
  } else {
    box.append(
      progress,
      button(auto() ? "Take over" : assist, () => start(auto() ? "pause" : "assist"), "main"),
    );
  }
  box.append(button("Change order", () => start("order"), "link"));
  return () => {
    if (s.stage === "milk") return;
    const n = s.stage === "brew" ? s.coffee : s.grind;
    if (progress.value !== n) progress.value = n;
  };
}
function memento(s, canvas) {
  const coffeePrint = el("canvas");
  coffeePrint.width = 640;
  coffeePrint.height = 480;
  coffeePrint.getContext("2d").drawImage(canvas, 0, 0, 640, 480);
  const sides = s.pastry === "none" ? "" : ` · ${menu.pastry[s.pastry]}`;
  return {
    coffeePrint,
    ref: `cafe:cup:${crypto.getRandomValues(new Uint32Array(3)).join("-")}`,
    kind: "treat",
    agents: [],
    local: true,
    title: name(s),
    subtitle: `Koharu · ${menu.cup[s.cup]} cup${sides}`,
    body: `${notes[s.roast]}.\n\n18 g in · 36 g out${s.dairy === "black" ? "" : ` · ${menu.dairy[s.dairy]} milk`}`,
  };
}
function serve(box, s, api, card, again) {
  const carried = api.getBag().some((c) => c.ref === card.ref);
  const take = button(
    carried ? "In your bag ✓" : "Carry cup & print",
    () => {
      if (!api.getBag().some((c) => c.ref === card.ref)) api.carry(card);
      take.textContent = "In your bag ✓";
      take.disabled = true;
    },
    "main",
  );
  take.disabled = carried;
  const pick = el("select");
  pick.setAttribute("aria-label", "Paper for quiet time");
  const papers = api.getBag().filter((c) => c.kind !== "treat");
  pick.add(new Option("From your bag…", ""));
  papers.forEach((c, i) => pick.add(new Option(c.title || c.ref, i)));
  const text = papers.length ? "Bring a paper to the quiet table" : "Carry a paper to read it here with your coffee.";
  const focus = button("Quiet table →", () =>
    api.explore("vinyl", null, { quiet: true, cup: card, paper: papers[pick.value] }),
  );
  box.append(el("h2", name(s)), el("p", card.subtitle, "note"), take, el("p", text, "prompt"));
  if (papers.length) box.append(pick);
  box.append(focus, button("Another cup", again, "link"));
}
export function coffee(root, api) {
  let show;
  return (on) => {
    if (on) show ??= counter(root, api);
    show?.(on);
  };
}
function counter(root, api) {
  root.innerHTML = `<div class="ko-shell">
 <header><strong>Koharu</strong><span>小 春 喫 茶</span><button class="ko-vinyl">Turntable</button><button class="ko-back" aria-label="Return to campus">×</button></header>
 <div class="ko-grid"><canvas class="ko-art" aria-label="Koharu espresso counter"></canvas><section class="ko-slip"><div class="ko-stamp"></div><div class="ko-box"></div></section></div></div>`;
  const q = (cls) => root.querySelector(`.ko-${cls}`);
  q("back").onclick = api.close;
  q("vinyl").onclick = () => api.explore("vinyl", null, { quiet: false });
  const box = q("box"),
    canvas = q("art"),
    stamp = q("stamp");
  const s = {
    stage: "order",
    time: 0,
    reduced: false,
    roast: "house",
    cup: "#14766a",
    dairy: "whole",
    pastry: "melon",
  };
  const draw = coffeeArt(canvas),
    service = station(canvas, s, api.sound, render);
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let frame, prev, update, card;
  function render() {
    const focus = box.contains(document.activeElement);
    box.replaceChildren();
    update = null;
    if (root.dataset.stage !== s.stage) root.scrollTop = 0;
    root.dataset.stage = s.stage;
    stamp.textContent = {
      order: "Order ticket",
      grind: "01  /  Mill",
      brew: "02  /  Espresso",
      milk: "03  /  Milk",
      served: "Freshly brewed",
    }[s.stage];
    if (s.stage === "order") {
      card = null;
      order(box, s, service.start, draw);
    } else if (s.stage === "served") {
      draw(s);
      card ??= memento(s, canvas);
      serve(box, s, api, card, () => service.start("order"));
    } else update = bar(box, s, service);
    if (s.stage !== "served") draw(s);
    if (focus) box.querySelector("button")?.focus({ preventScroll: true });
  }
  function paint(now) {
    frame = requestAnimationFrame(paint);
    if (now - prev < 1000 / 62) return;
    const dt = Math.min(0.075, (now - prev) / 1000);
    prev = now;
    s.reduced = api.getReduced() || motion.matches;
    if (service.tick(dt)) {
      update?.();
      draw(s);
    }
  }
  return (on) => {
    cancelAnimationFrame(frame);
    root.hidden = !on;
    if (!on) {
      service.stop();
      return;
    }
    root.scrollTop = 0;
    render();
    prev = -Infinity;
    paint(performance.now());
    box.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  };
}
