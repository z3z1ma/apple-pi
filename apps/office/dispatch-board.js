import { el, btn } from "./dispatch-ui.js";
import "./dispatch-board.css";

const signals = ["running", "waiting", "held", "idle"];
const rowHeight = 60;
const hue = (state) => `var(--dp-${state})`;

// The strip shows matches only. Drill counters describe the whole branch,
// even when its occupants are hidden by filters. One reverse preorder pass.
function branches(all, ranges) {
  const index = new Map(all.map((a) => [a.id, { name: a.name, totals: [0, 0, 0, 0] }]));
  for (let i = all.length - 1; i >= 0; i--) {
    const a = all[i],
      parent = index.get(a.parentId);
    const own = index.get(a.id).totals;
    own[signals.indexOf(a.state)]++;
    if (!parent || ranges.get(a.parentId).start >= i) continue;
    signals.forEach((_, k) => {
      parent.totals[k] += own[k];
    });
  }
  return index;
}
function route(button, a, totals, here) {
  const count = totals.reduce((x, y) => x + y, 0);
  button.hidden = count < 2;
  if (button.hidden) return;
  button.disabled = here;
  const band = el("span", "dp-band");
  const label = signals.map((s, k) => {
    const bit = el("i");
    bit.style.background = hue(s);
    bit.style.flexGrow = totals[k];
    band.append(bit);
    return `${totals[k]} ${s}`;
  });
  button.title = `${here ? "Viewing" : "View"} ${a.name}’s team · ${count} including leader, before filtering\n${label.join(" · ")}`;
  button.ariaLabel = button.title;
  button.replaceChildren(el("span", "", `${count} ${here ? "⌄" : "›"}`), band);
}
function elapsed(since, readAt) {
  const seconds = Math.floor((Date.parse(readAt) - Date.parse(since)) / 1000);
  if (!(seconds >= 0)) return "";
  const [unit, n] =
    seconds >= 86400 ? ["d", 86400] : seconds >= 3600 ? ["h", 3600] : seconds >= 60 ? ["m", 60] : ["s", 1];
  return ` · ${Math.floor(seconds / n)}${unit} ago`;
}
function task(label, id, title) {
  return `${label} #${id}${title ? ` · ${title}` : ""}`;
}
function brief(a) {
  if (!a.endedAt && a.runTaskId) return task("Run task", a.runTaskId, a.runTaskTitle);
  if (a.taskId) return task("Focus", a.taskId, a.taskTitle);
  if (a.runTaskId) return task("Last task", a.runTaskId, a.runTaskTitle);
  return a.runId ? `Run ${a.runId}` : "No task focus";
}
function details(a, readAt) {
  const line = el("span", "dp-brief"),
    outcome = a.outcome || (a.endedAt ? "ended" : a.startedAt ? "started" : "no run recorded");
  const work = brief(a);
  const last = outcome[0].toUpperCase() + outcome.slice(1) + elapsed(a.endedAt || a.startedAt, readAt);
  line.title = `${work}\n${last}`;
  const latest = el("span", a.interrupted ? "dp-break" : "", last);
  line.append(el("span", "", work), latest);
  return line;
}
function badge(a) {
  const cell = el("span", "dp-badge"),
    flap = el("b", "dp-flap", a.state);
  cell.append(flap);
  if (a.pending) cell.append(el("span", "dp-asks", `${a.pending} decision${a.pending === 1 ? "" : "s"}`));
  return cell;
}
function identity(a, model) {
  const person = el("span", "dp-person");
  const parent = model.tree.get(a.parentId);
  const from = parent ? `↳ ${parent.name}` : a.parentId ? "Starter unlisted" : "Top level";
  person.append(el("strong", "", a.name), el("span", "", from));
  person.title = `${a.name} · ${a.id}\n${parent ? `Started by ${parent.name}` : from}`;
  return person;
}
// Only join adjacent entries when they really are siblings or a direct
// parent/child pair. A filter can remove any number of intervening teams.
function rail(node, i, model) {
  const a = model.agents[i],
    prev = model.agents[i - 1],
    next = model.agents[i + 1];
  const level = model.ranges.get(a.id).depth - model.depth;
  node.style.setProperty("--level", Math.min(4, Math.max(0, level)));
  node.classList.toggle("dp-entry", !!prev && !!a.parentId && (a.parentId === prev.id || a.parentId === prev.parentId));
  node.classList.toggle("dp-bend", level <= 4 && prev?.id === a.parentId);
  node.classList.toggle("dp-exit", !!next?.parentId && (next.parentId === a.id || next.parentId === a.parentId));
}
function fill(row, a, model, i) {
  const { inspect, drill, node, agent } = row;
  const person = identity(a, model),
    task = details(a, model.readAt);
  inspect.replaceChildren(person, badge(a), task);
  inspect.ariaLabel = `${a.name}. ${a.state}. ${a.pending ? `${a.pending} shared decisions. ` : ""}${task.title}. ${person.lastElementChild.textContent}`;
  rail(node, i, model);
  route(drill, a, model.tree.get(a.id).totals, a.id === model.team?.id);
  node.style.setProperty("--lamp", hue(a.state));
  if (agent && agent.state !== a.state && !model.reduced) {
    inspect.querySelector(".dp-flap").animate(
      [
        { transform: "perspective(100px) rotateX(-80deg)", opacity: 0.3 },
        { transform: "perspective(100px) rotateX(9deg)", offset: 0.73 },
        { transform: "perspective(100px) rotateX(0deg)", opacity: 1 },
      ],
      { duration: 260, easing: "ease-out" },
    );
  }
  row.agent = a;
}
function makeRow(api) {
  const node = el("div", "dp-ticket");
  node.role = "listitem";
  const inspect = btn(
    "",
    () => {
      inspect.focus({ preventScroll: true });
      api.inspect(row.agent);
    },
    "dp-open",
  );
  const drill = btn("", () => api.team(row.agent), "dp-drill");
  const row = { node, inspect, drill };
  node.append(inspect, drill);
  return row;
}
function position(row, i, model) {
  const active = i === model.at;
  row.node.style.top = `${i * rowHeight}px`;
  row.node.dataset.index = i;
  row.node.setAttribute("aria-posinset", String(i + 1));
  row.node.setAttribute("aria-setsize", String(model.agents.length));
  row.inspect.tabIndex = row.drill.tabIndex = i === Math.max(0, model.at) ? 0 : -1;
  row.inspect.setAttribute("aria-current", String(active));
  row.node.classList.toggle("dp-current", active);
}
function keySheet() {
  const key = el("section", "dp-key");
  key.tabIndex = 0;
  key.ariaLabel = "Evidence key";
  key.append(el("strong", "", "Reading Dispatch"));
  for (const [s, definition] of [
    ["running", "Host reports an active run."],
    ["waiting", "A select is armed. Running takes precedence over waiting."],
    ["held", "Held by the host, even if a run is active."],
    ["idle", "None of the other three signals."],
    [
      "interrupted",
      "Latest run ended with this outcome. Earlier interruptions in the inspector cover the last 16 runs only.",
    ],
    ["Decisions", "Open shared decisions awaiting a human answer."],
    [
      "Tasks",
      "Run task owns the open run. Focus is the selected task, not proof of execution. Last task owned the last run. Times are relative to this snapshot.",
    ],
    [
      "Teams",
      "↳ names the starter. Team counts and bands include the leader and all listed descendants before filters. Retired agents, supervisors and Side-Threads are omitted.",
    ],
    [
      "Locator",
      "Marks follow the filtered list. Coral tips show interruptions, gold tips show decisions. Drag to browse; release to select.",
    ],
  ]) {
    const entry = el("p"),
      label = el("b", "", s);
    if (s === s.toLowerCase()) label.style.color = hue(s);
    entry.append(label, `  ${definition}`);
    key.append(entry);
  }
  return key;
}
function paint(canvas, agents) {
  const style = getComputedStyle(canvas),
    ink = (s) => style.getPropertyValue(`--dp-${s}`);
  const palette = Object.fromEntries(signals.map((s) => [s, ink(s)]));
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * scale);
  canvas.height = 26 * scale;
  const ctx = canvas.getContext("2d"),
    pitch = canvas.width / agents.length;
  ctx.scale(1, scale);
  const w = Math.max(1, Math.min(14 * scale, Math.floor(pitch - scale)));
  agents.forEach((a, i) => {
    const x = Math.floor((i + 0.5) * pitch - w / 2);
    ctx.fillStyle = palette[a.state];
    const h = a.state === "idle" ? 5 : 12;
    ctx.fillRect(x, 20 - h, w, h);
    if (a.interrupted) {
      ctx.fillStyle = ink("interrupted");
      ctx.fillRect(x, 2, w, 4);
    }
    if (a.pending) {
      ctx.fillStyle = ink("gold");
      ctx.fillRect(x, 22, w, 3);
    }
  });
}
function locator(move) {
  const wrap = el("div", "dp-locator"),
    canvas = el("canvas"),
    frame = el("i", "dp-frame"),
    pin = el("i", "dp-pin"),
    tip = el("span", "dp-hit");
  wrap.append(canvas, frame, pin, tip);
  wrap.ariaHidden = "true";
  tip.hidden = true;
  let agents = [];
  function hover(e) {
    const box = canvas.getBoundingClientRect(),
      x = e.clientX - box.left;
    const i = Math.max(0, Math.min(agents.length - 1, Math.floor((x / box.width) * agents.length)));
    const a = agents[i];
    if (!a) return;
    tip.textContent = `${i + 1} · ${a.name} · ${a.state}`;
    tip.hidden = false;
    tip.style.left = `${Math.max(0, Math.min(x - tip.offsetWidth / 2, box.width - tip.offsetWidth))}px`;
    if (canvas.hasPointerCapture(e.pointerId)) move(i, e.type === "pointerup");
  }
  canvas.onpointerdown = (e) => {
    if (e.button === 0) canvas.setPointerCapture(e.pointerId);
    hover(e);
  };
  canvas.onpointermove = hover;
  canvas.onpointerup = (e) => {
    hover(e);
    tip.hidden = true;
  };
  canvas.onpointerleave = canvas.onpointercancel = () => {
    tip.hidden = true;
  };
  function update(model, list, redraw) {
    agents = model.agents;
    if (redraw) {
      paint(canvas, agents);
      tip.hidden = true;
    }
    const count = Math.max(agents.length, 1),
      span = rowHeight * count;
    frame.style.left = `${(100 * list.scrollTop) / span}%`;
    frame.style.width = `${Math.min(100, (100 * list.clientHeight) / span)}%`;
    pin.hidden = model.at < 0;
    pin.style.left = `${(100 * (model.at + 0.5)) / count}%`;
  }
  return { wrap, update };
}
function target(e, model, list) {
  const i = Number(e.target.closest(".dp-ticket")?.dataset.index ?? Math.floor(list.scrollTop / rowHeight));
  const page = Math.max(1, Math.floor(list.clientHeight / rowHeight));
  const keys = {
    ArrowDown: i + 1,
    ArrowUp: i - 1,
    Home: 0,
    End: model.agents.length - 1,
    PageDown: i + page,
    PageUp: i - page,
  };
  return Number.isFinite(keys[e.key]) ? Math.max(0, Math.min(model.agents.length - 1, keys[e.key])) : -1;
}
function snapshot(data, old) {
  const { agents, all, selected, team, ranges } = data;
  const tree = all === old?.all ? old.tree : branches(all, ranges);
  return {
    ...data,
    tree,
    refiltered: old?.all === all && old.agents !== agents,
    depth: ranges.get(team?.id)?.depth || 0,
    at: agents.findIndex((a) => a.id === selected?.id),
  };
}
function anchor(old, model, top) {
  if (!old || old.team?.id !== model.team?.id) return 0;
  if (old.agents === model.agents) return top;
  const index = Math.floor(top / rowHeight),
    id = old.agents[index]?.id;
  const next = model.agents.findIndex((a) => a.id === id);
  // If live refresh removed the anchor, retain the old position instead
  // of jumping back to the top. Filter changes may start afresh.
  if (next < 0) return old.all === model.all ? 0 : top;
  return next * rowHeight + (top % rowHeight);
}

