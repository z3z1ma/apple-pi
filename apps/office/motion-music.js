import "./motion-music.css";
import { defaultSong, music, pitches } from "./bell-music.js";
import { readBox } from "./bell-box-store.js";

// Flying Lesson: dip on the first three bells, spring to the high C,
// then float back down. Pip calls across the rest before the second leap.
function flyingLesson() {
  const song = defaultSong();
  const lines = [
    [
      [0, 72],
      [1, 69],
      [2, 67],
      [3, 72],
      [4, 76],
      [5, 79],
      [6, 81],
      [7, 84, 2],
      [10, 79],
      [12, 76],
      [14, 74],
      [16, 72, 2],
      [18, 69],
      [20, 65, 2],
      [24, 62],
      [25, 65],
      [26, 69],
      [27, 74],
      [28, 79, 2],
      [30, 76],
      [31, 74],
    ],
    [
      [0, 60, 3],
      [0, 67, 2],
      [3, 64, 4],
      [3, 67, 4],
      [7, 65, 7],
      [7, 69, 7],
      [14, 64, 4],
      [14, 67, 4],
      [18, 62, 4],
      [18, 69, 3],
      [24, 62, 2],
      [24, 65, 2],
      [26, 67, 6],
      [26, 72, 4],
      [30, 71, 2],
    ],
    [
      [2, 64],
      [3, 67, 2],
      [5, 72, 2],
      [7, 76],
      [8, 77, 2],
      [10, 76],
      [11, 77],
      [12, 81, 2],
      [14, 79, 3],
      [17, 76],
      [18, 77, 2],
      [20, 74],
      [21, 72],
      [22, 76],
      [23, 81],
      [26, 69],
      [27, 72],
      [28, 76, 2],
      [30, 74],
      [31, 71],
    ],
  ];
  return {
    ...song,
    title: "Flying Lesson",
    echo: 0.15,
    space: 0.32,
    tracks: song.tracks.map((track, i) => ({
      ...track,
      notes: lines[i].map(([step, pitch, length = 1]) => ({ step, pitch, length })),
    })),
  };
}

const note = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5 21 2v14a4 3.3 -16 1 1-2-2.9V7L10 9v10a4 3.3 -16 1 1-2-2.9Z"/></svg>`;
const bell = `<svg aria-hidden="true" viewBox="0 0 76 62">
  <path fill="#469587" d="M38 20Q13 30 5 10Q22 9 38 20M36 20Q22 19 21 2Q35 8 36 20"/>
  <path fill="#81dbcb" d="M28 24Q14 39 1 24Q16 19 28 24M42 12Q48 2 57 3Q54 16 42 12"/>
  <g transform="rotate(22 40 25)">
    <circle cx="39" cy="16" r="6" fill="none" stroke="#fc775d" stroke-width="5"/>
    <path fill="#ffcb72" d="M18 48Q25 42 25 32C25 12 53 12 53 32Q53 42 60 48Z"/>
    <path fill="#c6763f" d="M42 18Q54 19 53 33Q53 42 60 48H44Q51 27 42 18"/>
    <path fill="none" stroke="#fff1cc" stroke-width="3" stroke-linecap="round" d="M30 32Q30 25 35 24"/>
    <ellipse cx="39" cy="48" rx="22" ry="6" fill="#853e3a" stroke="#ffe09b" stroke-width="2"/>
    <circle cx="39" cy="50" r="5" fill="#fc775d"/>
  </g><path fill="#fff1cc" d="m65 21 2 5 5 2-5 2-2 5-2-5-5-2 5-2zM8 40l2 3 3 1-3 1-2 4-1-4-4-1 4-1z"/></svg>`;
const markup = `<div class="mo-score-head">${bell}<div><div class="mo-score-brand">Bellflower Cay</div>
  <h2>Soundtrack</h2></div>${bell}</div>
  <p class="mo-score-library" role="status"></p>
  <div class="mo-score-controls"><select aria-label="Choose a score" autofocus></select><button type="button" class="mo-score-hear">Preview</button></div>
  <div class="mo-score-roll"></div>
  <p class="mo-score-info"></p>
  <p class="mo-score-error" role="alert"></p>
  <div class="mo-score-controls"><button type="button" class="mo-score-remove">Remove</button><button type="button" class="mo-score-cancel">Cancel</button><button type="button" class="mo-score-add">Attach</button></div>`;
const voices = { bell: "Bells", strings: "Strings", flute: "Flute" };
const audible = ({ mute, volume, notes }) => !mute && volume && notes.length;
const name = (song) => song.title.trim() || "Untitled score";

// Each lane is a miniature, pitch-accurate roll. Only validated numbers
// and local labels enter the drawing, never shared titles.
function lane(track) {
  const pins = track.notes
    .map(
      ({ step, pitch, length }) =>
        `M${16 * step + 1} ${3 * (14 - pitches.indexOf(pitch))}h${16 * length - 2}v3H${16 * step + 1}Z`,
    )
    .join("");
  return `<div class="mo-score-lane" data-part="${track.id}" data-quiet="${!audible(track)}">
    <span>${voices[track.id]}</span>
    <svg aria-hidden="true" viewBox="0 0 512 45" preserveAspectRatio="none"><path fill="currentColor" d="${pins}"/></svg></div>`;
}

