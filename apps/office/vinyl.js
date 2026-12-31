import "./vinyl.css";
import { tracks, trackFor } from "./sound-score.js";
import { jacket } from "./vinyl-art.js";
import { deck } from "./vinyl-deck.js";
import { quietTable } from "./vinyl-quiet.js";

const cuts = {
  local: [
    [0, "Keys, then a train of swung eighths"],
    [8, "The melody steps off"],
    [24, "Piano takes the high line"],
    [32, "Six notes over a falling bass"],
    [40, "Drums come home"],
  ],
  eddy: [
    [0, "Count three below the harp"],
    [8, "Glass falls silent"],
    [24, "A lower echo crosses left"],
    [32, "Every other pluck disappears"],
    [60, "Four bars of still water"],
  ],
  kite: [
    [0, "Guitar behind the beat"],
    [16, "Keys spill across the chord"],
    [32, "Eight bars without drums"],
    [40, "Claps return, guitar rests"],
    [48, "The hook comes back"],
  ],
};
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
function rack(root, play) {
  const shelf = root.querySelector(".kh-shelf"),
    art = root.querySelector(".kh-art"),
    liner = root.querySelector(".kh-notes"),
    flip = root.querySelector(".kh-flip");
  let selected = tracks[0];
  const copies = new Map();
  for (const track of tracks) {
    const b = document.createElement("button");
    const cover = jacket(track.id),
      thumb = document.createElement("canvas");
    thumb.width = thumb.height = 140;
    thumb.getContext("2d").drawImage(cover, 0, 0, 140, 140);
    b.append(thumb, track.title);
    b.onclick = () => choose(track);
    shelf.append(b);
    copies.set(track, { cover, b });
  }
  function reverse(on) {
    liner.hidden = !on;
    art.hidden = on;
    flip.textContent = on ? "Front cover ↺" : "Liner notes ↻";
    if (on) liner.scrollTop = 0;
  }
  flip.onclick = () => reverse(liner.hidden);
  art.onclick = () => {
    reverse(true);
    flip.focus({ preventScroll: true });
  };
  function choose(track) {
    selected = track;
    for (const [side, { b }] of copies) b.setAttribute("aria-pressed", String(side === selected));
    art.replaceChildren(copies.get(track).cover);
    const info = document.createElement("h2"),
      description = document.createElement("p"),
      detail = document.createElement("small");
    info.textContent = track.title;
    description.textContent = track.description;
    detail.textContent = `${track.bpm} bpm   ·   ${track.beatsPerBar}/4   ·   ${track.bars} bars`;
    liner.replaceChildren(info, detail, description);
    for (const [bar, title] of cuts[track.id]) {
      const b = document.createElement("button"),
        pos = document.createElement("span");
      pos.textContent = `▶ ${clock(track.measure * bar)}`;
      b.append(pos, title);
      b.onclick = () => play(track, bar / track.bars);
      liner.append(b);
    }
    reverse(false);
  }
  choose(selected);
  return () => selected;
}
function controls(root, api) {
  const get = (cls) => root.querySelector(`.kh-${cls}`);
  const radio = document.getElementById("radio"),
    volume = get("vol"),
    play = get("play"),
    lift = get("lift"),
    seek = get("seek"),
    readout = get("clock"),
    playing = get("playing"),
    warning = get("warning");
  let last = 34;
  function tune(id, level) {
    if (+radio.value) last = +radio.value;
    api.tune(id, level);
    volume.value = radio.value;
  }
  function start(track, pos) {
    tune(track.id, +radio.value || last);
    if (pos !== undefined) api.seek(pos);
  }
  const selected = rack(root, start);
  function stop() {
    tune(api.transport().id, 0);
  }
  play.onclick = () => {
    const state = api.transport();
    if (state.playing && selected().id === state.id) stop();
    else start(selected());
  };
  lift.onclick = stop;
  volume.oninput = () => tune(api.transport().id, +volume.value);
  let sliding = false;
  seek.oninput = () => {
    sliding = true;
  };
  seek.onchange = () => {
    api.seek(+seek.value / 1000);
    sliding = false;
  };
  seek.onpointercancel = seek.onblur = () => {
    sliding = false;
  };
  const draw = deck(get("player"), api.seek);
  function sync(state) {
    const same = selected().id === state.id;
    const label = same ? (state.playing ? "Pause" : "Play") : `Play · ${selected().title}`;
    if (play.textContent !== label) play.textContent = label;
    lift.hidden = !+radio.value || (same && state.playing);
    warning.hidden = state.playing || !+radio.value;
    const track = trackFor(state.id);
    const title = state.playing
      ? `Playing · ${track.title}`
      : same
        ? `${track.bpm} BPM  ·  ${track.beatsPerBar}/4`
        : `On deck · ${track.title}`;
    if (playing.textContent !== title) playing.textContent = title;
    seek.disabled = !state.playing;
    return title;
  }
  function update(state, reduced) {
    const pos = draw(trackFor(state.id), state, reduced);
    if (!sliding) seek.value = Math.floor(state.progress * 1000);
    const elapsed = clock((sliding ? +seek.value / 1000 : pos) * state.duration),
      text = `${elapsed} / ${clock(state.duration)}`;
    if (text !== readout.textContent) {
      readout.textContent = text;
      seek.setAttribute("aria-valuetext", text);
    }
  }
  return {
    sync,
    update,
    stop,
    refresh() {
      volume.value = radio.value;
    },
  };
}

