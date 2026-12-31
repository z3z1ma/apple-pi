import { pitches } from "./bell-music.js";
import "./bell-roll.css";

const colors = { bell: "#ffc369", strings: "#8ee2be", flute: "#ff9d8e" };
const keys = pitches.toReversed();
const clamp = (value, max) => Math.max(0, Math.min(value, max));
const across = (step) => `${(step * 100) / 32}%`;
const down = (pitch) => `${(keys.indexOf(pitch) * 100) / keys.length}%`;
const label = (pitch) => "CDEFGAB"[pitches.indexOf(pitch) % 7] + (Math.floor(pitch / 12) - 1);
const at = (notes, { step, pitch }) =>
  notes.find((n) => n.pitch === pitch && step >= n.step && step < n.step + n.length);

// A drag changes only one note. Even a very long stroke can't erase its neighbors.
function stretch(notes, anchor, end) {
  const { step, pitch } = anchor;
  const next = notes.find((n) => n.pitch === pitch && n.step > step);
  return { step, pitch, length: 1 + clamp(end - step, (next?.step ?? 32) - step - 1) };
}

function notation(track, active) {
  const solid = track.id === active;
  const body = track.notes
    .map((n) => `<i style="left:${across(n.step)};top:${down(n.pitch)};width:${across(n.length)}"></i>`)
    .join("");
  return `<div class="${solid ? "br-gems" : "br-echo"}" style="color:${colors[track.id]}">${body}</div>`;
}

function overview(track) {
  // Miniature score remains visible even if a phone fits just one measure.
  const path = track.notes.map((n) => `M${n.step * 10 + 1} ${1 + keys.indexOf(n.pitch)}h${n.length * 10 - 2}`).join("");
  return `<path d="${path}" stroke="${colors[track.id]}"/>`;
}

function keyboard() {
  return keys.map((pitch) => `<div data-key="${pitch}" data-name="${label(pitch)[0]}">${label(pitch)}</div>`).join("");
}

function board(root) {
  const panel = document.createElement("div");
  panel.className = "br-panel";
  panel.innerHTML = `
    <div class="br-header">
      <div class="br-meter">4/4</div>
      <div class="br-map" title="Jump to a beat">
        <div class="br-page"></div>
        ${[1, 2, 3, 4].map((n) => `<span>${n}</span>`).join("")}
        <svg viewBox="0 0 320 16" preserveAspectRatio="none" aria-hidden="true"></svg>
        <div class="br-needle"></div>
      </div>
    </div>
    <div class="br-scroll">
      <div class="br-body">
        <div class="br-keys" aria-hidden="true">${keyboard()}</div>
        <div class="br-window" role="application" tabindex="0" aria-label="Piano roll. Arrow keys move, Enter adds or erases, Shift with left or right changes duration. Home and End jump, J seeks to cursor, P previews.">
          <div class="br-strip" aria-hidden="true">
            ${keys.map((p) => `<div class="br-row" data-name="${label(p)[0]}"></div>`).join("")}
            <div class="br-score"></div><div class="br-cursor" hidden></div><div class="br-playhead"></div>
          </div>
          <div class="br-readout" role="status"></div>
        </div>
      </div>
    </div>`;
  root.replaceChildren(panel);
  return panel;
}

