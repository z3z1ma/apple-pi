import { defaultSong } from "./bell-music.js";
import { createMusicBox } from "./bell-box.js";
import { bellRoll } from "./bell-roll.js";
import { icon, crest } from "./bell-studio-art.js";
import "./bell-studio.css";

const names = { bell: "Bells", strings: "Strings", flute: "Flute" };
const colors = { bell: "#ffc369", strings: "#8ee2be", flute: "#ff9d8e" };
const button = (id, title, text = "") =>
  `<button class="bs-button" type="button" data-act="${id}" aria-label="${title}" title="${title}">${icon(id)}${text ? `<span>${text}</span>` : ""}</button>`;
const instrument = (id) =>
  `<button class="bs-button bs-track" type="button" data-part="${id}" style="--tint:${colors[id]}">${icon(id)}${names[id]}<i></i></button>`;
const control = (id, name) =>
  `<label class="bs-dial"><span>${name}</span><input type="range" data-dial="${id}" aria-label="${name}" ${id === "bpm" ? 'min="60" max="160"' : 'min="0" max="100"'}><b></b></label>`;
function consolePanel(root) {
  const d = document.createElement("dialog");
  d.className = "bs-studio";
  d.setAttribute("aria-label", "Bellflower studio");
  d.innerHTML = `<div class="bs-head">
 <div class="bs-brand">${crest}<label class="bs-title"><span>Bellflower &nbsp;·&nbsp; Studio</span><input aria-label="Song title" maxlength="60" placeholder="Untitled" autocomplete="off"></label></div>
 <div class="bs-drive">${button("rewind", "Stop and rewind")}${button("play", "Play", "Play")}<output aria-label="Measure and beat" aria-live="off"></output></div>
 <div class="bs-tools">${button("undo", "Undo")}${button("redo", "Redo")}${button("add", "New blank score", "New")}${button("box", "Music Box · share or load a score", "Music Box")}</div>
 ${button("perform", "Perform · play with the score folded away", "Perform")}${button("edit", "Show score", "Edit")}${button("close", "Return to the village")}
 </div>
 <div class="bs-rail">
 <div class="bs-tracks">${Object.keys(names).map(instrument).join("")}</div>
 ${button("mix", "Mix and tempo", "Mix")}
 <div class="bs-mixer">${button("mute", "Mute")}${control("volume", "Level")}${control("bpm", "BPM")}${control("echo", "Echo")}${control("space", "Space")}</div>
 </div>
 <div class="bs-board"></div>
 <div class="bs-tip"><span>Tap to add or erase &nbsp; · &nbsp; Drag to sustain</span><span>Space to play &nbsp; · &nbsp; 4 bars on repeat</span></div>
 <div class="bs-cabinet"></div>`;
  d.querySelector('[data-act="play"]').autofocus = true;
  root.append(d);
  return d;
}

