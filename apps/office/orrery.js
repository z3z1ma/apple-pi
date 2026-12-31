import "./orrery.css";
import { paintDeck } from "./orrery-deck.js";
import { channels, readTape } from "./orrery-tape.js";

const pad = (n) => String(n).padStart(3, "0");
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = `fr-${cls}`;
  return node;
}
function button(text, click) {
  const b = el("button", text);
  b.onclick = click;
  return b;
}
function consoleFace(root) {
  root.innerHTML = `<section class="fr-case" aria-label="Observatory flight recorder">
    <header>
      <div><small>Observatory</small><strong>Flight recorder</strong></div>
      <span class="fr-grille"></span>
      <button class="fr-refresh" title="Take a new sample and move to the latest matching event">Refresh</button>
      <button class="fr-close" aria-label="Close flight recorder">×</button>
    </header>
    <div class="fr-halves">
      <div class="fr-machine">
        <canvas aria-hidden="true"></canvas>
        <div class="fr-crt">
          <div class="fr-counter"><time>--:--:--</time><span class="fr-date"></span><b>000 / 000</b></div>
          <div class="fr-scope">
            <div class="fr-legend"></div>
            <div class="fr-strip"><div class="fr-marks"></div><i></i>
              <input type="range" aria-label="Scrub recorded events" min="0" step="1" value="0" disabled>
            </div>
          </div>
        </div>
        <div class="fr-transport">
          <button aria-label="First event" title="First event">|◀</button>
          <button aria-label="Previous event" title="Previous event (←)">◀</button>
          <button class="fr-play">▶ Play</button>
          <button aria-label="Next event" title="Next event (→)">▶</button>
          <button aria-label="Last event" title="Last event">▶|</button>
          <select title="Playback time per event" aria-label="Playback time per event">
            <option value="5000">5 s</option><option value="2000" selected>2 s</option><option value="1000">1 s</option><option value="250">¼ s</option>
          </select>
        </div>
        <div class="fr-filters">
          <select aria-label="Follow a person, task or decision"></select>
          <input type="search" placeholder="Search" maxlength="128" aria-label="Find in excerpts">
          <button>Reset</button>
        </div>
        <div class="fr-status" role="status"></div>
      </div>
      <div class="fr-log">
        <div class="fr-paper"><article tabindex="0" aria-label="Event excerpt"></article><footer></footer></div>
        <div class="fr-list" aria-label="Cue sheet" role="group"></div>
      </div>
    </div>
  </section>`;
  const find = (s) => root.querySelector(s);
  return { find, field: (name) => find(`.fr-${name}`) };
}

function threads(select, tape) {
  const pairs = new Map(),
    selected = select.value,
    people = new Map(),
    tasks = new Set(),
    decisions = new Set();
  for (const cue of tape) {
    for (const [id, name] of cue.people) people.set(id, name);
    if (cue.pair) {
      const item = pairs.get(cue.pair) ?? { count: 0, label: cue.people.map(([, name]) => name).join(" ↔ ") };
      item.count++;
      pairs.set(cue.pair, item);
    }
    if (cue.task) tasks.add(cue.task);
    if (cue.revision) decisions.add(cue.id);
  }
  select.replaceChildren(new Option("All threads", ""));
  function group(label, items) {
    if (!items.length) return;
    const opt = el("optgroup");
    opt.label = label;
    for (const [value, title] of items) opt.append(new Option(title, value));
    select.append(opt);
  }
  const names = [...people].sort((a, b) => a[1].localeCompare(b[1]));
  group(
    "Agents · incl. recipients",
    names.map(([id, name], i) => {
      const ambiguous = names[i - 1]?.[1] === name || names[i + 1]?.[1] === name;
      return [`agent:${id}`, ambiguous ? `${name} · ${id.slice(0, 8)}` : name];
    }),
  );
  group(
    "Exchanges · one recipient",
    [...pairs].filter(([, item]) => item.count > 1).map(([key, item]) => [key, `${item.label} · ${item.count}`]),
  );
  group(
    "Tasks",
    [...tasks].map((id) => [`task:${id}`, `Task #${id}`]),
  );
  group(
    "Decisions",
    [...decisions].map((id) => [`decision:${id}`, `Decision #${id}`]),
  );
  if (selected && !Array.from(select.options).some((o) => o.value === selected))
    select.append(new Option(`Outside sample · ${selected}`, selected));
  select.value = selected;
}

function deckMotion(canvas) {
  let current = 0,
    frame;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  return (target, playing, duration = 0) => {
    cancelAnimationFrame(frame);
    const start = performance.now(),
      from = current;
    function paint(now) {
      const t = reduce.matches || !duration ? 1 : Math.max(0, Math.min(1, (now - start) / duration));
      current = from + (target - from) * t;
      if (canvas.clientWidth) paintDeck(canvas, current, playing);
      if (t < 1) frame = requestAnimationFrame(paint);
    }
    paint(start);
  };
}