function picker(dialog, api, engine, start) {
  const find = (selector) => dialog.querySelector(selector);
  const select = find("select"),
    preview = find(".mo-score-hear"),
    roll = find(".mo-score-roll");
  const attach = find(".mo-score-add"),
    remove = find(".mo-score-remove"),
    library = find(".mo-score-library");
  let songs, animation, needle;
  const selected = () => songs[select.selectedIndex];

  function stop() {
    if (!animation) return;
    engine.suspend();
    cancelAnimationFrame(animation);
    animation = 0;
    preview.textContent = "Preview";
    needle.remove();
  }
  function draw() {
    const { step } = engine.frame();
    needle.style.left = `calc(${(100 * step) / 32}% + var(--labels) * ${1 - step / 32})`;
    animation = requestAnimationFrame(draw);
  }
  function listen() {
    if (animation) return stop();
    find(".mo-score-error").textContent = "";
    needle = document.createElement("i");
    roll.append(needle);
    preview.textContent = "Stop";
    draw();
    start(selected(), 0);
  }
  function show() {
    stop();
    find(".mo-score-error").textContent = "";
    const song = selected();
    select.title = name(song);
    roll.innerHTML = song.tracks.map(lane).join("");
    preview.disabled = !song.tracks.some(audible);
    const current = JSON.stringify(song) === JSON.stringify(api.movie().music);
    remove.hidden = !current;
    attach.textContent = current ? "Attached" : "Attach";
    attach.disabled = preview.disabled || current;
    const tempo = song.bpm === 96 ? "96 BPM" : `${song.bpm} → 96 BPM`;
    find(".mo-score-info").textContent = preview.disabled
      ? "This score has no audible parts."
      : `${tempo} · A copy loops with the film every 10 seconds.`;
  }
  function close() {
    stop();
    dialog.close();
    songs = null;
  }
  function apply(song) {
    close();
    api.edit({ ...api.movie(), music: song });
  }
  function group(label, entries, sharedBox = false) {
    const section = document.createElement("optgroup");
    section.label = label;
    for (const [i, song] of entries.entries()) {
      const title = sharedBox ? `${name(song)} · ${String(entries.length - i).padStart(2, "0")}` : name(song);
      section.append(new Option(title, String(songs.length)));
      songs.push(song);
    }
    select.append(section);
  }
  async function shared(request) {
    try {
      const box = await readBox();
      if (request !== songs) return;
      if (box.songs.length) group("Shared music box", box.songs, true);
      library.textContent = box.songs.length
        ? `2 studio scores · ${box.songs.length} in the shared music box`
        : "Share scores in Bellflower’s music box to use them here.";
    } catch {
      if (request === songs) library.textContent = "Shared scores unavailable. Reopen to retry.";
    }
  }
  function open() {
    api.pause();
    const current = api.movie().music;
    songs = [];
    select.replaceChildren();
    const house = [flyingLesson(), defaultSong()];
    const index = house.findIndex((song) => JSON.stringify(song) === JSON.stringify(current));
    if (current && index < 0) group("Attached", [current]);
    group("Studio scores", house);
    if (index >= 0) select.selectedIndex = index;
    library.textContent = "Reading the music box…";
    show();
    dialog.showModal();
    dialog.scrollTop = 0;
    void shared(songs);
  }
  select.onchange = show;
  preview.onclick = listen;
  remove.onclick = () => apply(null);
  attach.onclick = () => apply(selected());
  find(".mo-score-cancel").onclick = close;
  dialog.onkeydown = dialog.onkeyup = (event) => event.stopPropagation();
  dialog.oncancel = (event) => {
    event.preventDefault();
    close();
  };
  return { open, close, stop };
}

export function soundtrack(root, api) {
  const button = document.createElement("button");
  button.className = "mo-music";
  button.type = "button";
  button.innerHTML = `${note}<span>Music</span>`;
  button.setAttribute("aria-haspopup", "dialog");
  const dialog = document.createElement("dialog");
  dialog.className = "mo-score";
  dialog.setAttribute("aria-label", "Soundtrack");
  dialog.innerHTML = markup;
  root.append(button, dialog);
  const engine = music({ notice });
  const panel = picker(dialog, api, engine, start);
  button.onclick = panel.open;
  function notice(text) {
    if (!dialog.open) return api.notice(text);
    panel.stop();
    dialog.querySelector(".mo-score-error").textContent = text;
  }
  function refresh() {
    const song = api.movie().music;
    button.toggleAttribute("data-scored", !!song);
    button.title = song ? `Music: ${name(song)}` : "Music: add a soundtrack";
    button.setAttribute("aria-label", button.title);
  }
  // The movie keeps the original mix and tempo. Only the performance
  // conforms to the picture: 32 eighth notes to one ten-second turn.
  function seek(seconds) {
    engine.seek((seconds * 32) / 10);
  }
  function start(song, seconds) {
    if (!song) return;
    engine.set({ ...song, bpm: 96 });
    seek(seconds);
    engine.play();
  }
  function time() {
    if (dialog.open) return null;
    const frame = engine.frame();
    return frame.playing ? (frame.step * 10) / 32 : null;
  }
  function pause() {
    panel.stop();
    engine.suspend();
  }
  function suspend() {
    panel.close();
    engine.suspend();
  }
  function destroy() {
    panel.close();
    engine.destroy();
    button.remove();
    dialog.remove();
  }
  refresh();
  return {
    refresh,
    tick() {},
    play: (seconds) => start(api.movie().music, seconds),
    pause,
    seek,
    time,
    suspend,
    destroy,
  };
}
