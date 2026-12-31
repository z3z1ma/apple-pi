import "./system.css";
import { names, album, session, landscape, background, remember, resume, publish } from "./workspace.js";
import { button, el, panes, gesture } from "./panes.js";
import { desktop } from "./desktop.js";
import { dock, icon } from "./dock.js";
import { finder, terminal } from "./finder.js";
import { photos, notes, trash } from "./shoebox.js";
import { capture } from "./scanline.js";

function preferences(root, s, apply, api) {
  const sheet = el("div", "os-prefs"),
    row = el("div", "os-swatches");
  const heading = el("strong", "", "Desktop picture");
  sheet.append(
    heading,
    row,
    button("Choose from Photos…", () => api.open("photos")),
    button("Restore window positions", api.reset),
    el(
      "p",
      "",
      "Window positions and stock pictures stay with this session. Photos and notes stay in this open copy of Office.",
    ),
  );
  const status = el("p", "");
  status.role = "status";
  const save = button("Save shared layout", async () => {
    save.disabled = true;
    status.textContent = "Saving…";
    try {
      await publish(s);
      status.textContent = "Saved for new sessions.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  sheet.append(
    el("hr", ""),
    el("strong", "", "Shared starting layout"),
    el(
      "p",
      "",
      "Share this desk’s open windows, positions and stock picture with the workspace. Preferences, photos and all window contents are excluded.",
    ),
    save,
    status,
  );
  root.append(sheet);
  for (const [i, name] of ["Alpenglow", "Northern Lights", "Starlight"].entries()) {
    const b = button(name, () => {
      s.variant = i;
      delete s.photo;
      apply();
      check();
    });
    const canvas = el("canvas", "");
    canvas.width = 256;
    canvas.height = 144;
    canvas.getContext("2d").drawImage(landscape(s.id, i, 768), 0, 0, 256, 144);
    b.prepend(canvas);
    row.append(b);
  }
  function check() {
    [...row.children].forEach((b, i) => b.setAttribute("aria-pressed", String(!s.photo && i === s.variant)));
  }
  check();
}
function menuBar(root, api, a, s) {
  const bar = el("div", "os-top"),
    menu = el("div", "os-menu-list"),
    time = button("", () => toggle(time, calendar), "os-time");
  const calendar = () => [[new Date().toLocaleDateString(undefined, { dateStyle: "full" })]];
  const date = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  function tick() {
    time.textContent = date.format(new Date());
  }
  tick();
  const timer = setInterval(tick, 10000);
  let anchor;
  function dismiss() {
    menu.hidden = true;
    anchor?.removeAttribute("aria-expanded");
    anchor = null;
  }
  function toggle(b, choices) {
    const prior = anchor;
    dismiss();
    if (b === prior) return;
    anchor = b;
    b.setAttribute("aria-expanded", "true");
    menu.replaceChildren();
    menu.hidden = false;
    for (const [name, fn] of choices()) {
      if (!name) {
        menu.append(el("hr", ""));
        continue;
      }
      const entry = button(name, () => {
        dismiss();
        fn();
      });
      entry.disabled = !fn;
      menu.append(entry);
    }
    menu.style.left = Math.max(2, Math.min(root.clientWidth - menu.offsetWidth - 2, b.offsetLeft)) + "px";
  }
  function add(text, choices, cls = "") {
    const b = button(text, () => toggle(b, choices), cls);
    bar.append(b);
    return b;
  }
  const run = (id) => [names[id], () => api.open(id)];
  const command = (key, label, active) => [label, active ? () => api[key](active) : null];
  const system = () => [
    [a.name + "’s computer"],
    [],
    run("settings"),
    ["Switch desks…", api.find],
    ["Lean back", api.inspect],
    [],
    ["Leave desk", api.close],
  ];
  const windows = () => {
    const active = api.front();
    return [
      command("Minimize", "Minimize", active),
      command("Zoom", "Zoom", active),
      command("Close", "Close window", active),
      ["Arrange windows", api.reset],
      [],
      ...s.order.map(run),
    ];
  };
  add("π", system, "os-pi").title = "Computer";
  const app = add("Desktop", () => Object.keys(names).map(run), "os-appname");
  add(
    "File",
    () => [run("files"), run("notes"), run("photos"), [], ["Open bag…", api.bag], ["Switch desks…", api.find]],
    "os-extra",
  );
  add(
    "View",
    () => [
      ["Lean back", api.inspect],
      ["Desktop picture…", () => api.open("settings")],
      ["Show desktop", () => s.order.forEach(api.Minimize)],
    ],
    "os-extra",
  );
  add("Window", windows, "os-windows");
  const person = button(a.name, api.find, "os-owner");
  person.title = "Switch desks";
  bar.append(
    el("span", "os-flex"),
    person,
    time,
    button("Lean back", api.inspect, "os-pull"),
    button("← Campus", api.close, "os-exit"),
  );
  root.append(bar, menu);
  dismiss();
  function away(e) {
    if (!bar.contains(e.target) && !menu.contains(e.target)) dismiss();
  }
  root.addEventListener("pointerdown", away, true);
  root.onkeydown = (e) => {
    if (e.key === "Escape" && anchor) {
      dismiss();
      e.stopPropagation();
    }
  };
  return {
    update(id) {
      app.textContent = names[id] ?? "Desktop";
    },
    stop() {
      clearInterval(timer);
      root.removeEventListener("pointerdown", away, true);
      root.onkeydown = null;
    },
  };
}
function icons(root, s, api) {
  const nodes = [];
  for (const [i, [kind, text, action]] of [
    ["disk", "Studio HD", () => api.open("files")],
    ["folder", "Pictures", () => api.open("photos")],
    ["paper", "Notebook", () => api.open("notes")],
    ["folder", "My Bag", api.bag],
  ].entries()) {
    const b = button(
      "",
      () => {
        if (!b.dataset.dragged) action();
      },
      "os-shortcut",
    );
    b.innerHTML = icon(kind);
    b.append(el("span", "", text));
    root.append(b);
    nodes.push(b);
    gesture(b, () => {
      const x = b.offsetLeft,
        y = b.offsetTop;
      return (dx, dy) => {
        s.icons[i] = [(x + dx) / root.clientWidth, (y + dy) / root.clientHeight];
        place();
        remember(s);
      };
    });
  }
  function place() {
    const w = root.clientWidth,
      h = root.clientHeight;
    nodes.forEach((b, i) => {
      const [x, y] = s.icons[i] ?? [1 - 94 / w, (40 + 92 * i) / h];
      b.hidden = h < 150 + i * 92 && !s.icons[i];
      b.style.left = Math.max(0, Math.min(w - 82, x * w)) + "px";
      b.style.top = Math.max(26, Math.min(h - 116, y * h)) + "px";
    });
  }
  const observer = new ResizeObserver(place);
  observer.observe(root);
  place();
  return () => observer.disconnect();
}
function computer(root, a, options, chat) {
  const s = session(a.id),
    wall = el("canvas", "os-wall"),
    shelf = el("div", "os-dock");
  wall.width = 1440;
  wall.height = 810;
  root.append(wall, shelf);
  background(wall, s);
  function change() {
    background(wall, s);
    remember(s);
  }
  const caption = (id) => (id === "chat" ? `${a.name} — Chat` : names[id]);
  function mount(id, node) {
    if (id === "chat") {
      node.append(chat.root);
      chat.show(a);
      return () => chat.show(null);
    }
    if (id === "settings") return preferences(node, s, change, api);
    const app = { files: finder, terminal, notes, photos, trash }[id](node, a, api);
    return typeof app === "function" ? app : app?.destroy;
  }
  function refresh(active) {
    menu.update(active);
    updateDock(s.order, active);
  }
  const manager = panes(root, s, caption, mount, refresh);
  const api = {
    ...options,
    ...manager,
    icon,
    album,
    setPhoto: (item) => {
      s.photo = item;
      change();
    },
  };
  const menu = menuBar(root, api, a, s),
    clear = icons(root, s, api),
    updateDock = dock(shelf, manager.open);
  manager.start();
  // Clicking the glass may select a window or a Dock app. Never replay a
  // synthetic click into a document, composer or host permission surface.
  function point(uv) {
    const x = uv.x * root.clientWidth,
      y = (1 - uv.y) * root.clientHeight;
    const contains = (node) => {
      const r = node.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const apps = Object.keys(names);
    const i = Array.from(shelf.querySelectorAll("button")).findIndex(contains);
    if (i >= 0) return manager.open(apps[i]);
    const match = s.order.findLast((id) => contains(root.querySelector(`[data-app="${id}"]`)));
    if (match) manager.open(match);
  }
  return {
    point,
    open: manager.open,
    snapshot() {
      return capture(root, wall);
    },
    stop() {
      remember(s);
      manager.stop();
      menu.stop();
      clear();
      root.replaceChildren();
    },
  };
}
export function system(root, api) {
  void resume();
  const client = el("div", "os-chat");
  const chat = { root: client, show: desktop(client, api) };
  let active, owner, initial;
  function snapshot() {
    if (!active) return;
    const current = owner;
    const revision = ++current.generation;
    active
      .snapshot()
      .then((image) => {
        if (current.generation === revision) api.paint(current.id, image);
      })
      .catch(() => {
        if (current.generation === revision) api.paint(current.id);
      });
  }
  function show(a) {
    clearTimeout(initial);
    if (active) {
      active.stop();
      active = null;
    }
    if (!a) return;
    owner = { id: a.id, generation: 0 };
    active = computer(root, a, api, chat);
    initial = setTimeout(() => {
      if (root.inert && root.style.opacity !== "1" && !owner.generation) snapshot();
    }, 250);
  }
  return {
    show,
    snapshot,
    use(item) {
      if (item.uv) active.point(item.uv);
      if (item.id === "notes") active.open("notes");
    },
  };
}