function cueButton(cue, choose) {
  const b = button("", choose);
  b.style.setProperty("--track", cue.color);
  b.tabIndex = -1;
  b.append(
    el("time", cue.time),
    el("strong", cue.name),
    el("span", [cue.to, cue.title || cue.body || cue.action].filter(Boolean).join(" · ")),
  );
  b.title = `${cue.action} · ${cue.card.ref} · ${cue.date.toLocaleString()}`;
  return b;
}

function mark(cue, i, n) {
  const node = el("span");
  node.style.left = `${(100 * i) / Math.max(1, n - 1)}%`;
  node.style.top = `${25 * cue.track + 5}%`;
  node.style.background = cue.color;
  return node;
}

function interval(now, previous) {
  if (!previous) return "";
  const ms = now - previous;
  if (ms < 1000) return `+${ms} ms`;
  if (ms < 60000) return `+${Math.floor(ms / 1000)} s`;
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `+${minutes} min`;
  return `+${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
function excerpt(cue, previous) {
  const { card, name, action, to, title, body, task } = cue;
  const head = el("div", null, "byline");
  const gap = el("span", interval(cue.date, previous?.date), "gap");
  gap.title = "Time since previous event in this selection";
  head.append(el("small", action), gap, el("code", card.ref));
  const content = [head, el("h2", name), el("div", [to, task && `Task #${task}`].filter(Boolean).join(" · "), "to")];
  if (title) content.push(el("h3", title));
  if (body) content.push(el("div", body, "text"));
  return content;
}
function tools(cue, api, follow, stop, exchange) {
  const { card, actor, revision, id } = cue;
  const actions = [];
  const actionKey = (label, fn) =>
    actions.push(
      button(label, () => {
        stop();
        fn();
      }),
    );
  if (window.applePi?.open) actionKey("Source ↗", () => window.applePi.open(card.ref));
  if (revision && api.decision) actionKey("Decision", () => api.decision(id, revision));
  if (actor) actionKey("Follow", () => follow(`agent:${actor}`));
  if (exchange) actionKey("Exchange", () => follow(cue.pair));
  const label = () => (api.getBag().some((c) => c.ref === card.ref) ? "Put away" : "Carry");
  const carry = button(label(), () => {
    stop();
    api.carry(card);
    carry.textContent = label();
  });
  actions.push(carry);
  return actions;
}