// Preserve the pre-gesture score once for an entire slider drag or title edit.
function ledger(engine, refresh) {
  const past = [],
    future = [];
  let gesture;
  const finish = () => {
    gesture = undefined;
  };
  function edit(song, source) {
    const before = engine.song();
    engine.set(song);
    if (!source || gesture !== source) past.push(before);
    if (past.length > 128) past.shift();
    gesture = source;
    future.length = 0;
    refresh(!source);
  }
  function move(from, to) {
    finish();
    if (!from.length) return;
    to.push(engine.song());
    engine.set(from.pop());
    refresh();
  }
  return { edit, finish, undo: () => move(past, future), redo: () => move(future, past), past, future };
}
function blank() {
  const song = defaultSong();
  song.title = "";
  for (const part of song.tracks) part.notes = [];
  return song;
}
function adjust(song, id, change) {
  return { ...song, tracks: song.tracks.map((part) => (part.id === id ? { ...part, ...change } : part)) };
}
function setButton(el, id, label, text) {
  if (el.title === label) return;
  el.title = label;
  el.setAttribute("aria-label", label);
  el.innerHTML = icon(id) + (text ? `<span>${text}</span>` : "");
}
function dialPanel(d, engine, active, ledger) {
  const sliders = [...d.querySelectorAll("[data-dial]")];
  const name = d.querySelector(".bs-title input");
  name.oninput = () => ledger.edit({ ...engine.song(), title: name.value }, name);
  name.onblur = ledger.finish;
  name.onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      d.querySelector('[data-act="play"]').focus();
    }
  };
  function change(slider) {
    const id = slider.dataset.dial;
    const song = engine.song();
    const value = id === "bpm" ? slider.valueAsNumber : slider.valueAsNumber / 100;
    const next = id === "volume" ? adjust(song, active(), { volume: value }) : { ...song, [id]: value };
    ledger.edit(next, slider);
  }
  for (const slider of sliders) {
    slider.oninput = () => change(slider);
    slider.onchange = ledger.finish;
    slider.onblur = ledger.finish;
  }
  return (song, part) => {
    if (name.value !== song.title) name.value = song.title;
    for (const slider of sliders) {
      const id = slider.dataset.dial;
      const raw = id === "volume" ? part.volume : song[id];
      slider.value = id === "bpm" ? raw : Math.round(raw * 100);
      slider.nextElementSibling.textContent = slider.value;
      slider.style.setProperty("--amount", `${(100 * (slider.value - slider.min)) / (slider.max - slider.min)}%`);
    }
  };
}
function shortcuts(e, actions) {
  e.stopPropagation();
  if (e.isComposing || e.target.matches(".bs-title input")) return;
  if (e.key === " " && !e.metaKey) {
    e.preventDefault();
    if (!e.repeat) actions.play();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) actions.redo();
    else actions.undo();
  }
}
function meters(d, parts) {
  const counter = d.querySelector(".bs-drive output"),
    bell = d.querySelector(".bs-toll"),
    play = d.querySelector('[data-act="play"]');
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let beat = -1;
  return (frame) => {
    const step = Math.floor(frame.step / 2);
    if (beat !== step) {
      beat = step;
      counter.textContent = `${Math.floor(step / 4) + 1} : ${(step % 4) + 1}`;
    }
    if (frame.playing) setButton(play, "pause", "Pause", "Pause");
    else setButton(play, "play", "Play", "Play");
    if (still.matches) return;
    bell.style.transform = `rotate(${Math.round(-19 * frame.bell)}deg)`;
    for (const el of parts) el.lastElementChild.style.transform = `scaleX(${frame[el.dataset.part].toFixed(2)})`;
  };
}
export function bellStudio(root, { engine, close, notice }) {
  const d = consolePanel(root);
  const el = (key) => d.querySelector(`[data-act="${key}"]`);
  const parts = [...d.querySelectorAll("[data-part]")];
  let active = "bell";
  const history = ledger(engine, refresh);
  const roll = bellRoll(d.querySelector(".bs-board"), { engine, edit: history.edit });
  const box = createMusicBox(d.querySelector(".bs-cabinet"), { snapshot: engine.song, load: history.edit, notice });
  const updateDials = dialPanel(d, engine, () => active, history);
  const updateMeters = meters(d, parts);
  function refresh(redraw = true) {
    const song = engine.song();
    const track = song.tracks.find((t) => t.id === active);
    d.style.setProperty("--voice", colors[active]);
    for (const [index, part] of parts.entries()) {
      part.setAttribute("aria-pressed", String(part.dataset.part === active));
      const silent = song.tracks[index].mute || song.tracks[index].volume === 0;
      part.classList.toggle("bs-muted", silent);
      part.setAttribute("aria-label", names[part.dataset.part] + (silent ? ", silent" : ""));
    }
    setButton(el("mute"), track.mute ? "silent" : "mute", `${track.mute ? "Unmute" : "Mute"} ${names[active]}`);
    el("undo").disabled = !history.past.length;
    el("redo").disabled = !history.future.length;
    updateDials(song, track);
    if (redraw) roll.refresh(active);
  }
  function tick() {
    if (!d.open) return;
    const frame = engine.frame();
    updateMeters(frame);
    if (!d.classList.contains("bs-folded")) roll.tick(frame);
  }
  function fold(on) {
    d.classList.toggle("bs-folded", on);
    if (on) engine.play();
    else roll.refresh(active);
    el(on ? "edit" : "perform").focus({ preventScroll: true });
  }
  function mix(on) {
    d.classList.toggle("bs-mixing", on);
    el("mix").setAttribute("aria-expanded", String(on));
  }
  function mute() {
    const song = engine.song();
    const part = song.tracks.find((t) => t.id === active);
    history.edit(adjust(song, active, { mute: !part.mute }));
  }
  const actions = {
    play: () => (engine.frame().playing ? engine.pause() : engine.play()),
    rewind: engine.stop,
    undo: history.undo,
    redo: history.redo,
    add() {
      engine.stop();
      history.edit(blank());
      const title = d.querySelector(".bs-title input");
      title.focus();
    },
    mute,
    mix: () => mix(!d.classList.contains("bs-mixing")),
    box: box.open,
    perform: () => fold(true),
    edit: () => fold(false),
    close,
  };
  for (const [key, action] of Object.entries(actions))
    el(key).onclick = () => {
      action();
      tick();
    };
  for (const part of parts)
    part.onclick = () => {
      active = part.dataset.part;
      refresh();
    };
  d.onkeydown = (e) => shortcuts(e, actions);
  d.onkeyup = (e) => e.stopPropagation();
  d.oncancel = (e) => {
    if (e.target !== d) return;
    e.preventDefault();
    close();
  };
  function shut() {
    box.close();
    d.close();
    history.finish();
  }
  return {
    open() {
      d.classList.remove("bs-folded");
      mix(false);
      d.showModal();
      refresh();
      tick();
      el("play").focus({ preventScroll: true });
    },
    performing: () => d.open && d.classList.contains("bs-folded"),
    close: shut,
    tick,
    destroy() {
      shut();
      box.destroy();
      roll.destroy();
      d.remove();
    },
  };
}