export function createBoard(root, api) {
  const panel = el("div", "dp-board"),
    list = el("div", "dp-window"),
    deck = el("div", "dp-deck");
  const head = el("div", "dp-head"),
    foot = el("div", "dp-foot"),
    counter = el("span", "dp-counter");
  const guide = el("span", "dp-help", "↑↓ Select   → Team   ← Up   ↵ Inspect");
  const strip = locator(seek),
    key = keySheet(),
    toggle = btn("Evidence key", () => help(key.hidden), "dp-key-btn");
  const empty = el("div", "dp-no-hit");
  const rows = new Map();
  let model;
  head.append(...["Agent / starter", "State", "Task / latest run", "Team"].map((s) => el("span", "", s)));
  deck.role = "list";
  deck.ariaLabel = "Matching agents";
  const runner = el("i", "dp-runner");
  runner.ariaHidden = "true";
  deck.append(runner);
  list.append(deck, empty);
  list.tabIndex = -1;
  foot.append(counter, guide, toggle);
  panel.append(strip.wrap, head, list, key, foot);
  panel.style.setProperty("--ticket", `${rowHeight}px`);
  root.replaceChildren(panel);
  help(false);
  function help(open) {
    key.hidden = !open;
    toggle.textContent = open ? "Close key" : "Evidence key";
    toggle.setAttribute("aria-expanded", String(open));
    list.inert = strip.wrap.inert = open;
    if (open) key.focus();
  }
  function update(start, end, redraw) {
    const keep = new Set([Math.max(model.at, 0)]);
    for (let i = Math.max(0, start - 3); i < Math.min(model.agents.length, end + 3); i++) keep.add(i);
    const used = new Set();
    for (const i of keep) {
      const a = model.agents[i];
      if (!a) continue;
      used.add(a.id);
      let row = rows.get(a.id);
      if (!row) {
        row = makeRow(api);
        rows.set(a.id, row);
        deck.append(row.node);
      }
      if (redraw || row.agent !== a) fill(row, a, model, i);
      position(row, i, model);
    }
    for (const [id, row] of rows) {
      if (!used.has(id)) {
        row.node.remove();
        rows.delete(id);
      }
    }
  }
  function draw(redraw = false, resize = false) {
    if (!model) return;
    const count = model.agents.length,
      first = Math.floor(list.scrollTop / rowHeight);
    const end = Math.min(count, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight));
    counter.textContent = count ? `${first + 1}–${end} / ${count}` : "0 agents";
    update(first, end, redraw);
    strip.update(model, list, redraw || resize);
  }
  function scroll(i) {
    const y = i * rowHeight;
    if (y < list.scrollTop) list.scrollTop = y;
    else if (y + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = y + rowHeight - list.clientHeight;
  }
  function seek(i, commit) {
    if (!model.agents[i]) return;
    list.scrollTop = (i + 0.5) * rowHeight - list.clientHeight / 2;
    if (commit) pick(i);
  }
  function pick(i) {
    const a = model.agents[i];
    scroll(i);
    draw();
    rows.get(a.id).inspect.focus({ preventScroll: true });
    api.select(a);
  }
  function focus() {
    if (!model?.agents.length) return;
    help(false);
    const i = Math.max(0, model.at);
    scroll(i);
    draw();
    rows.get(model.agents[i].id).inspect.focus({ preventScroll: true });
  }
  panel.onkeydown = (e) => {
    if (e.key === "Escape" && !key.hidden) {
      e.preventDefault();
      e.stopPropagation();
      help(false);
      toggle.focus();
      return;
    }
    if (!list.contains(e.target) || e.altKey || e.metaKey || e.ctrlKey) return;
    navigate(e);
  };
  function navigate(e) {
    if (e.key === "ArrowLeft" && model.team) {
      e.preventDefault();
      api.up();
      return;
    }
    if (e.key === "ArrowRight") {
      const b = e.target.closest(".dp-ticket")?.lastElementChild;
      if (b && !b.hidden) {
        e.preventDefault();
        b.click();
      }
      return;
    }
    if (!model.agents.length) return;
    const i = target(e, model, list);
    if (i >= 0) {
      e.preventDefault();
      pick(i);
    }
  }
  list.onscroll = () => draw();
  const observer = new ResizeObserver(() => {
    if (list.clientHeight && model?.at >= 0 && list.contains(document.activeElement)) scroll(model.at);
    draw(false, true);
  });
  observer.observe(list);
  function indicate(old) {
    runner.hidden = model.at < 0;
    runner.style.top = `${rowHeight * model.at}px`;
    if (model.reduced) return;
    if (!old || old.team?.id !== model.team?.id) {
      // A new page arrives as a bank of mechanical blades. Refreshing a
      // snapshot animates just the indicators whose state actually changed.
      for (const [i, flap] of deck.querySelectorAll(".dp-flap").entries())
        flap.animate([{ transform: "perspective(150px) rotateX(-72deg)" }, { transform: "none" }], {
          duration: 170,
          delay: i * 14,
          fill: "backwards",
          easing: "ease-out",
        });
    } else if (old.agents === model.agents && Math.min(old.at, model.at) >= 0) {
      const delta = (old.at - model.at) * rowHeight;
      if (Math.abs(delta) === rowHeight)
        runner.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }], {
          duration: 150,
          easing: "cubic-bezier(.2,.75,.32,1)",
        });
    }
  }
  function show(data) {
    const old = model;
    const { agents, all, selected } = data;
    model = snapshot(data, old);
    if (model.refiltered) help(false);
    const top = anchor(old, model, list.scrollTop);
    const hadFocus = list.contains(document.activeElement);
    deck.style.height = `${agents.length * rowHeight}px`;
    empty.hidden = !!agents.length;
    empty.textContent = all.length ? "No matches. Try another filter or team." : "No agents listed.";
    list.scrollTop = top;
    if (model.at >= 0 && selected.id !== old?.selected?.id) scroll(model.at);
    draw(old?.agents !== agents);
    indicate(old);
    if (hadFocus && !list.contains(document.activeElement)) list.focus({ preventScroll: true });
  }
  return {
    show,
    focus,
    destroy() {
      observer.disconnect();
      panel.remove();
    },
  };
}