export function replay(root, api) {
  const { field, find } = consoleFace(root);
  const article = find("article"),
    actions = find("footer"),
    status = field("status"),
    legend = field("legend");
  const list = field("list"),
    marks = field("marks"),
    range = find("input[type=range]"),
    deck = find("canvas");
  const speed = find(".fr-transport select"),
    filter = find(".fr-filters select"),
    query = find("input[type=search]");
  const reset = find(".fr-filters button"),
    refresh = field("refresh");
  const [first, prev, play, next, last] = field("transport").querySelectorAll("button");
  const roll = deckMotion(deck);
  let tape = [],
    matches = [],
    cursor = 0,
    solo = -1,
    timer = 0,
    attempt = 0,
    reading = "",
    loaded = false;
  const selected = () => matches[cursor];
  const end = () => Math.max(0, matches.length - 1);
  const position = () => cursor / Math.max(1, end());
  const keys = channels.map(([label, , , color], i) => {
    const key = button(label, () => {
      solo = solo === i ? -1 : i;
      apply();
    });
    key.style.color = color;
    key.title = `Show only ${label.toLowerCase()} · press again for all tracks`;
    legend.append(key);
    return key;
  });

  function controls() {
    const playing = !!timer;
    play.textContent = playing ? "Ⅱ Pause" : cursor === end() && end() ? "↻ Replay" : "▶ Play";
    play.setAttribute("aria-pressed", String(playing));
    play.disabled = range.disabled = !end();
    first.disabled = prev.disabled = !cursor;
    last.disabled = next.disabled = cursor === end();
    field("strip").style.setProperty("--pos", `${100 * position()}%`);
    range.max = String(end());
    range.value = String(cursor);
    counter(selected());
    // The tape travels *to* the next cue, pausing exactly at a recorded event.
    roll(playing ? (cursor + 1) / end() : position(), playing, playing ? Number(speed.value) : 0);
  }
  function counter(cue) {
    range.setAttribute(
      "aria-valuetext",
      cue ? `${cursor + 1} of ${matches.length} · ${cue.time} · ${cue.name} · ${cue.action}` : "No events",
    );
    find(".fr-counter time").textContent = cue?.time ?? "--:--:--";
    find(".fr-counter b").textContent = `${pad(cue ? cursor + 1 : 0)} / ${pad(matches.length)}`;
    field("date").textContent = cue ? day.format(cue.date) : "";
    field("counter").title = cue?.stamp ?? "";
  }
  function showCue() {
    controls();
    const cue = selected();
    article.replaceChildren();
    actions.replaceChildren();
    if (!cue) {
      article.append(
        el("h2", tape.length ? "No matching events" : "No events"),
        el("p", tape.length ? "Reset the filters to see the whole sample." : reading),
      );
      return;
    }
    const pair =
      cue.pair && filter.value !== cue.pair && Array.from(filter.options).some((option) => option.value === cue.pair);
    article.append(...excerpt(cue, matches[cursor - 1]));
    actions.append(...tools(cue, api, follow, stop, pair));
    article.scrollTop = 0;
    const prior = list.querySelector("[aria-current]");
    if (prior) {
      prior.tabIndex = -1;
      prior.removeAttribute("aria-current");
    }
    const current = list.children[cursor];
    current.setAttribute("aria-current", "true");
    current.tabIndex = 0;
    if (list.contains(document.activeElement)) current.focus({ preventScroll: true });
    reveal();
  }
  function reveal() {
    const current = list.children[cursor];
    if (!current) return;
    const y = current.offsetTop;
    if (y < list.scrollTop || y + current.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = y - (list.clientHeight - current.offsetHeight) / 2;
  }
  function stop() {
    clearTimeout(timer);
    timer = 0;
    controls();
  }
  function seek(i) {
    clearTimeout(timer);
    timer = 0;
    cursor = Math.max(0, Math.min(end(), i));
    showCue();
  }
  function start(i) {
    clearTimeout(timer);
    cursor = i;
    timer = cursor < end() ? setTimeout(() => start(cursor + 1), Number(speed.value)) : 0;
    showCue();
  }
  function apply(latest = false) {
    const before = selected();
    const terms = query.value.trim().toLowerCase().split(/\s+/);
    const rows = tape.filter(
      (c) => (!filter.value || c.threads.includes(filter.value)) && terms.every((s) => c.search.includes(s)),
    );
    keys.forEach((b, i) => {
      b.setAttribute("aria-pressed", String(solo === i));
      b.textContent = `${channels[i][0]} ${rows.filter((c) => c.track === i).length}`;
    });
    reset.disabled = !filter.value && !query.value && solo < 0;
    matches = rows.filter((c) => solo < 0 || c.track === solo);
    list.replaceChildren(...matches.map((c, i) => cueButton(c, () => seek(i))));
    marks.replaceChildren(...matches.map((c, i) => mark(c, i, matches.length)));
    const index = latest ? -1 : matches.findIndex((c) => c.key === before?.key);
    status.textContent = reading;
    seek(index < 0 ? end() : index);
  }
  function follow(value = "") {
    filter.value = value;
    query.value = "";
    solo = -1;
    apply();
    filter.focus({ preventScroll: true });
  }
  async function sample() {
    const id = ++attempt;
    stop();
    refresh.disabled = true;
    status.textContent = "Reading workspace…";
    try {
      const cut = await readTape();
      if (id !== attempt) return;
      tape = cut;
      loaded = true;
      const now = new Date();
      const at = now.toTimeString().slice(0, 8);
      status.title = `Read ${now.toLocaleString()} · equal steps by recorded event, not elapsed time. Up to 72 messages, 32 run records, 24 observations and 12 decision editions with resolutions. First 16 agent recipients per message. Names may reflect later changes.`;
      reading = `${cut.length} sampled · ${at} local · ${speed.value / 1000} s per event`;
      threads(filter, tape);
      apply(true);
    } catch {
      if (id !== attempt) return;
      reading = loaded
        ? "Refresh failed · last sample retained"
        : "Workspace unavailable · open inside Apple Pi and retry.";
      status.textContent = reading;
      if (!loaded) apply();
    } finally {
      if (id === attempt) refresh.disabled = false;
    }
  }
  speed.onchange = () => {
    reading = reading.replace(/[\d.]+ s per event$/, `${speed.value / 1000} s per event`);
    status.textContent = reading;
    if (timer) start(cursor);
  };
  refresh.onclick = sample;
  field("close").onclick = api.close;
  play.onclick = () => (timer ? stop() : start(cursor === end() ? 0 : cursor));
  first.onclick = () => seek(0);
  prev.onclick = () => seek(cursor - 1);
  next.onclick = () => seek(cursor + 1);
  last.onclick = () => seek(end());
  range.oninput = () => seek(Number(range.value));
  filter.onchange = query.oninput = () => apply();
  reset.onclick = () => follow();
  // A click begun on one record must never finish on the next.
  function pause() {
    if (timer) stop();
  }
  field("log").addEventListener("pointerdown", pause);
  field("log").addEventListener("wheel", pause, { passive: true });
  field("log").addEventListener("focusin", pause);
  root.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.target.matches("select,input")) return;
    const keys = list.contains(e.target)
      ? ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]
      : ["ArrowLeft", "ArrowRight"];
    const index = keys.indexOf(e.key);
    if (index < 0) return;
    e.preventDefault();
    seek(cursor + (index % 2 ? 1 : -1));
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && timer) stop();
  });
  play.onpointerdown = () => play.focus({ preventScroll: true });
  const observer = new ResizeObserver(() => {
    if (!timer && !root.hidden) roll(position(), false);
    reveal();
  });
  return (on) => {
    root.hidden = !on;
    if (!on) {
      attempt++;
      refresh.disabled = false;
      status.textContent = reading;
      observer.disconnect();
      stop();
      return;
    }
    observer.observe(deck);
    observer.observe(list);
    if (loaded) {
      showCue();
      return;
    }
    reading = "Reading workspace…";
    apply();
    void sample();
  };
}
