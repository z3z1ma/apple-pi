import "./fishing.css";
import { grounds, tackle } from "./fishing-data.js";
import { seascape, illustrate, species } from "./fishing-art.js";
import { catchbook } from "./fishing-log.js";

const icons = {
  book: "M12 6Q7 3 2 5v15q5-2 10 0 5-2 10 0V5Q17 3 12 6v14M16 3v9l2-2 2 2V4",
  help: "M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M9 9a3.1 3.1 0 1 1 4.8 2.6Q12 13 12 14m0 3v.25",
  assist:
    "M22 12A10 10 0 1 0 2 12a10 10 0 1 0 20 0M16.5 12a4.5 4.5 0 1 0-9 0 4.5 4.5 0 1 0 9 0M4 6l4.4 3M6 4l3 4.4M18 4l-3 4.4M20 6l-4.4 3M4 18l4.4-3M6 20l3-4.4M20 18l-4.4-3M18 20l-3-4.4",
  exit: "M5 5l14 14M5 19L19 5",
  hook: "M16 7v8a6 6 0 0 1-12 0v-4l3 3M18.5 4.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
  float: "M12 2v5m0 8v4M8 12v-2a4 4 0 1 1 8 0v2m-14 2q2.5-2 5 0t5 0q2.5-2 5 0t5 0M5 20h2m10 0h2",
  reel: "M18 11a7 7 0 1 1-14 0 7 7 0 1 1 14 0M14 11a3 3 0 1 1-6 0 3 3 0 1 1 6 0M11 11l7 8h4M2 4h9",
  release: "M2 10q7-8 15 0l5-4v8l-5-4q-8 8-15 0M7 10h.2M3 19q3-2 6 0t6 0 6 0",
};
const icon = (id) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[id]}"/></svg>`;
const brand = `<div class="fs-brand"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M3 28c5-5 9 5 14 0s9 5 14 0 9 5 14 0M9 35c4-3 8 4 13 0s10 4 16 0M15 41q9 5 18 0M12 24a12 12 0 1 1 24 0M24 3v4M9 9l3 3M39 9l-3 3M3 21l4 1M45 21l-4 1M33 16l-13 9-5-5m6 2 1-4 6 1"/></svg><span>South <i>Shore</i></span></div>`;
const top = `<header>${brand}<nav aria-label="Fishing">
<button class="fs-help" title="How to fish · ?" aria-label="How to fish">${icon("help")}</button>
<button class="fs-assist" title="Assist · No bite timer or line loss · A" aria-pressed="false">${icon("assist")}<span>Assist</span></button>
<button class="fs-book" title="Catchbook · B">${icon("book")}Catchbook</button>
<button class="fs-exit" title="Leave South Shore · Esc" aria-label="Leave South Shore">${icon("exit")}</button>
</nav></header>`;
const help = `<dialog class="fs-guide" aria-label="How to fish"><div>
<h2>How to fish</h2><button class="fs-done" aria-label="Close instructions">${icon("exit")}</button>
<p><b>Pick your water.</b> Tap the sea or use ← → to choose a fishing ground. Find the species that live there in the Catchbook.</p>
<p><b>Cast.</b> Use the gold button or Space. A little dip is a nibble. Wait for a bite, then press again to set the hook.</p>
<p><b>Play the line.</b> Hold to reel in. Let go during a run or if the needle approaches red. Reel again before the line goes slack. Bring the fish all the way in to log it.</p>
<p><b>Take it easy.</b> Assist (A) lets a bite wait and manages tension for you. Hold to reel at your own pace.</p>
<p><b>Catch & release.</b> Catches stay in this window’s book (B). Floating bottles carry workspace ideas, also in the book. Nothing is posted.</p></div></dialog>`;
const rig = `<div class="fs-rig">
<div class="fs-grounds" role="group" aria-label="Choose a ground with left and right arrows">${grounds.map(({ name }, i) => `<button title="${name} · ${12 + 12 * i} m" aria-pressed="false">${name}<small>${12 + 12 * i} m</small></button>`).join("")}</div>
<div class="fs-watch" hidden><strong></strong><span></span><div class="fs-haul" hidden><i></i></div></div>
<div class="fs-line" hidden><div><b>Tension</b><span class="fs-cue" role="status"></span></div><div class="fs-track"><i></i></div><div class="fs-haul"><i></i></div></div>
<button class="fs-action" aria-keyshortcuts="Space"></button></div>`;
const card = `<div class="fs-plate" hidden><div><small></small><canvas width="960" height="480" aria-hidden="true"></canvas><strong></strong><em></em></div></div>`;
const hint = {
  casting: ["Casting…", "Wait for the float to settle"],
  waiting: ["Watch the float", "Wait for a bite"],
  bite: ["A bite!", "Set the hook now"],
  releasing: ["Back to the sea", "Catch saved for this visit"],
  landed: ["Logged in Catchbook", "Release to cast again"],
};
const actions = {
  idle: ["hook", "Cast"],
  casting: ["float", "Casting"],
  waiting: ["reel", "Wind in"],
  bite: ["hook", "Hook!"],
  playing: ["reel", "Reel"],
  lost: ["hook", "Reset"],
  releasing: ["release", "Free"],
  landed: ["release", "Release"],
};
const text = (node, value) => {
  if (node.textContent !== value) node.textContent = value;
};
const focus = (node) => node.focus({ preventScroll: true });
function guidance(line) {
  const reel = line.reeling ? "Reeling" : "Hold to reel";
  if (line.assist) return line.running ? "Assist · yielding" : reel;
  if (line.tension > 0.77) return "Ease off!";
  if (line.tension < 0.18) return "Slack · reel!";
  if (line.running) return "Run · ease off";
  return reel;
}
function gauges(q, line) {
  const needle = q("track i"),
    progress = q("line .fs-haul i");
  return () => {
    text(q("cue"), guidance(line));
    needle.style.left = `${line.tension * 100}%`;
    progress.style.transform = `scaleX(${line.progress})`;
    q("line").classList.toggle("fs-red", !line.assist && line.tension > 0.77);
    text(q("action small"), `${Math.ceil((12 + line.cast * 24) * (1 - line.progress))} m left`);
  };
}
function landed(q, line) {
  const specimen = species.find((s) => s.id === line.fish);
  illustrate(q("plate canvas"), specimen.id);
  text(
    q("plate small"),
    line.best ? "Personal best  ·  " + grounds[line.cast * 2].name : "Landed  ·  " + grounds[line.cast * 2].name,
  );
  text(q("plate strong"), `${specimen.name} · ${line.cm} cm`);
  text(q("plate em"), specimen.latin);
}
function watch(line) {
  if (line.phase === "lost") return [line.reason, "Try again or turn on Assist"];
  if (line.nibble && line.phase === "waiting") return ["A nibble…", "Not yet"];
  if (line.assist && line.phase === "bite") return ["A bite!", "Hook when ready"];
  return hint[line.phase];
}
function consoleView(q, line) {
  const action = q("action"),
    gauge = gauges(q, line);
  let prev;
  function update(phase) {
    const [glyph, label] = actions[phase];
    q("rig").dataset.phase = phase;
    action.innerHTML = `${icon(glyph)}<span>${label}<small>Space</small></span>`;
    action.setAttribute("aria-disabled", String(phase === "casting" || phase === "releasing"));
    q("grounds").hidden = phase !== "idle";
    q("watch").hidden = phase === "idle" || phase === "playing";
    q("line").hidden = phase !== "playing";
    q("plate").hidden = phase !== "landed";
    if (phase === "landed") landed(q, line);
    if (phase !== "idle") q("note").hidden = true;
    prev = phase;
  }
  return () => {
    if (line.phase !== prev) update(line.phase);
    if (line.phase === "playing") return gauge();
    if (line.phase === "idle") return;
    const timer = q("watch .fs-haul");
    timer.hidden = line.phase !== "bite" || line.assist;
    if (!timer.hidden) timer.firstElementChild.style.transform = `scaleX(${line.biteLeft})`;
    const [title, detail] = watch(line);
    text(q("watch strong"), title);
    text(q("watch span"), detail);
  };
}
// Reserve the rail plus a fish-width of water on short landscape screens.
// The channel stays fixed, and tapping uses the exact inverse projection.
const depth = (h) => Math.min(1, Math.max(0.38, (0.57 - 121 / h) / 0.33));
function waterY(y, h) {
  return y < 0.43 ? Math.max(y, Math.min(0.35, 76 / h)) : 0.43 + (y - 0.43) * depth(h);
}
function tackleInput(q, game, book, api) {
  const { line } = game,
    action = q("action"),
    choices = Array.from(q("grounds").children);
  let pointer,
    key,
    until = 0,
    noteUntil = 0;
  function release() {
    pointer = key = null;
    until = 0;
  }
  function down() {
    focus(action);
    game.act();
    if (line.phase === "playing") until = line.time + 0.24;
  }
  function select(i) {
    game.aim(i);
    choices.forEach((choice, j) => choice.setAttribute("aria-pressed", String(j === line.cast * 2)));
  }
  function assist() {
    line.assist = !line.assist;
    q("assist").setAttribute("aria-pressed", String(line.assist));
    text(q("note"), line.assist ? "Assist on · no timer or line loss" : "Assist off · mind the tension");
    q("note").hidden = line.phase === "landed";
    noteUntil = line.time + 3;
    focus(action);
  }
  function ground(e) {
    const h = q("sea").clientHeight,
      y = e.offsetY / h;
    if (line.phase === "idle" && y > 0.34) {
      select(Math.round(2 - (y - 0.43) / (0.135 * depth(h))));
      focus(action);
    }
  }
  choices.forEach((choice, i) => {
    choice.onclick = () => {
      select(i);
      focus(action);
    };
  });
  q("sea").onpointerdown = (e) => {
    e.preventDefault();
    focus(action);
  };
  q("sea").onclick = ground;
  q("assist").onclick = assist;
  q("book").onclick = () => {
    release();
    book.open(line.phase === "landed" ? line.fish : undefined);
  };
  q("help").onclick = () => {
    release();
    q("guide").showModal();
  };
  q("done").onclick = () => q("guide").close();
  q("log dialog").onclose = q("guide").onclose = () => {
    if (!q("shell").parentElement.hidden) focus(action);
  };
  q("exit").onclick = api.close;
  action.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    action.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    down();
  };
  action.onlostpointercapture =
    action.onpointercancel =
    action.onpointerup =
      (e) => {
        if (e.pointerId === pointer) pointer = null;
      };
  action.onclick = (e) => {
    if (!e.detail) down();
  };
  action.oncontextmenu = (e) => e.preventDefault();
  function keydown(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    const k = e.key.toLowerCase();
    if (k === " " || k === "enter") {
      if (e.target !== action) return;
      e.preventDefault();
      if (!e.repeat) {
        key = e.key;
        down();
      }
    } else shortcut(e, k);
  }
  function shortcut(e, k) {
    if (e.repeat) return;
    const step = { arrowleft: -1, arrowright: 1 }[k];
    const button = { a: "assist", b: "book", "?": "help" }[k];
    if (step) select(line.cast * 2 + step);
    else if (button) q(button).click();
    else return;
    e.preventDefault();
  }
  q("shell").onkeydown = keydown;
  q("shell").onkeyup = (e) => {
    if (e.key === key) key = null;
  };
  action.onblur = release;
  select(1);
  return {
    release,
    held() {
      if (noteUntil && line.time > noteUntil) q("note").hidden = true;
      return pointer != null || key != null || until > line.time;
    },
  };
}
function messages(q, book, line) {
  const letter = q("letter");
  let arrival = 8;
  letter.onclick = () => {
    arrival = line.time + 28;
    letter.hidden = true;
    book.bottle();
  };
  function position(reduced) {
    const age = line.time - arrival;
    if (age > 27) arrival = line.time + 23;
    if (age < 0 || age > 27 || !book.available()) return null;
    if (line.phase !== "idle" && line.phase !== "waiting") return null;
    return { x: reduced ? 0.18 : 0.17 + 0.038 * Math.sin(age * 0.3), y: 0.59 };
  }
  return (reduced) => {
    const bottle = position(reduced);
    if (!bottle && document.activeElement === letter) focus(q("action"));
    letter.hidden = !bottle;
    if (bottle) {
      letter.style.left = `${bottle.x * 100}%`;
      letter.style.top = `${bottle.y * 100}%`;
    }
    return bottle;
  };
}
function shore(root, api) {
  root.innerHTML = `<div class="fs-shell"><canvas class="fs-sea" aria-label="South Shore fishing grounds"></canvas>${top}<button class="fs-letter" title="Read a workspace idea" hidden><span>Idea</span></button><div class="fs-note" role="status" hidden></div>${card}${rig}</div>${help}<div class="fs-log"></div>`;
  const q = (cls) => root.querySelector(`.fs-${cls}`),
    book = catchbook(q("log"), api);
  const game = tackle(species, api.sound, (entry) => book.record(entry));
  const { line } = game,
    draw = seascape(q("sea")),
    controls = tackleInput(q, game, book, api);
  const render = consoleView(q, line),
    bottleAt = messages(q, book, line);
  q("watch").setAttribute("role", "status");
  let last, frame, lastDraw;
  function paused() {
    return root.inert || document.hidden || book.isOpen() || document.querySelector("dialog[open]");
  }
  function loop(now) {
    frame = requestAnimationFrame(loop);
    const dt = Math.max(0, Math.min((now - last) / 1000, 0.08));
    last = now;
    if (paused()) {
      controls.release();
      return;
    }
    if (lastDraw === -Infinity) focus(q("action"));
    const reduced = api.getReduced();
    game.tick(dt, controls.held(), reduced);
    render();
    if (reduced && now - lastDraw < 65) return;
    draw({ ...line, y: waterY(line.y, root.clientHeight), reduced, bottle: bottleAt(reduced) });
    lastDraw = now;
  }
  return (on) => {
    cancelAnimationFrame(frame);
    root.hidden = !on;
    controls.release();
    if (on) {
      last = performance.now();
      lastDraw = -Infinity;
      window.addEventListener("blur", controls.release);
      loop(last);
    } else {
      window.removeEventListener("blur", controls.release);
      q("guide").close();
      book.close();
      game.reset();
    }
  };
}
export function fishing(root, api) {
  let show;
  return (on) => {
    if (on) show ??= shore(root, api);
    show?.(on);
  };
}
