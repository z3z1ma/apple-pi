import { el, button } from "./panes.js";
import { refreshDaybookIcons } from "./dock.js";
import { names } from "./workspace.js";

function month(open) {
  const now = new Date(),
    first = new Date(now.getFullYear(), now.getMonth(), 1),
    last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const title = now.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const page = el("div", "os-calendar"),
    grid = el("div", "");
  for (let day = 0; day < 7; day++) {
    const seed = new Date(2025, 5, 1 + day);
    grid.append(el("b", "", seed.toLocaleDateString(undefined, { weekday: "narrow" })));
  }
  for (let day = 1; day <= last.getDate(); day++) {
    const cell = el("span", "", String(day));
    if (day === 1) cell.style.gridColumnStart = first.getDay() + 1;
    if (day === now.getDate()) cell.setAttribute("aria-current", "date");
    grid.append(cell);
  }
  page.append(el("strong", "", title), grid);
  page.append(button("Open Daybook…", open));
  return page;
}
function commands(api, a, s) {
  const run = (id) => [names[id], () => api.open(id), api.front() === id ? "✓" : ""];
  function windows() {
    const active = api.front();
    const item = (label, fn) => [label, active && (() => fn(active))];
    return [
      item("Minimize", api.Minimize),
      item("Zoom", api.Zoom),
      item("Close Window", api.Close),
      [],
      ...splitCommands(active, api),
      ["Arrange Windows…", api.spaces],
      ["Previous Layout", s.previous && api.restoreLayout],
      ["Restore Positions", api.reset],
      [],
      ...s.order.map(run),
    ];
  }
  const overview = ["Mission Control", api.missionControl, "F3"];
  const switchDesk = ["Switch Spaces & Desks…", api.spaces, "F2"];
  const switchApps = ["Switch Apps…", api.switchApps, "F4"];
  return {
    system: () => [
      [a.name + "’s computer"],
      [],
      run("settings"),
      ["Search Campus…", api.search],
      switchDesk,
      ["Previous Space", () => api.previous(true), "⌃⇧`"],
      [],
      overview,
      ["Lean Back", api.inspect],
      ["Leave Desk", api.close, "Esc"],
    ],
    apps: () => [switchApps, ["Previous App", () => api.previous(false), "⌃`"], [], ...Object.keys(names).map(run)],
    file: () => [
      run("projects"),
      run("threads"),
      run("tables"),
      run("daybook"),
      run("mail"),
      run("files"),
      run("sources"),
      run("notes"),
      run("photos"),
      [],
      ["Find in Chat…", api.findChat],
      ["Open Bag…", api.bag],
      switchDesk,
    ],
    view: () => [
      switchDesk,
      overview,
      switchApps,
      [api.front() ? "Show Desktop" : "Bring All to Front", api.showDesktop],
      ["Desktop Picture…", () => api.open("settings")],
      [],
      ["Lean Back", api.inspect],
    ],
    windows,
  };
}
function splitCommands(active, api) {
  if (api.paired(active))
    return [
      ["Swap Sides", api.swap],
      ["Leave Split View", () => api.tile(active)],
    ];
  return [["Split View…", active && api.canTile() ? () => api.tile(active) : null]];
}
function symbol(text, path, fn, cls) {
  const b = button("", fn, cls);
  b.title = text;
  b.setAttribute("aria-label", text);
  b.innerHTML = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" d="${path}"/></svg>`;
  return b;
}
function strip(root, bar, menu) {
  const anchors = new Map();
  let anchor;
  function dismiss() {
    menu.hidden = true;
    anchor?.setAttribute("aria-expanded", "false");
    anchor = null;
  }
  function populate(items) {
    for (const [text, fn, hint] of items) {
      if (!text) {
        menu.append(el("hr", ""));
        continue;
      }
      const entry = button(text, () => {
        dismiss();
        fn();
      });
      entry.role = "menuitem";
      if (hint) entry.append(el("span", "", hint));
      entry.disabled = !fn;
      menu.append(entry);
    }
  }
  function show(b) {
    dismiss();
    anchor = b;
    b.setAttribute("aria-expanded", "true");
    menu.replaceChildren();
    menu.hidden = false;
    const items = anchors.get(b)();
    if (Array.isArray(items)) populate(items);
    else menu.append(items);
    menu.style.left = Math.max(2, Math.min(root.clientWidth - menu.offsetWidth - 2, b.offsetLeft)) + "px";
  }
  function add(text, choices, cls = "") {
    const b = button(
      text,
      (e) => {
        if (b === anchor) return dismiss();
        show(b);
        if (!e.detail) menu.querySelector("button:enabled")?.focus();
      },
      cls,
    );
    anchors.set(b, choices);
    b.setAttribute("aria-haspopup", "menu");
    b.setAttribute("aria-expanded", "false");
    b.onpointerenter = (e) => {
      if (anchor && anchor !== b && e.pointerType === "mouse") {
        show(b);
        b.focus();
      }
    };
    bar.append(b);
    return b;
  }
  function away(e) {
    if (!anchors.has(e.target) && !menu.contains(e.target)) dismiss();
  }
  function advance(key, choices, current) {
    const step = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
    const index = choices.indexOf(current);
    if (index < 0) return choices.at(step < 0 ? -1 : 0);
    return choices[(index + step + choices.length) % choices.length];
  }
  function navigate(e) {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const list = [...anchors.keys()].filter((b) => b.offsetWidth);
      const next = advance(e.key, list, anchor ?? e.target);
      if (anchor) show(next);
      next.focus();
    } else {
      if (!anchor) show(e.target);
      const list = [...menu.querySelectorAll("button:enabled")];
      advance(e.key, list, e.target)?.focus();
    }
  }
  function key(e) {
    if (anchor && e.key === "Escape") {
      anchor.focus();
      dismiss();
    } else if (e.key.startsWith("Arrow") && (anchor || anchors.has(e.target))) navigate(e);
    else {
      if (e.key === "Tab" || e.key === "F3") dismiss();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  dismiss();
  root.addEventListener("pointerdown", away, true);
  root.addEventListener("keydown", key);
  function stop() {
    root.removeEventListener("pointerdown", away, true);
    root.removeEventListener("keydown", key);
  }
  return { add, stop, dismiss };
}
export function menuBar(root, api, a, s) {
  const bar = el("div", "os-top"),
    menu = el("div", "os-menu-list");
  menu.role = "menu";
  root.append(bar, menu);
  const { add, stop, dismiss } = strip(root, bar, menu);
  api.dismissMenu = dismiss;
  const choices = commands(api, a, s);
  add("π", choices.system, "os-pi").title = "Computer";
  const app = add("Desktop", choices.apps, "os-appname");
  add("File", choices.file, "os-extra");
  add("View", choices.view, "os-extra");
  add("Window", choices.windows, "os-windows");
  const spaces = button("Spaces", api.spaces, "os-spaces");
  spaces.title = "Switch Spaces & Desks · F2";
  bar.append(spaces);
  const person = button(a.name, api.spaces, "os-owner");
  person.title = "Switch desks";
  const all = symbol(
    "Mission Control",
    "M2 4H11V10H2Z M14 4H18V10H14Z M2 13H7V17H2Z M10 13H18V17H10Z",
    api.missionControl,
    "os-all",
  );
  all.title += " · F3";
  const search = symbol(
    "Search Campus",
    "M12.6 12.6L18 18 M14.5 8.5A6 6 0 1 1 2.5 8.5A6 6 0 1 1 14.5 8.5",
    api.search,
    "os-search",
  );
  bar.append(el("span", "os-flex"), person, all, search);
  const time = add(
    "",
    () =>
      month(() => {
        dismiss();
        api.open("daybook");
      }),
    "os-time",
  );
  const date = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  function tick() {
    time.textContent = date.format(new Date());
    refreshDaybookIcons(root);
  }
  tick();
  const timer = setInterval(tick, 10000);
  bar.append(button("Lean back", api.inspect, "os-pull"), button("← Campus", api.close, "os-exit"));
  return {
    update(id) {
      app.textContent = names[id] ?? "Desktop";
      spaces.setAttribute("aria-label", `Spaces · ${s.title}`);
      spaces.textContent = s.title === "Desktop" ? "Spaces" : s.title;
      spaces.title = `${s.title} · Switch Spaces & Desks · F2`;
    },
    stop() {
      clearInterval(timer);
      stop();
    },
  };
}