// Keep the high-resolution jacket and deck canvases off the campus startup path.
export function vinyl(root, api) {
  let show;
  return (on, request) => {
    if (on) show ??= listeningRoom(root, api);
    show?.(on, request);
  };
}
function listeningRoom(root, api) {
  root.innerHTML = `<div class="kh-shell">
    <header class="kh-head"><strong>Koharu</strong><span>小 春 喫 茶</span><button class="kh-tab">Quiet time</button><button class="kh-exit" aria-label="Return to campus">×</button></header>
    <div class="kh-main">
      <section class="kh-bin" aria-label="Record sleeves">
        <div class="kh-front"><button class="kh-art" aria-label="Turn over for liner notes"></button><section class="kh-notes" hidden></section></div>
        <button class="kh-flip"></button><div class="kh-shelf"></div>
      </section>
      <section class="kh-table" aria-label="Turntable">
        <div class="kh-player"></div>
        <div class="kh-line"><span class="kh-playing" role="status"></span><span class="kh-clock"></span></div>
        <input type="range" class="kh-seek" min="0" max="999" aria-label="Seek within the current record">
        <div class="kh-buttons"><button class="kh-play kh-primary"></button><button class="kh-lift">Pause deck</button>
        <label>Radio <input class="kh-vol" type="range" min="0" max="100" aria-label="Radio volume"></label></div>
        <small class="kh-warning" role="status" hidden>Audio isn’t running. Try Play again or mute the radio.</small>
        <small class="kh-help">Drop the needle on a groove while playing. Each side loops.</small>
      </section>
    </div><section class="kh-quiet" hidden></section></div>`;
  const main = root.querySelector(".kh-main"),
    tab = root.querySelector(".kh-tab"),
    quiet = root.querySelector(".kh-quiet"),
    exit = root.querySelector(".kh-exit");
  const player = controls(root, api),
    timer = quietTable(quiet, api, player.stop, tab);
  function page(on, request) {
    main.hidden = on;
    quiet.hidden = !on;
    timer.refresh(request);
    root.scrollTop = 0;
  }
  exit.onclick = api.close;
  tab.onclick = () => page(quiet.hidden);
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !quiet.hidden && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      page(false);
      tab.focus();
    }
  });
  const instant = document.getElementById("instant"),
    motion = matchMedia("(prefers-reduced-motion: reduce)");
  let frame, previous;
  function paint(now) {
    frame = requestAnimationFrame(paint);
    if (now - previous < 32) return;
    previous = now;
    const state = api.transport(),
      title = player.sync(state);
    if (quiet.hidden) player.update(state, instant.checked || motion.matches);
    else timer.music(title, state.playing);
  }
  return (on, request) => {
    cancelAnimationFrame(frame);
    root.hidden = !on;
    if (!on) return;
    player.refresh();
    page(request ? request.quiet : timer.active(), request);
    previous = -Infinity;
    paint(performance.now());
    tab.focus({ preventScroll: true });
  };
}
