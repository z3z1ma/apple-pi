import "./bell-box.css";
import { pitches, validateSong } from "./bell-music.js";
import { readBox, reviewScore } from "./bell-box-store.js";

const parts = { bell: "Handbells", strings: "Strings", flute: "Flute" };
const number = (n) => String(n).padStart(2, "0");
const percent = (n) => `${Math.round(n * 100)}%`;
function element(tag, cls, text) {
  const e = document.createElement(tag);
  e.className = `bb-${cls}`;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(text, fn, cls = "action") {
  const b = element("button", cls, text);
  b.type = "button";
  b.onclick = () => {
    if (b.isConnected && b.closest("dialog")?.open) fn();
  };
  return b;
}

// The wind-up key and flower inlay are fixed artwork. Titles always use text nodes.
const crest = `<svg aria-hidden="true" viewBox="0 0 112 70" fill="none" stroke-linejoin="round" stroke-linecap="round">
  <g stroke="#80c4b0" stroke-width="1.6"><path d="M54 63C31 59 16 46 18 21M58 63C86 55 95 43 95 19"/>
    <path fill="#5ba38e" d="M22 41Q7 36 6 23Q20 26 22 41M31 52Q22 37 32 30Q37 45 31 52M31 51Q12 53 9 40Q20 40 31 51M90 41Q103 39 107 24Q94 27 90 41M82 50Q87 38 78 30Q74 45 82 50M81 51Q97 53 103 40Q91 40 81 51"/></g>
  <g stroke="#ffbca8" fill="#ef9587"><path d="M19 25Q9 24 7 13L3 9l9 1 5-6 4 7 7 2Q22 15 19 25M94 24Q102 23 105 13l4-4-9 1-5-6-4 7-7 2Q90 15 94 24"/></g>
  <g stroke="#fac270" stroke-width="4"><path d="M56 30C51 20 43 19 43 12A8 8 0 1 1 56 18A8 8 0 1 1 69 12C69 19 61 20 56 30V45"/>
  <path stroke-width="2" fill="#c27c3f" d="M39 42h34v11H39z"/><path d="M44 39h24m-24 17h24M51 30h10"/></g>
  <path stroke="#fff4c6" stroke-width="1.6" d="M43 41h26M56 33v4M49 45v5m5-5v5m5-5v5m5-5v5M34 16v8m-4-4h8m40-4v8m-4-4h8"/>
  <path fill="#ffd381" d="m56 57 6 6-6 6-6-6z"/></svg>`;

function noteName({ pitch, step, length }) {
  const key = pitches.indexOf(pitch);
  return `${step + 1}: ${"CDEFGAB"[key % 7]}${4 + Math.floor(key / 7)} × ${length}`;
}
function strip(track, details) {
  const row = element("div", "part");
  row.dataset.voice = track.id;
  const label = element("div", "part-label");
  const level = `${track.mute ? "Muted · " : ""}${percent(track.volume)}`;
  label.append(element("b", "voice", parts[track.id]), element("span", "level", level));
  const pattern = element("div", "pattern");
  // One pitch per lane, one pin per note, including the muted parts.
  const pins = track.notes
    .map(
      ({ step, pitch, length }) =>
        `M${step * 16 + 1} ${(14 - pitches.indexOf(pitch)) * 4}h${length * 16 - 2}v3h-${length * 16 - 2}Z`,
    )
    .join("");
  pattern.innerHTML = `<svg aria-hidden="true" viewBox="0 0 512 60" preserveAspectRatio="none"><path fill="currentColor" d="${pins}"/></svg>`;
  const notes = element("p", "notes", track.notes.map(noteName).join("  ·  ") || "Rest");
  details.append(element("b", "count", `${parts[track.id]} · ${track.notes.length}`), notes);
  row.append(label, pattern);
  return row;
}
function roll(song, caption) {
  const panel = element("article", "roll");
  const heading = element("h3", "song", song.title || "Untitled");
  heading.dir = "auto";
  const settings = element("div", "settings");
  for (const label of [`${song.bpm} BPM`, `Echo ${percent(song.echo)}`, `Space ${percent(song.space)}`])
    settings.append(element("span", "dial", label));
  const details = element("details", "events");
  details.append(
    element("summary", "summary", "Notes by step"),
    element("p", "units", "Step: pitch × length in eighth notes"),
  );
  const drum = element("div", "drum");
  drum.append(...song.tracks.map((track) => strip(track, details)));
  panel.append(element("div", "label", caption), heading, settings, drum, details);
  return panel;
}
function entries(songs, choose, refresh) {
  const list = element("aside", "catalog");
  const row = element("div", "list-head");
  row.append(element("span", "label", `Shared · ${songs.length}`), button("Refresh", refresh, "refresh"));
  const stand = button("On the stand", () => choose(-1), "entry");
  const items = element("div", "items");
  const buttons = songs.map(({ title }, i) => {
    const b = button("", () => choose(i), "entry");
    b.role = "option";
    b.append(element("span", "index", number(songs.length - i)), element("bdi", "name", title));
    return b;
  });
  if (buttons.length) {
    items.role = "listbox";
    items.setAttribute("aria-label", "Shared scores");
    items.append(...buttons);
    items.onkeydown = (event) => {
      const index = buttons.indexOf(event.target);
      const next = {
        Home: 0,
        End: buttons.length - 1,
        ArrowUp: Math.max(0, index - 1),
        ArrowDown: Math.min(buttons.length - 1, index + 1),
      }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      choose(next);
      buttons[next].focus();
    };
  } else
    items.append(
      element("p", "empty", "No shared scores yet. Publish a tune for others in this workspace to play and remix."),
    );
  list.append(stand, row, items);
  return {
    list,
    select(i) {
      stand.setAttribute("aria-pressed", String(i === -1));
      buttons.forEach((b, j) => {
        b.tabIndex = j === Math.max(0, i) ? 0 : -1;
        b.setAttribute("aria-selected", String(j === i));
      });
    },
  };
}
function actions(hint, ...buttons) {
  const foot = element("div", "foot");
  foot.append(element("p", "hint", hint), ...buttons);
  return foot;
}
function cabinet(close) {
  const d = element("dialog", "box");
  d.classList.add("bell-box");
  d.setAttribute("aria-label", "Music box");
  const head = element("div", "head"),
    brand = element("div", "brand");
  brand.append(element("div", "label", "Bellflower Cay"), element("h2", "title", "Music box"));
  head.innerHTML = crest;
  head.append(brand, button("Close", close, "close"));
  const content = element("div", "body");
  const status = element("p", "status");
  status.role = "status";
  d.append(head, status, content);
  d.onkeydown = d.onkeyup = (e) => e.stopPropagation();
  d.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  return { d, status, content };
}
export function createMusicBox(root, { snapshot, load, notice }) {
  const { d, status, content } = cabinet(close);
  root.append(d);
  let generation = 0,
    pending;
  const active = (request) => request === generation && d.open && d.isConnected;
  function close() {
    generation++;
    d.close();
    content.replaceChildren();
    status.textContent = "";
  }
  function take(song) {
    load(validateSong(song));
    close();
    notice("Loaded a copy. Undo restores the previous score.");
  }
  function browse(base, selected = -1) {
    const draft = validateSong(snapshot());
    const preview = element("div", "preview");
    const current = JSON.stringify(draft);
    const match = base.songs.findIndex((song) => JSON.stringify(song) === current);
    const catalog = entries(base.songs, choose, refresh);
    function choose(i) {
      status.textContent = "";
      catalog.select(i);
      const shared = base.songs[i];
      if (match !== -1 && (i === match || !shared)) {
        const id = number(base.songs.length - match);
        preview.replaceChildren(
          roll(draft, `On the stand · Shared score ${id}`),
          actions("Already shared. Change the score to publish a new version.", button("Back to stand", close)),
        );
      } else if (shared) {
        preview.replaceChildren(
          roll(shared, `Shared score · ${number(base.songs.length - i)}`),
          actions(
            "Replace the score on the stand. Undo restores it.",
            button("Load a copy", () => take(shared)),
          ),
        );
      } else {
        const footer = actions(
          "Share a copy to play or remix.",
          button("Review & share…", () => review(base, draft)),
        );
        preview.replaceChildren(roll(draft, "On the stand"), footer);
      }
    }
    choose(selected);
    content.replaceChildren(catalog.list, preview);
  }
  function review(base, draft) {
    let prepared;
    try {
      prepared = reviewScore(base, draft);
    } catch (error) {
      status.textContent = error.message;
      d.scrollTop = 0;
      return;
    }
    status.textContent = "";
    const panel = roll(prepared.song, "Review publication");
    const back = button(
      "Back",
      () => {
        browse(base);
        content.querySelector(".bb-action").focus();
      },
      "back",
    );
    const submit = button("Publish", () => confirm(prepared));
    submit.setAttribute("aria-label", "Publish to workspace");
    panel.append(
      actions(
        "Everyone in this workspace can keep, play and remix this score, including its title, mix and muted notes. Published copies stay in the box.",
        submit,
        back,
      ),
    );
    content.replaceChildren(panel);
    back.focus({ preventScroll: true });
    d.scrollTop = 0;
  }
  function failed(message) {
    status.textContent = message;
    const retry = button("Refresh box", refresh);
    content.replaceChildren(retry);
    retry.focus();
  }
  async function confirm(prepared) {
    const request = ++generation;
    status.textContent = "Publishing…";
    content.replaceChildren();
    try {
      pending = prepared.publish();
      const base = await pending;
      if (!active(request)) return;
      browse(base, 0);
      status.textContent = "Published to the workspace.";
      content.querySelector("[aria-selected=true]").focus();
    } catch (error) {
      if (active(request)) failed(error.message);
    } finally {
      pending = undefined;
    }
  }
  async function refresh() {
    const request = ++generation;
    content.replaceChildren();
    status.textContent = "Reading the music box…";
    try {
      if (pending) await pending;
      if (!active(request)) return;
      const base = await readBox();
      if (!active(request)) return;
      status.textContent = "";
      browse(base);
    } catch (error) {
      if (active(request)) failed(error.message);
    }
  }
  function open() {
    if (!d.isConnected || d.open) return;
    d.showModal();
    d.scrollTop = 0;
    void refresh();
  }
  return {
    open,
    close,
    destroy() {
      close();
      d.remove();
    },
  };
}
