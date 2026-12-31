import { btn, el } from "./theatre-ui.js";
import { renderSlide } from "./theatre-slide.js";
import "./theatre-stage.css";

const icons = {
  Exit: "M10 5H4v14h6m4-12 5 5-5 5m5-5H8",
  Previous: "m15 5-7 7 7 7",
  Next: "m9 5 7 7-7 7",
  Source: "M14 4H4v16h16V10M10 14 20 4m-6 0h6v6",
  Laser: "M12 2v5m0 10v5M2 12h5m10 0h5M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M13 12a1 1 0 1 0-2 0 1 1 0 1 0 2 0",
  Notes: "M3 4h18v12l-5 5H3zM8 9h8m-8 4h4m3 7v-5h5",
  Clean: "M3 9V4h6m6 0h6v5m0 6v5h-6m-6 0H3v-5",
};

function tool(label, title, action) {
  const button = btn("", action, "th-stage-button");
  // Fixed artwork only. Nothing from the talk goes through HTML.
  button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[label]}"/></svg>`;
  button.title = title;
  button.setAttribute("aria-label", title);
  if (label !== "Previous" && label !== "Next") button.append(el("span", "", label));
  return button;
}

const pad = (n) => String(n).padStart(2, "0");

function transport(count, go, screen) {
  const section = el("div", "th-stage-transport"),
    prev = tool("Previous", "Previous slide (←)", () => go(-1)),
    next = tool("Next", "Next slide (→)", () => go(1)),
    number = el("span", "th-stage-number"),
    counter = el("span", "th-stage-count"),
    cue = el("input", "th-stage-track");
  counter.append(number, el("span", "", ` / ${pad(count)}`));
  counter.setAttribute("role", "status");
  cue.type = "range";
  cue.min = "1";
  cue.max = String(count);
  cue.disabled = count === 1;
  cue.setAttribute("aria-label", "Jump to slide");
  let current;
  cue.oninput = () => go(cue.valueAsNumber - current - 1, false);
  section.append(prev, counter, cue, next);
  return {
    section,
    update(index) {
      current = index;
      number.textContent = pad(index + 1);
      if ((index === 0 && document.activeElement === prev) || (index === count - 1 && document.activeElement === next))
        screen.focus();
      prev.disabled = index === 0;
      next.disabled = index === count - 1;
      cue.value = String(index + 1);
      cue.style.setProperty("--at", `${(index / Math.max(1, count - 1)) * 100}%`);
    },
  };
}

// Keep the old print beneath the incoming one. A second command during a
// dissolve immediately retires the prior transition, including any photo.
function project(frame, print, direction, animate) {
  const old = frame.lastElementChild;
  if (!animate || !old) return frame.replaceChildren(print);
  old.getAnimations().forEach((a) => a.cancel());
  frame.replaceChildren(old, print);
  old.setAttribute("aria-hidden", "true");
  const timing = { duration: 560, easing: "cubic-bezier(.19,.75,.2,1)" };
  old.animate([{}, { transform: `translateX(${-direction * 4}%) scale(1.085)`, opacity: 0 }], timing);
  print.animate([{ opacity: 0, transform: `translateX(${direction * 3}%) scale(1.07)` }, {}], timing).onfinish = () =>
    old.remove();
}

function presenter(deck, stage) {
  const panel = el("aside", "th-stage-notes private-surface"),
    heading = el("div", "th-stage-cue"),
    time = el("time"),
    copy = el("div", "th-stage-text"),
    next = el("div", "th-stage-upcoming"),
    toggle = tool("Notes", "Presenter notes on this screen", () => (panel.hidden ? prompt() : hide())),
    start = performance.now();
  let timer, current;
  toggle.hidden = deck.revision != null;
  copy.tabIndex = 0;
  time.title = "Elapsed since start of show";
  heading.append(el("strong", "", "On this screen"), time);
  panel.setAttribute("aria-label", "Presenter notes");
  stage.append(panel);
  function clock() {
    const sec = Math.floor((performance.now() - start) / 1000);
    time.textContent = `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`;
  }
  function update(index) {
    current = index;
    if (!panel.contains(copy)) return;
    const after = deck.slides[index + 1];
    copy.textContent = deck.slides[index].notes?.trim() || "No notes for this slide.";
    copy.scrollTop = 0;
    next.replaceChildren(el("strong", "", after ? "Up next" : "Final slide"));
    if (after) next.append(el("span", "", after.title || `Slide ${index + 2}`));
  }
  function reveal() {
    panel.replaceChildren(heading, copy, next);
    update(current);
    clock();
    timer = setInterval(clock, 1000);
    toggle.focus();
  }
  function prompt() {
    panel.hidden = false;
    toggle.setAttribute("aria-pressed", "true");
    const confirm = btn("Show on this screen", reveal, "th-stage-confirm");
    panel.append(
      el("strong", "", "Presenter notes"),
      el("p", "", "Anyone watching this screen will see your notes. They stay out of shared editions."),
      confirm,
    );
    // A presenter hitting Space to advance must not reveal notes.
    panel.tabIndex = -1;
    panel.focus();
  }
  function hide() {
    clearInterval(timer);
    toggle.setAttribute("aria-pressed", "false");
    panel.hidden = true;
    panel.replaceChildren();
    copy.textContent = "";
  }
  hide();
  return { toggle, update, hide, panel };
}

