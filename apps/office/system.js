import { menuBar } from "./menubar.js";
import "./system.css";
import { names, album, session, landscape, background, remember, resume, publish } from "./workspace.js";
import { button, el, panes, gesture } from "./panes.js";
import { desktop } from "./desktop.js";
import { dock, icon } from "./dock.js";
import { finder, terminal } from "./finder.js";
import { switchboard } from "./spaces.js";
import { courier } from "./handoff.js";
import { daybook } from "./daybook.js";
import { tables } from "./tables.js";
import { threads, revealThread } from "./threads.js";
import { projects } from "./projects.js";
import { mail } from "./mail.js";
import { files, revealFile, revealFiles } from "./files.js";
import { sources, revealSource, revealPair } from "./sources.js";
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
      "Window positions and stock pictures stay with this session. Photos, notes, spreadsheets and plans stay in this open copy of Office.",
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
function icons(root, s, api) {
  const nodes = [];
  for (const [i, [kind, text, action]] of [
    ["disk", "Studio HD", () => api.open("files")],
    ["folder", "Pictures", () => api.open("photos")],
    ["paper", "Notebook", () => api.open("notes")],
    ["folder", "My Bag", api.bag],
    ["mail", "Mail", () => api.open("mail")],
    ["projects", "Projects", () => api.open("projects")],
    ["threads", "Threads", () => api.open("threads")],
    ["tables", "Tables", () => api.open("tables")],
    ["daybook", "Daybook", () => api.open("daybook")],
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
function computer(root, a, options, chat, s) {
  remember(s);
  const wall = el("canvas", "os-wall"),
    shelf = el("div", "os-dock");
  wall.width = 1440;
  wall.height = 810;
  root.classList.toggle("os-still", !!options.getReduced?.());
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
      chat.show(a, s.space);
      return () => chat.show(null);
    }
    if (id === "settings") return preferences(node, s, change, api);
    const app = { projects, threads, tables, daybook, mail, files, finder, sources, terminal, notes, photos, trash }[
      id
    ](node, a, api);
    return typeof app === "function" ? app : app?.destroy;
  }
  function refresh(active) {
    menu.update(active);
    updateDock(s.windows, active);
  }
  const manager = panes(root, s, caption, mount, refresh);
  const api = {
    ...options,
    ...manager,
    space: s.space,
    showCard,
    source: (card) => showCard(card, "sources"),
    compare: (left, right) => {
      if (wall.isConnected) revealPair(a, api, left, right);
    },
    icon,
    album,
    findChat() {
      manager.open("chat");
      chat.root.querySelector(".dk-search")?.click();
    },
    prepareChat(id, draft) {
      if (!wall.isConnected) throw Error("This desk has closed.");
      return options.prepareChat(id, draft);
    },
    reviewFiles(refs) {
      if (!wall.isConnected) throw Error("This desk has closed.");
      return revealFiles(a, api, refs);
    },
    async brief(draft) {
      if (!wall.isConnected) return false;
      manager.open("chat");
      const inserted = await chat.show.brief(a.id, draft);
      return wall.isConnected && inserted;
    },
    review(review) {
      if (!wall.isConnected) throw Error("This desk has closed.");
      manager.open("chat");
      return chat.show.review(a.id, review);
    },
    quote(...args) {
      if (!wall.isConnected) throw Error("This desk has closed.");
      manager.open("chat");
      return chat.show.quote(a.id, ...args);
    },
    setPhoto: (item) => {
      s.photo = item;
      change();
    },
  };
  const targets = new Map([
    ["chat", (card) => api.quote(card)],
    ["threads", (card) => revealThread(api, card.ref)],
    ["sources", (card) => revealSource(a, api, card)],
    [
      "notes",
      (card) => {
        manager.open("notes");
        api.note(card);
      },
    ],
    [
      "files",
      (card) => {
        if (card.ref?.startsWith("file:")) revealFile(a, api, card.ref, card.line);
      },
    ],
  ]);
  async function showCard(card, target) {
    if (!wall.isConnected) return;
    try {
      await targets.get(target)?.(card);
    } catch (error) {
      if (wall.isConnected) api.notice(error.message);
    }
  }
  const board = switchboard(root, a, s, api);
  api.spaces = board.spaces;
  api.switchApps = board.apps;
  api.previous = board.previous;
  const menu = menuBar(root, api, a, s),
    clear = icons(root, s, api),
    updateDock = dock(shelf, manager.open);
  wall.ondblclick = manager.missionControl;
  manager.start();
  // Clicking the glass may select a window or a Dock app. Never replay a
  // synthetic click into a document, composer or host permission surface.
  function point(uv) {
    const x = uv.x * root.clientWidth,
      y = (1 - uv.y) * root.clientHeight;
    const contains = (node) => {
      const r = node.getBoundingClientRect();
      return r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const launch = Array.from(shelf.querySelectorAll("[data-launch]")).find(contains);
    if (launch) return manager.open(launch.dataset.launch);
    const match = s.order.findLast((id) => contains(root.querySelector(`:scope > .os-pane[data-app="${id}"]`)));
    if (match) manager.open(match);
  }
  return {
    point,
    showCard,
    source: api.source,
    reviewFiles: api.reviewFiles,
    open: manager.open,
    snapshot() {
      return capture(root, wall);
    },
    stop() {
      remember(s);
      board.stop();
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
  const transfer = courier(root);
  let active, owner, initial, request;
  function go(next) {
    if (owner.id === next.id) {
      show(owner.agent, next);
      root.focus({ preventScroll: true });
      return;
    }
    request = next;
    try {
      api.visit(next.id);
    } finally {
      request = null;
    }
  }
  function jumpChat(id, seq) {
    if (id !== owner?.id) api.visit(id);
    if (!active || owner.id !== id) return;
    active.open("chat");
    return chat.show.jump(id, seq);
  }
  function prepareChat(id, draft) {
    const moving = id !== owner?.id;
    if (moving) api.visit(id);
    if (!active || owner.id !== id) return false;
    active.open("chat");
    const inserted = chat.show.prepare(id, draft);
    if (!inserted && moving) api.notice("Chat couldn’t add this draft. Return to Mail on the original desk to resume.");
    return inserted;
  }
  const options = { ...api, go, jumpChat, prepareChat, dragCard: transfer.dragCard };
  const chat = {
    root: client,
    show: desktop(client, {
      ...options,
      source: (card) => active?.source(card),
      reviewFiles: (refs) => active?.reviewFiles(refs),
      showCard: (...args) => active?.showCard(...args),
    }),
  };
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
  function show(a, next = request) {
    clearTimeout(initial);
    if (active) {
      transfer.receive(null);
      active.stop();
      active = null;
    }
    if (!a) return;
    owner = { id: a.id, agent: a, generation: 0 };
    active = computer(root, a, options, chat, next?.id === a.id ? next : session(a.id));
    transfer.receive(active.showCard);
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