export function bellRoll(root, { engine, edit }) {
  const panel = board(root);
  const get = (name) => panel.querySelector(`.br-${name}`);
  const scroll = get("scroll"),
    grid = get("window"),
    strip = get("strip");
  const score = get("score"),
    cursor = get("cursor"),
    map = get("map"),
    page = get("page");
  const ivory = get("keys");
  const keyboardKeys = [...ivory.children];
  const rows = [...strip.querySelectorAll(".br-row")];
  const playhead = get("playhead"),
    needle = get("needle");
  const events = new AbortController();
  const on = (el, name, listener) => el.addEventListener(name, listener, { signal: events.signal });
  let track = "bell",
    size = 32,
    first = 0;
  let cell = { step: 0, pitch: 72 };
  let drag, turn, highlighted;
  const part = () => engine.song().tracks.find((t) => t.id === track);

  function reveal(step) {
    first = Math.floor(step / size) * size;
    page.style.left = across(first);
    page.style.width = across(size);
    strip.style.width = `${3200 / size}%`;
    strip.style.transform = `translateX(-${across(first)})`;
  }
  let placed = false;
  function layout() {
    cancel();
    const width = grid.clientWidth;
    if (!width) return;
    if (!placed && scroll.clientHeight) {
      // Small landscape windows start at the middle of the melody, not the top octave.
      scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) / 2;
      placed = true;
    }
    size = width >= 720 ? 32 : width >= 400 ? 16 : 8;
    const frame = engine.frame();
    reveal(frame.playing ? frame.step : cell.step);
    get("header").style.marginRight = `${scroll.offsetWidth - scroll.clientWidth}px`;
  }
  const resize = new ResizeObserver(layout);
  resize.observe(grid);

  let rendered;
  function draw() {
    const tracks = engine.song().tracks;
    const markup = tracks.map((t) => notation(t, track)).join("");
    // Fader drags and title changes also refresh the studio. Don't rebuild every note.
    if (markup === rendered) return;
    score.innerHTML = rendered = markup;
    map.querySelector("svg").innerHTML = tracks.map(overview).join("");
  }
  function point({ step, pitch }) {
    const row = keys.indexOf(pitch);
    highlighted?.classList.remove("br-aim");
    highlighted = rows[row];
    highlighted.classList.add("br-aim");
    cursor.style.left = across(step);
    cursor.style.top = down(pitch);
    cursor.hidden = false;
    get("meter").textContent = label(pitch);
  }
  function unpoint() {
    if (drag) return;
    if (grid.matches(":focus-visible")) return point(cell);
    highlighted?.classList.remove("br-aim");
    cursor.hidden = true;
    get("meter").textContent = "4/4";
  }
  function announce() {
    const note = at(part().notes, cell);
    const duration = note ? `note, ${note.length} eighths` : "empty";
    get("readout").textContent =
      `${track}, bar ${1 + Math.floor(cell.step / 8)}, step ${(cell.step % 8) + 1}, ${label(cell.pitch)}, ${duration}`;
  }
  function focusCell() {
    reveal(cell.step);
    point(cell);
    const row = rows[keys.indexOf(cell.pitch)];
    if (row.offsetTop < scroll.scrollTop) scroll.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > scroll.scrollTop + scroll.clientHeight) {
      scroll.scrollTop = row.offsetTop + row.offsetHeight - scroll.clientHeight;
    }
    announce();
  }
  function commit(old, note) {
    if (old && old.length === note?.length) return;
    const song = engine.song();
    const notes = part().notes.filter((n) => n !== old);
    if (note) notes.push(note);
    const tracks = song.tracks.map((t) => (t.id === track ? { ...t, notes } : t));
    edit({ ...song, tracks });
  }
  function press(key, extend) {
    const notes = part().notes;
    const old = at(notes, cell);
    const dx = Number(key === "ArrowRight") - Number(key === "ArrowLeft");
    if (extend && dx && old) {
      commit(old, stretch(notes, old, old.step + old.length - 1 + dx));
      cell.step = old.step;
    } else if (dx) cell.step = clamp(cell.step + dx, 31);
    else if (key === "ArrowUp" || key === "ArrowDown") {
      cell.pitch = keys[clamp(keys.indexOf(cell.pitch) + (key === "ArrowUp" ? -1 : 1), keys.length - 1)];
    } else if (key === "Home") cell.step = 0;
    else if (key === "End") cell.step = 31;
    else return command(key, old);
    return true;
  }
  function command(key, old) {
    if (key === "Enter") {
      if (!old) engine.note(track, cell.pitch);
      commit(old, old ? null : { ...cell, length: 1 });
    } else if (key === "Delete" || key === "Backspace") {
      if (old) commit(old, null);
    } else if (key === "p") engine.note(track, cell.pitch);
    else if (key === "j") engine.seek(cell.step);
    else return false;
    return true;
  }
  on(grid, "keydown", (event) => {
    if (drag || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Enter" && event.repeat) return event.preventDefault();
    if (!press(event.key, event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    focusCell();
  });
  on(grid, "focus", focusCell);
  on(grid, "blur", unpoint);

  function locate(e) {
    const rect = grid.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    return {
      step: first + clamp(Math.floor(x * size), size - 1),
      pitch: keys[clamp(Math.floor(y * keys.length), keys.length - 1)],
    };
  }
  function start(e) {
    if (e.button || !e.isPrimary || drag) return;
    cell = locate(e);
    grid.focus({ preventScroll: true });
    grid.setPointerCapture(e.pointerId);
    const old = at(part().notes, cell);
    if (!old && e.pointerType === "mouse") engine.note(track, cell.pitch);
    drag = { id: e.pointerId, old, x: e.clientX, anchor: old ?? cell };
    point(cell);
    if (!old) preview(cell.step);
  }
  function preview(step) {
    const note = stretch(part().notes, drag.anchor, step);
    if (drag.note?.length === note.length) return;
    drag.note = note;
    rendered = undefined;
    if (!drag.gem) {
      const gems = score.querySelector(".br-gems");
      if (drag.old) drag.gem = gems.children[part().notes.indexOf(drag.old)];
      else {
        drag.gem = document.createElement("i");
        drag.gem.style.left = across(note.step);
        drag.gem.style.top = down(note.pitch);
        gems.append(drag.gem);
      }
    }
    drag.gem.style.width = across(note.length);
    point({ pitch: note.pitch, step: note.step + note.length - 1 });
  }
  function move(e) {
    if (!drag) return point(locate(e));
    if (drag.id !== e.pointerId || (Math.abs(e.clientX - drag.x) < 4 && !drag.note)) return;
    const { step } = locate(e);
    preview(step);
    // Hold just beyond an edge on a small screen to continue a long note.
    const rect = grid.getBoundingClientRect();
    const dir = Number(e.clientX >= rect.right) - Number(e.clientX < rect.left);
    clearTimeout(turn);
    if (!dir || first + dir * size < 0 || first + dir * size >= 32) return;
    turn = setTimeout(() => {
      reveal(first + dir * size);
      preview(dir > 0 ? first : first + size - 1);
    }, 400);
  }
  function release() {
    clearTimeout(turn);
    const { id } = drag;
    drag = null;
    if (grid.hasPointerCapture(id)) grid.releasePointerCapture(id);
    unpoint();
  }
  function cancel() {
    if (!drag) return;
    release();
    draw();
  }
  on(grid, "pointerdown", start);
  on(grid, "pointermove", move);
  on(grid, "pointerleave", unpoint);
  function abortDrag(e) {
    if (drag?.id === e.pointerId) cancel();
  }
  on(grid, "lostpointercapture", abortDrag);
  on(grid, "pointercancel", abortDrag);
  on(grid, "pointerup", (e) => {
    if (drag?.id !== e.pointerId) return;
    const { old, note } = drag;
    release();
    // Touch and pen gain user activation on release. A vertical pan won't sound a note.
    if (!old && e.pointerType !== "mouse") engine.note(track, cell.pitch);
    commit(old, note);
    announce();
  });
  on(window, "blur", cancel);
  on(document, "visibilitychange", cancel);
  on(grid, "keydown", (event) => {
    if (event.key !== "Escape" || !drag) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });
  on(map, "pointerdown", (e) => {
    if (e.button || !e.isPrimary || drag) return;
    const rect = map.getBoundingClientRect();
    cell.step = clamp(Math.floor(((e.clientX - rect.left) * 32) / rect.width), 31);
    reveal(cell.step);
    engine.seek(cell.step);
  });
  // Run a mouse down the keys. Fingers can tap chords or pan to another octave.
  let struck;
  on(ivory, "pointerdown", (e) => {
    if (e.button || e.pointerType !== "mouse" || !e.target.dataset.key) return;
    ivory.setPointerCapture(e.pointerId);
    struck = Number(e.target.dataset.key);
    engine.note(track, struck);
  });
  on(ivory, "pointermove", (e) => {
    if (e.pointerType !== "mouse" || !ivory.hasPointerCapture(e.pointerId)) return;
    const rect = ivory.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
    const { pitch } = locate(e);
    if (struck === pitch) return;
    struck = pitch;
    engine.note(track, pitch);
  });
  on(ivory, "pointerup", (e) => {
    if (!e.button && e.pointerType !== "mouse" && e.target.dataset.key)
      engine.note(track, Number(e.target.dataset.key));
  });

  const lit = new Map();
  function illuminate(notes) {
    lit.clear();
    for (const voice of notes) {
      if (voice.level > (lit.get(voice.pitch)?.level ?? 0)) lit.set(voice.pitch, voice);
    }
    for (const [index, key] of keyboardKeys.entries()) {
      const voice = lit.get(keys[index]);
      const strength = voice ? Math.min(100, Math.round(voice.level * 18) * 10) : 0;
      const tint = strength ? `color-mix(in srgb, ${colors[voice.id]} ${strength}%, #f8e8c5)` : "";
      if (key.dataset.tint === tint) continue;
      key.dataset.tint = tint;
      key.style.setProperty("--br-lit", tint);
    }
  }
  let lastStep = -1;
  function tick({ step, notes }) {
    if (step !== lastStep) {
      const pageTurn = Math.floor(step / size) !== Math.floor(lastStep / size);
      if (pageTurn && !drag && !grid.matches(":focus-visible")) reveal(step);
      needle.style.transform = playhead.style.transform = `translateX(${across(step)})`;
      lastStep = step;
    }
    illuminate(notes);
  }
  function refresh(id) {
    cancel();
    track = id;
    panel.style.setProperty("--br-color", colors[id]);
    draw();
    tick(engine.frame());
  }
  function destroy() {
    events.abort();
    resize.disconnect();
    clearTimeout(turn);
    panel.remove();
  }
  return { refresh, tick, destroy };
}
