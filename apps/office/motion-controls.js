import { opening } from "./motion-cast.js";
import { blank } from "./motion-edit.js";
import { pose } from "./motion-model.js";
import { icon, crest, proscenium } from "./motion-trim.js";

function button(id, name, label = "", title = label) {
  return `<button type="button" class="mo-btn mo-${id}" title="${title}" aria-label="${title}">${name ? icon(name) : ""}${label ? `<span>${label}</span>` : ""}</button>`;
}
const book = `<dialog class="mo-book" aria-label="Film menu">
 <div class="mo-heading">${crest}<h2>Paper Theatre</h2>${button("cancel", "close", "", "Close film menu")}</div>
 <label for="mo-name">Film title</label><div class="mo-rename"><input id="mo-name" maxlength="60" dir="auto" autocomplete="off"/><button type="button" class="mo-btn mo-name">Rename</button></div>
 <h3>Start another film</h3><div class="mo-pages">${button("fresh", "blank", "Blank stage")}${button("example", "play", "Flying Lesson")}</div>
 <p>Either replaces this film. Undo brings it back.</p>
 <h3>Make a loop</h3>
 <p>Drag a cut-out into its starting pose. Scrub to a new time, then move it again. Each move pins a keyframe ◆. Press Play to see how the poses connect.</p>
 <p>Space plays or pauses. With the stage focused, arrows nudge a piece, Shift takes bigger steps, and Delete removes it.</p>
 <p>Work stays here until you reload. Use Reels to share an editable copy with the workspace.</p>
</dialog>`;
const markup = `<header class="mo-tools">
  <div class="mo-brand">${crest}<span>Motion<small>Paper Theatre</small></span></div>
  <button type="button" class="mo-btn mo-menu" aria-haspopup="dialog" title="Film menu · Rename, start fresh or learn the controls"><bdi></bdi>${icon("menu")}</button>
  <div class="mo-history">${button("undo", "undo", "", "Undo")}${button("redo", "redo", "", "Redo")}</div>
  <div class="mo-actions">
    ${button("new", "blank", "New", "New blank film · Undo to restore")}
    ${button("drawer", "tools", "Tools", "Tools · Add, edit & arrange layers")}
    <div class="mo-audio"></div>
    ${button("share", "reels", "Reels", "Reels · Share or remix a film")}
    ${button("project", "project", "Project", "Project from the beginning")}
  </div>
  ${button("leave", "close", "", "Leave Motion")}
</header>
<div class="mo-window">${proscenium}<div class="mo-screen"></div><div class="mo-prompt"></div></div>
<div class="mo-timeline"></div>
<div class="mo-scrim" hidden></div><aside class="mo-catalog" aria-label="Cut-outs &amp; layers"></aside>
${button("done", "close", "", "Close tools")}
<div class="mo-player" hidden>${button("toggle", "hold", "", "Pause")}${button("return", "leave", "Edit", "Back to studio")}</div>
<div class="mo-reels"></div>${book}`;

function filmMenu(find, api) {
  const menu = find("book"),
    input = menu.querySelector("input");
  function replace(source) {
    menu.close();
    api.load(source());
    api.notice("Undo restores your previous film.");
  }
  find("menu").onclick = () => {
    api.pause();
    input.setCustomValidity("");
    input.value = api.movie().title;
    menu.showModal();
    menu.scrollTop = 0;
  };
  find("cancel").onclick = () => menu.close();
  find("new").onclick = find("fresh").onclick = () => replace(blank);
  find("example").onclick = () => replace(opening);
  input.oninput = () => input.setCustomValidity("");
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      find("name").click();
    }
  };
  find("name").onclick = () => {
    const title = input.value.trim() || "Untitled";
    if (api.edit({ ...api.movie(), title })) menu.close();
    else {
      input.setCustomValidity("Choose a plain text title.");
      input.reportValidity();
    }
  };
  return menu;
}

function drawer(root, find, api) {
  const compact = matchMedia("(width < 840px) and (height < calc(540px + 53vw))");
  const scrim = find("scrim"),
    open = find("drawer"),
    done = find("done");
  const behind = ["window", "timeline", "tools"].map(find);
  function show(on) {
    if (on && !compact.matches) return;
    if (on === !scrim.hidden) return;
    if (on) api.pause();
    root.classList.toggle("mo-expanded", on);
    open.setAttribute("aria-expanded", String(on));
    scrim.hidden = !on;
    for (const node of behind) node.inert = on;
    (on ? done : open).focus({ preventScroll: true });
  }
  open.onclick = () => show(true);
  scrim.onclick = done.onclick = () => show(false);
  compact.onchange = () => show(false);
  api.catalog = show;
  return () => !scrim.hidden;
}

