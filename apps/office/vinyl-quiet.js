const format = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
// Bag pages are local snapshots. Reading one here never opens a source,
// executes a view, or attaches that paper to the listener's private note.
function jot(root, api) {
  root.innerHTML = `<div class="kh-form"><select aria-label="Paper from your bag"></select></div>
    <article hidden tabindex="0"></article><textarea aria-label="Listening notebook" placeholder="Jot down where to pick up the thread…" maxlength="8000"></textarea>
    <footer><small>This window only</small><button>Carry note</button></footer>`;
  const notes = root.querySelector("textarea"),
    pick = root.querySelector("select"),
    article = root.querySelector("article"),
    carry = root.querySelector("button");
  let selected,
    bag = [];
  function refresh(request) {
    bag = api.getBag();
    pick.replaceChildren(new Option("Read a paper from your bag…", ""));
    for (const [i, paper] of bag.entries()) pick.add(new Option(paper.title || paper.ref, String(i)));
    pick.value = bag.includes(selected) ? String(bag.indexOf(selected)) : "";
    if (!bag.includes(selected)) {
      article.hidden = true;
      selected = null;
    }
    if (request?.paper && bag.includes(request.paper)) {
      pick.value = String(bag.indexOf(request.paper));
      pick.onchange();
    }
    pick.hidden = !bag.length;
    carry.disabled = !notes.value.trim();
  }
  pick.onchange = () => {
    selected = bag[pick.value];
    article.hidden = !selected;
    article.textContent = selected
      ? [selected.title, selected.subtitle, selected.body || selected.ref].filter(Boolean).join("\n\n")
      : "";
    article.scrollTop = 0;
  };
  notes.oninput = () => {
    carry.disabled = !notes.value.trim();
  };
  carry.onclick = () => {
    const body = notes.value;
    const card = {
      kind: "note",
      agents: [],
      ref: `cafe:note:${crypto.getRandomValues(new Uint32Array(4)).join("-")}`,
      local: true,
      title: body.trim().split("\n")[0].slice(0, 72),
      subtitle: "Koharu · Listening notebook",
      body,
    };
    api.carry(card);
    notes.value = "";
    refresh();
    notes.focus();
  };
  return refresh;
}
function ticket(root) {
  root.innerHTML = `<div class="kh-ticket">
    <div class="kh-stamp"><canvas hidden width="192" height="144"></canvas>小春 &nbsp; / &nbsp; QUIET TABLE</div>
    <input class="kh-aim" aria-label="Intention for this session" placeholder="One thing for this sitting…" maxlength="140">
    <div class="kh-time" role="timer"></div><progress value="0" max="1" aria-label="Session progress"></progress>
    <div class="kh-minutes"><label><input type="number" min="1" max="180" step="1" value="25" required> min</label></div>
    <div class="kh-tools"><button class="kh-primary"></button><button class="kh-add">+5 min</button><button class="kh-reset">Reset</button></div>
    <label class="kh-off"><input type="checkbox"> Pause radio when time is up</label>
    <small class="kh-hint">Silent timer · Runs anywhere in Office.</small>
    <div class="kh-music" hidden><span></span><button>Pause radio</button></div>
    </div><section class="kh-jot"></section>`;
}
export function quietTable(root, api, stop, tab) {
  ticket(root);
  const get = (selector) => root.querySelector(selector);
  const start = get(".kh-primary"),
    add = get(".kh-add"),
    reset = get(".kh-reset"),
    clock = get(".kh-time"),
    presets = get(".kh-minutes"),
    minutes = get("[type=number]"),
    off = get("[type=checkbox]"),
    progress = get("progress"),
    music = get(".kh-music");
  const papers = jot(get(".kh-jot"), api);
  let deadline = 0,
    left = 0,
    total = 0,
    interval;
  function draw() {
    const remaining = total ? left : +minutes.value * 60000;
    const text = total && !remaining ? "Time’s up" : minutes.validity.valid ? format(remaining) : "— : —";
    if (clock.textContent !== text) clock.textContent = text;
    progress.value = total ? 1 - left / total : 0;
    const caption = !root.hidden ? "Turntable" : total ? `Quiet · ${text}` : "Quiet time";
    if (tab.textContent !== caption) tab.textContent = caption;
  }
  function render() {
    draw();
    presets.hidden = !!total;
    add.hidden = reset.hidden = !total;
    start.textContent = deadline ? "Pause" : left ? "Resume" : total ? "Again" : "Start";
    add.disabled = total > 175 * 60000;
  }
  function pause() {
    clearInterval(interval);
    deadline = 0;
    render();
  }
  function tick() {
    if (!deadline) return;
    left = Math.max(0, deadline - Date.now());
    if (left) return draw();
    pause();
    if (off.checked) stop();
    api.notice("Quiet time · Take a breath.");
  }
  function run() {
    deadline = Date.now() + left;
    interval = setInterval(tick, 500);
    render();
  }
  function choose(n) {
    minutes.value = n;
    draw();
  }
  for (const n of [5, 15, 25, 45]) {
    const b = document.createElement("button");
    b.textContent = n;
    b.onclick = () => choose(n);
    presets.insertBefore(b, presets.lastElementChild);
  }
  minutes.oninput = draw;
  start.onclick = () => {
    if (deadline) {
      tick();
      pause();
      return;
    }
    if (!minutes.reportValidity()) return;
    if (!left) left = total = +minutes.value * 60000;
    run();
  };
  reset.onclick = () => {
    left = total = 0;
    pause();
    start.focus();
  };
  add.onclick = () => {
    const extra = Math.min(5 * 60000, 180 * 60000 - total);
    total += extra;
    left += extra;
    if (deadline) deadline += extra;
    render();
  };
  const mute = get(".kh-music button");
  mute.onclick = stop;
  const song = get(".kh-music span");
  return {
    active: () => !!total,
    refresh(request) {
      tick();
      render();
      if (request?.cup) {
        const photo = get(".kh-stamp canvas");
        photo.getContext("2d").drawImage(request.cup.coffeePrint, 0, 0, photo.width, photo.height);
        photo.setAttribute("aria-label", request.cup.title);
        photo.hidden = false;
      }
      if (!root.hidden) papers(request);
    },
    music(title, playing) {
      music.hidden = !playing;
      if (song.textContent !== title) song.textContent = title;
    },
  };
}
