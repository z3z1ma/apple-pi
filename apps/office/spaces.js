import { el, button } from "./panes.js";
import { icon } from "./dock.js";
import { area, split, floating } from "./tiling.js";
import { names, spaces, newSpace, remember, background } from "./workspace.js";
import "./spaces.css";

// A working-set map, not a screenshot. Never duplicate drafts, selected
// excerpts or document contents into a title or a restored preview.
function miniature(root, s, screen) {
  const canvas = el("canvas", "");
  canvas.width = 280;
  canvas.height = 158;
  background(canvas, s);
  screen.append(canvas);
  const rect = area(root),
    pair = s.pair,
    sides = pair && split(rect, pair.ratio);
  const tiled = sides ? { [pair.first]: sides.first, [pair.second]: sides.second } : {};
  for (const id of s.order) {
    if (s.windows[id].min) continue;
    const r = tiled[id] ?? floating(s.windows[id], id, rect, root.clientHeight);
    const pane = el("span", "sp-window");
    pane.style.left = `${(100 * r.left) / rect.width}%`;
    pane.style.width = `${(100 * r.width) / rect.width}%`;
    pane.style.top = `${(100 * (r.top - rect.top)) / rect.height}%`;
    pane.style.height = `${(100 * r.height) / rect.height}%`;
    pane.innerHTML = icon(id);
    screen.append(pane);
  }
}
// Keep search cost independent of wallpaper generation and the number
// of off-screen windows. Realize each map only as it scrolls into view.
function previews(root, panel) {
  const models = new WeakMap();
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      miniature(root, models.get(target), target);
    }
  });
  panel.addEventListener("close", () => observer.disconnect());
  function map(s) {
    const screen = el("span", "sp-display");
    models.set(screen, s);
    observer.observe(screen);
    return screen;
  }
  return { map, reset: () => observer.disconnect() };
}
function layer(root, title, missionControl) {
  const panel = el("dialog", "sp-panel");
  panel.setAttribute("aria-label", title);
  root.append(panel);
  panel.onclick = (e) => {
    if (e.target === panel) panel.close();
  };
  panel.onclose = () => panel.remove();
  panel.onkeydown = (e) => {
    if (["Escape", "F3"].includes(e.key) && !e.isComposing) {
      e.preventDefault();
      panel.close();
      if (e.key === "F3") missionControl();
    }
    e.stopPropagation();
  };
  return panel;
}
function cycle(e, items, stride = 1) {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -stride, ArrowDown: stride }[e.key];
  if (!step || !items.length) return;
  const i = items.indexOf(document.activeElement);
  const next = i < 0 ? (step < 0 ? items.length - 1 : 0) : (i + step + items.length) % items.length;
  items[next].focus();
  e.preventDefault();
}
function appSwitcher(panel, s, api) {
  const list = el("div", "sp-apps");
  const order = new Set([...s.order.toReversed(), ...Object.keys(names)]);
  for (const id of order) {
    const b = button("", () => {
      panel.close();
      api.open(id);
    });
    b.innerHTML = icon(id);
    const state = s.windows[id];
    const mark = state?.min ? "Minimized" : state ? "Open" : "";
    b.append(el("b", "", names[id]), el("small", "", id === api.front() ? "Current" : mark));
    list.append(b);
  }
  list.onkeydown = (e) => {
    const columns = getComputedStyle(list).gridTemplateColumns.split(" ").length;
    cycle(e, [...list.children], columns === list.childElementCount ? 1 : columns);
  };
  panel.append(list);
  panel.showModal();
  const previous = [...order].findIndex((id) => id !== api.front() && s.windows[id] && !s.windows[id].min);
  list.children[previous >= 0 ? previous : api.front() ? 1 : 0].focus();
}
function nameBar(panel, s, api) {
  const row = el("div", "sp-title-edit");
  function edit(create) {
    const input = el("input", "");
    input.maxLength = 52;
    input.setAttribute("aria-label", "Space name");
    input.value = create ? `Space ${spaces().filter((x) => x.id === s.id).length + 1}` : s.title;
    const save = button(create ? "Create" : "Rename", () => {
      const title = input.value.trim();
      if (!title) return;
      panel.close();
      if (create) api.go(newSpace(s, title));
      else {
        s.title = title;
        remember(s);
        api.redraw();
      }
    });
    input.oninput = () => {
      save.disabled = !input.value.trim();
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) save.click();
    };
    row.replaceChildren(input, save, button("Cancel", render));
    input.select();
  }
  function render() {
    row.replaceChildren(
      el("strong", "", s.title),
      button("Rename…", () => edit(false)),
      button("+ New Space", () => edit(true), "sp-primary"),
    );
  }
  render();
  return row;
}
function arrangements(panel, api) {
  const group = el("div", "sp-arrange");
  for (const [first, second, ratio] of [
    ["chat", "notes", 0.64],
    ["mail", "chat", 0.58],
    ["projects", "chat", 0.61],
    ["sources", "chat", 0.56],
    ["files", "sources", 0.5],
    ["files", "chat", 0.56],
  ]) {
    const label = `${names[first]} + ${names[second]}`;
    const b = button("", () => {
      panel.close();
      api.arrange(first, second, ratio);
    });
    const map = el("span", "sp-split");
    map.style.setProperty("--first", `${ratio * 100}%`);
    map.innerHTML = icon(first) + icon(second);
    b.append(map, el("span", "", label));
    b.title = api.canTile() ? `Split View · ${label}` : `Open ${label} · not enough room to split`;
    group.append(b);
  }
  return group;
}
function directory(root, panel, s, api) {
  const box = el("div", "sp-pick"),
    input = el("input", ""),
    list = el("div", "sp-matches");
  input.type = "search";
  input.placeholder = "Find a Space or agent…";
  input.setAttribute("aria-label", input.placeholder);
  const maps = previews(root, panel);
  const matches = () => [...list.querySelectorAll("button:enabled")];
  function draw() {
    const query = input.value.trim().toLowerCase();
    const people = api.getPeople();
    maps.reset();
    list.replaceChildren();
    list.scrollTop = 0;
    const choices = spaces().filter((x) => `${x.title} ${people.get(x.id)?.name}`.toLowerCase().includes(query));
    if (choices.length) list.append(shelf(maps, panel, s, api, choices, people));
    const agents = [...people.values()].filter((x) => x.id !== s.id && x.name.toLowerCase().includes(query));
    if (agents.length) list.append(agentList(panel, api, agents));
    if (!list.children.length) list.append(el("p", "", "No matching Spaces or desks."));
  }
  input.oninput = draw;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) matches()[0]?.click();
    if (["ArrowDown", "ArrowUp"].includes(e.key)) cycle(e, matches());
  };
  list.onkeydown = (e) => cycle(e, matches());
  draw();
  box.append(input, list);
  return box;
}
function shelf(maps, panel, s, api, choices, people) {
  const row = el("div", "sp-shelf");
  for (const x of choices) {
    const name = people.get(x.id)?.name;
    const b = button("", () => {
      panel.close();
      if (x !== s) api.go(x);
    });
    b.disabled = !name && x.id !== s.id;
    b.setAttribute("aria-current", String(x === s));
    b.append(maps.map(x), el("b", "", x.title), el("small", "", name ?? "Unavailable"));
    b.title = `${x.title} · ${name ?? "Unavailable"}\n${x.order
      .toReversed()
      .map((id) => names[id])
      .join(", ")}`;
    row.append(b);
  }
  return row;
}
function agentList(panel, api, agents) {
  const group = el("div", "sp-agents");
  const more = button("More…", append);
  let n = 0;
  function append() {
    more.remove();
    for (const a of agents.slice(n, n + 12)) {
      const b = button("", () => {
        panel.close();
        api.visit(a.id);
      });
      b.append(el("b", "", a.name), el("small", "", a.state));
      b.title = `Visit ${a.name} · ${a.id}`;
      if (a.working) b.classList.add("sp-working");
      group.append(b);
    }
    n += 12;
    if (agents.length > n) group.append(more);
  }
  append();
  return group;
}
function controls(panel, s, api) {
  const row = el("div", "sp-layout");
  const restore = button("Previous Layout", () => {
    panel.close();
    api.restoreLayout();
  });
  restore.disabled = !s.previous;
  restore.title = "Switch back without closing any documents";
  row.append(
    restore,
    button("Mission Control · F3", () => {
      panel.close();
      api.missionControl();
    }),
  );
  return row;
}
function manager(root, panel, a, s, api) {
  const main = el("div", "sp-main"),
    title = el("div", "sp-head");
  title.append(
    el("strong", "", `Spaces · ${a.name}`),
    button("Apps · F4", () => {
      panel.close();
      api.switchApps();
    }),
    button("Done", () => panel.close()),
  );
  const pick = directory(root, panel, s, api);
  main.append(
    title,
    pick,
    nameBar(panel, s, api),
    arrangements(panel, api),
    controls(panel, s, api),
    el(
      "small",
      "sp-help",
      "Space contents stay in this open Office. Drop cards on lit Dock icons to cite, read or trace in Threads.",
    ),
  );
  panel.append(main);
  panel.showModal();
  pick.querySelector("input").focus();
}
export function switchboard(root, a, s, api) {
  let panel;
  function show(apps) {
    panel?.close();
    panel?.remove();
    api.dismissMenu();
    api.hideOverview();
    panel = layer(root, apps ? "Switch Apps" : "Spaces & Desks", api.missionControl);
    if (apps) appSwitcher(panel, s, api);
    else manager(root, panel, a, s, api);
  }
  function previous(across) {
    if (across) {
      const x = spaces().find((t) => t !== s && api.getPeople().has(t.id));
      if (x) api.go(x);
    } else {
      const id = s.order.findLast((k) => k !== api.front());
      if (id) api.open(id);
    }
  }
  function keyboard(e) {
    if (e.defaultPrevented || e.isComposing || e.repeat) return;
    if (e.key === "F2" || e.key === "F4") show(e.key === "F4");
    else if (e.ctrlKey && e.code === "Backquote" && !panel?.open) previous(e.shiftKey);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  root.addEventListener("keydown", keyboard, true);
  return {
    previous,
    spaces: () => show(false),
    apps: () => show(true),
    stop() {
      panel?.close();
      panel?.remove();
      root.removeEventListener("keydown", keyboard, true);
    },
  };
}