function projector(root, find, api, refresh) {
  const player = find("player"),
    toggle = find("toggle"),
    screen = find("screen");
  let active = false,
    timer;
  function reveal() {
    clearTimeout(timer);
    root.classList.remove("mo-idle");
    if (active && api.playing()) timer = setTimeout(() => root.classList.add("mo-idle"), 2600);
  }
  function play() {
    if (api.playing()) api.pause();
    else api.play();
  }
  function project(on) {
    if (active === on) return;
    active = on;
    player.hidden = !on;
    root.classList.toggle("mo-projecting", on);
    reveal();
    if (on) {
      api.seek(0);
      api.play();
      toggle.focus({ preventScroll: true });
    } else {
      api.pause();
      refresh();
      find("project").focus({ preventScroll: true });
    }
  }
  function update() {
    reveal();
    const running = api.playing();
    toggle.innerHTML = icon(running ? "hold" : "play");
    toggle.title = running ? "Pause" : "Play";
    toggle.setAttribute("aria-label", toggle.title);
  }
  api.projecting = () => active;
  find("project").onclick = () => project(true);
  find("return").onclick = () => project(false);
  screen.onclick = () => {
    if (active) play();
  };
  toggle.onclick = play;
  player.addEventListener("focusin", reveal);
  player.onpointermove = reveal;
  screen.onpointermove = () => {
    if (active) reveal();
  };
  return { play, update, exit: () => project(false) };
}

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function shortcuts(api) {
  let repeat;
  function nudge(e) {
    api.pause();
    const p = pose(api.selected(), api.time());
    const [dx, dy] = arrows[e.key],
      scale = e.shiftKey ? 10 : 1;
    if (!e.repeat) repeat = Symbol();
    api.patch({ x: p.x + dx * scale, y: p.y + dy * scale }, repeat);
  }
  function command(e) {
    const key = e.key.toLowerCase();
    if (key === "z") return e.shiftKey ? api.redo : api.undo;
    if (key === "y") return api.redo;
    if (key === "d" && api.selected()) return api.duplicate;
  }
  return (e) => {
    if (e.ctrlKey || e.metaKey) return command(e);
    if (!api.selected() || !e.target.matches("body,.mo-film")) return;
    if (Object.hasOwn(arrows, e.key)) return () => nudge(e);
    if (e.key === "Backspace" || e.key === "Delete") return api.remove;
  };
}

function keyboard(root, api, expanded, player) {
  const edit = shortcuts(api);
  function escape(e) {
    if (expanded()) return () => api.catalog(false);
    if (api.projecting()) return player.exit;
    if (e.target.matches("input,select,textarea")) return () => e.target.blur();
  }
  function action(e) {
    if (e.key === "Escape") return escape(e);
    if (e.target.matches("input,textarea,select,[contenteditable]")) return;
    if (e.key === " " && !e.metaKey && !e.ctrlKey && !expanded()) return player.play;
    if (!api.projecting()) return edit(e);
  }
  document.addEventListener("keydown", (e) => {
    if (
      root.hidden ||
      root.inert ||
      e.defaultPrevented ||
      e.isComposing ||
      e.altKey ||
      document.querySelector("dialog[open]")
    )
      return;
    const run = action(e);
    if (!run) return;
    e.preventDefault();
    if (!e.repeat || Object.hasOwn(arrows, e.key)) run();
  });
}

export function controls(root, api, close, refresh, openReels) {
  root.innerHTML = markup;
  const find = (id) => root.querySelector(`.mo-${id}`);
  const menu = filmMenu(find, api);
  const expanded = drawer(root, find, api);
  const player = projector(root, find, api, refresh);
  keyboard(root, api, expanded, player);
  find("undo").onclick = api.undo;
  find("redo").onclick = api.redo;
  find("share").onclick = openReels;
  find("leave").onclick = close;
  const title = find("menu").querySelector("bdi");
  return {
    refresh() {
      title.textContent = api.movie().title.trim() || "Untitled";
      find("undo").disabled = !api.canUndo();
      find("redo").disabled = !api.canRedo();
      find("prompt").textContent = api.movie().objects.length
        ? "Scrub, then drag a piece to set a keyframe"
        : "Add a cut-out or text to begin";
      if (api.projecting()) player.update();
    },
    tick() {},
    close() {
      menu.close();
      api.catalog(false);
      player.exit();
    },
  };
}