function screenControls(screen, go, reveal) {
  const lens = el("div", "th-stage-lens"),
    laser = tool("Laser", "Laser spotlight (L)", () => set(lens.hidden));
  screen.append(lens);
  function set(on) {
    lens.hidden = !on;
    laser.setAttribute("aria-pressed", String(on));
    screen.classList.toggle("th-stage-lit", on);
  }
  set(false);
  function aim(e) {
    if (lens.hidden) return;
    const rect = screen.getBoundingClientRect();
    lens.style.left = `${Math.min(100, Math.max(0, (100 * (e.clientX - rect.left)) / rect.width))}%`;
    lens.style.top = `${Math.min(100, Math.max(0, (100 * (e.clientY - rect.top)) / rect.height))}%`;
  }
  let press;
  screen.onpointermove = aim;
  screen.onpointercancel = () => {
    press = null;
  };
  screen.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    screen.setPointerCapture(e.pointerId);
    press = e;
    aim(e);
  };
  screen.onpointerup = (e) => {
    if (press?.pointerId !== e.pointerId) return;
    const dx = e.clientX - press.clientX,
      dy = e.clientY - press.clientY;
    press = null;
    if (e.clientY >= window.innerHeight - 48 && reveal()) return;
    if (!lens.hidden || Math.abs(dy) > Math.max(20, Math.abs(dx))) return;
    if (Math.abs(dx) > 36) go(-Math.sign(dx));
    else if (Math.abs(dx) < 10) go(e.clientX < screen.clientWidth * 0.25 ? -1 : 1);
  };
  return laser;
}

function keyboard(e, actions) {
  if (e.key === "Tab") return void actions.reveal();
  const key = e.key.toLowerCase();
  if (key === " " && e.target.closest("button")) return;
  if (key !== "escape" && e.target.closest(".th-stage-text")) return;
  const fn = actions[key];
  if (typeof fn !== "function") return;
  e.preventDefault();
  if (!e.repeat || key.startsWith("arrow")) fn();
}

export function present({ root, deck, index = 0, onClose, onInspect, reduced }) {
  const stage = el("dialog", "th-stage private-surface"),
    screen = el("div", "th-stage-screen"),
    frame = el("div", "th-stage-frame"),
    bar = el("div", "th-stage-bar"),
    tools = el("div", "th-stage-tools"),
    hint = el("div", "th-stage-hint", "Esc or tap the bottom edge for controls"),
    count = deck.slides.length;
  stage.setAttribute("aria-label", deck.title || "Slide show");
  screen.tabIndex = -1;
  screen.autofocus = true;
  screen.append(frame);
  stage.append(screen, bar, hint);
  const notes = presenter(deck, stage),
    nav = transport(count, go, screen),
    laser = screenControls(screen, go, reveal),
    source = tool("Source", "Inspect this slide’s source", () => onInspect(deck.slides[index], index)),
    exit = tool("Exit", "Exit show (Esc)", close);
  tools.append(source, laser, notes.toggle, tool("Clean", "Hide controls (F)", clean));
  bar.append(exit, nav.section, tools);
  let timer;
  function clean() {
    if (reveal()) return;
    notes.hide();
    screen.focus();
    bar.hidden = true;
    hint.hidden = false;
    timer = setTimeout(() => (hint.hidden = true), 2400);
  }
  function reveal() {
    if (!bar.hidden) return false;
    clearTimeout(timer);
    hint.hidden = true;
    bar.hidden = false;
    return true;
  }
  function go(step, animate = true) {
    if (step === 0 && frame.childElementCount) return;
    const dest = index + step;
    if (dest < 0 || dest >= count) return;
    index = dest;
    const slide = deck.slides[index];
    project(
      frame,
      renderSlide(slide, { deck, index }),
      Math.sign(step),
      animate && !reduced && !matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
    nav.update(index);
    const title = slide.source ? "Inspect this slide’s source and ask a question" : "Ask about this slide";
    source.title = title;
    source.setAttribute("aria-label", title);
    source.lastElementChild.textContent = slide.source ? "Source" : "Ask";
    notes.update(index);
  }
  function escape() {
    if (reveal()) return;
    if (!notes.panel.hidden) {
      notes.hide();
      screen.focus();
    } else close();
  }
  const forward = () => go(1),
    back = () => go(-1);
  stage.onkeydown = (e) => {
    e.stopPropagation();
    if (e.metaKey || e.altKey || e.ctrlKey || e.isComposing) return;
    keyboard(e, {
      reveal,
      escape,
      f: clean,
      l: () => laser.click(),
      arrowleft: back,
      arrowup: back,
      pageup: back,
      arrowright: forward,
      arrowdown: forward,
      pagedown: forward,
      " ": forward,
      home: () => go(-index),
      end: () => go(count - 1 - index),
    });
  };
  stage.oncancel = (e) => {
    e.preventDefault();
    escape();
  };
  function close() {
    if (!stage.parentNode) return;
    clearTimeout(timer);
    notes.hide();
    stage.close();
    stage.remove();
    onClose(index);
  }
  stage.onclose = close;
  hint.hidden = true;
  root.append(stage);
  stage.showModal();
  go(0, false);
  return { close };
}
