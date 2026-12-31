import "./board.css";
import { cork, wall, inks } from "./board-art.js";

const query = `SELECT t.id,title,status,dir,description_revision,blocked_reason,parent_id,created_at,
 (SELECT name FROM trajectories WHERE id=t.created_by) creator,
 (SELECT json_group_array(json_object('id',a.id,'name',a.name)) FROM participation p JOIN trajectories a ON p.trajectory_id=a.id WHERE p.task_id=t.id AND p.left_at IS NULL) people
 FROM tasks t WHERE (t.status!='closed' OR ? OR t.id=?) AND t.id < ? ORDER BY t.id DESC LIMIT 64`;

async function tasks(archive, selected) {
  const rows = [];
  for (;;) {
    const page = await window.applePi.sql(query, [
      Number(archive),
      selected,
      rows.at(-1)?.id ?? Number.MAX_SAFE_INTEGER,
    ]);
    rows.push(...page.map((t) => ({ ...t, participants: JSON.parse(t.people) })));
    if (page.length < 64) return rows;
  }
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function action(label, fn, cls = "") {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = fn;
  return b;
}
function mark(t) {
  return el("span", "pb-stamp", `${t.status}   ·   #${t.id}`);
}
function card(t, open) {
  const b = action("", () => open(t), "pb-note");
  b.dataset.id = t.id;
  b.dataset.status = t.status;
  b.style.setProperty("--ink", inks[t.status]);
  b.append(
    mark(t),
    el("strong", "", t.title),
    el("span", "pb-names", t.participants.map((p) => p.name).join("  ·  ") || "No current participants"),
  );
  return b;
}
async function brief(n, t, options) {
  if (!t.description_revision) {
    n.textContent = "No brief on file.";
    return;
  }
  try {
    const path = `${t.dir}/task.md`;
    const file = await window.applePi.api.file({ path });
    if (!file.ok) throw new Error("Unavailable");
    const text = await file.text(),
      revision = file.headers.get("X-Revision");
    n.textContent = text || "Empty brief.";
    if (!revision || !text) return;
    const card = {
      ...taskPaper(t),
      kind: "brief",
      ref: `file:${path}@${revision}`,
      title: `Brief · ${t.title}`,
      subtitle: `Task #${t.id} · ${revision.slice(0, 15)}`,
      body: text.length > 8000 ? text.slice(0, 8000) + "\n… Open source for full brief." : text,
    };
    const tools = el("div", "pb-tools");
    tools.append(carryPaper(card, options, "Carry brief"), el("code", "", revision.slice(0, 15)));
    n.prepend(tools);
  } catch {
    n.textContent = "Could not read task.md.";
    n.append(action("Retry", () => brief(n, t, options)));
  }
}
function taskPaper(t) {
  return {
    ref: `task:${t.id}`,
    kind: "task",
    title: t.title,
    subtitle: `#${t.id} · ${t.status}`,
    agents: t.participants.map((p) => p.id),
    body: [t.blocked_reason, t.participants.map((p) => p.name).join(" · "), t.creator && `Created by ${t.creator}`]
      .filter(Boolean)
      .join("\n"),
  };
}
function carryPaper(card, options, label) {
  const take = action(
    "",
    () => {
      options.carry(card);
      paint();
    },
    "pb-take",
  );
  function paint() {
    const held = options.getBag().some((c) => c.ref === card.ref);
    take.textContent = held ? "In bag" : label;
    take.setAttribute("aria-pressed", String(held));
    take.title = held ? "Remove from bag" : "Take a copy across campus";
  }
  paint();
  return take;
}
function letter(dialog, t, options, prior) {
  const sheet = el("article", "pb-page");
  sheet.style.setProperty("--ink", inks[t.status]);
  const back = action("← Board", () => dialog.close());
  const head = el("div", "pb-tools");
  head.append(
    back,
    mark(t),
    carryPaper(taskPaper(t), options, "Carry task"),
    action("Bag", () => {
      dialog.close();
      options.bag();
    }),
  );
  sheet.append(head, el("h2", "", t.title));
  if (t.blocked_reason) sheet.append(el("p", "pb-block", t.blocked_reason));
  const meta = [t.creator, new Date(t.created_at).toLocaleDateString(), t.parent_id && `Parent #${t.parent_id}`];
  sheet.append(el("div", "pb-meta", meta.filter(Boolean).join("   /   ")));
  const visitors = el("div", "pb-visitors");
  visitors.append(el("b", "", t.participants.length ? "Visit a desk" : "No current participants"));
  for (const p of t.participants) {
    const b = action(`${p.name} ↗`, () => {
      dialog.close();
      options.visit(p.id);
    });
    b.dataset.person = p.id;
    visitors.append(b);
  }
  const unchanged = prior?.id === t.id && prior.description_revision === t.description_revision;
  const body = unchanged ? dialog.querySelector(".pb-body") : el("div", "pb-body", "Reading brief…");
  sheet.append(
    visitors,
    body,
    action("Open task in Apple Pi ↗", () => window.applePi.open(`task:${t.id}`)),
  );
  dialog.replaceChildren(sheet);
  if (!unchanged) void brief(body, t, options);
}

function details(root, options) {
  const dialog = el("dialog", "pb-letter");
  dialog.setAttribute("aria-label", "Task details");
  root.append(dialog);
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  dialog.onkeydown = (e) => {
    if (e.key === "Escape") e.stopPropagation();
  };
  let selected;
  dialog.onclose = () => {
    if (root.hidden || dialog.open) return;
    const origin = root.querySelector(`[data-id="${selected.id}"]`);
    if (origin) origin.focus({ preventScroll: true });
    else root.querySelector("input").focus();
  };
  function open(t) {
    const before = dialog.open ? dialog.scrollTop : 0;
    const who = document.activeElement?.dataset.person;
    letter(dialog, t, options, dialog.open ? selected : null);
    selected = t;
    if (!dialog.open) dialog.showModal();
    const target = Array.from(dialog.querySelectorAll("button")).find((b) => b.dataset.person === who);
    (target || dialog.querySelector("button")).focus({ preventScroll: true });
    dialog.scrollTop = before;
  }
  function refresh(rows) {
    if (!dialog.open) return;
    const current = rows.find((t) => t.id === selected.id);
    if (!current) dialog.close();
    else if (JSON.stringify(current) !== JSON.stringify(selected)) open(current);
  }
  return { open, refresh, dialog, current: () => (dialog.open ? selected.id : null) };
}

function controls(root, { close, find, explore }, change) {
  const head = el("header", "pb-head");
  const search = el("input", "");
  search.type = "search";
  search.placeholder = "Task, # or participant";
  search.setAttribute("aria-label", search.placeholder);
  const filter = el("select", "");
  filter.setAttribute("aria-label", "Task status");
  for (const label of ["Open", "Ready", "Blocked", "Draft", "Closed"])
    filter.add(new Option(label, label.toLowerCase()));
  head.append(
    el("h1", "", "Project board"),
    search,
    filter,
    action("Whiteboard", () => explore("chalk")),
    action("People", () => find()),
    action("← Campus", () => close()),
  );
  const grid = el("div", "pb-grid");
  const msg = el("div", "pb-msg", "Reading tasks…");
  msg.setAttribute("role", "status");
  root.append(head, msg, grid);
  search.oninput = filter.onchange = change;
  return { grid, msg, search, filter };
}
function matches(t, status, term) {
  if (status === "open" ? t.status === "closed" : status !== t.status) return false;
  return [t.title, `#${t.id}`, ...t.participants.map((p) => p.name)].some((s) => s.toLowerCase().includes(term));
}

function showNotes(grid, hits, open) {
  const focused = document.activeElement?.dataset.id;
  const offset = grid.scrollTop;
  const start = grid.getBoundingClientRect().top;
  const anchor = offset > 0 && Array.from(grid.children).find((n) => n.getBoundingClientRect().bottom > start);
  const y = anchor && anchor.getBoundingClientRect().top;
  grid.replaceChildren(...hits.map((t) => card(t, open)));
  grid.scrollTop = offset;
  if (anchor) {
    const after = grid.querySelector(`[data-id="${anchor.dataset.id}"]`);
    if (after) grid.scrollTop += after.getBoundingClientRect().top - y;
  }
  if (focused) grid.querySelector(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
}

export function board(root, options) {
  const { paint } = options;
  root.classList.add("pinboard");
  const tile = cork();
  root.style.setProperty("--cork", `url(${tile.toDataURL()})`);
  let rows,
    visible = false,
    archive = false,
    busy = false,
    dirty = false,
    timer,
    failed = false,
    painted;
  const { grid, msg, search, filter } = controls(root, options, () => {
    grid.scrollTop = 0;
    if (filter.value === "closed" && !archive) void read();
    draw();
  });
  const detail = details(root, options);
  function draw() {
    const waiting = !rows || (filter.value === "closed" && !archive);
    const term = search.value.trim().toLowerCase();
    const hits = (rows || []).filter((t) => matches(t, filter.value, term));
    showNotes(grid, hits, detail.open);
    msg.textContent = waiting
      ? "Reading tasks…"
      : hits.length
        ? ""
        : term
          ? "No matching tasks."
          : `No ${filter.value} tasks.`;
    if (failed)
      msg.replaceChildren(
        rows ? "Update failed. Showing last read. " : "Could not read tasks. ",
        action("Retry", read),
      );
  }
  function repaint() {
    const active = (rows || []).filter((t) => t.status !== "closed");
    const label = failed ? "READ FAILED" : rows ? `${active.length} OPEN` : "READING…";
    const key = JSON.stringify([active.slice(0, 6), label]);
    if (key !== painted) {
      paint(wall(tile, active, label));
      painted = key;
    }
  }
  function schedule() {
    if (!timer)
      timer = setTimeout(
        () => {
          timer = null;
          void read();
        },
        visible ? 1200 : 12000,
      );
  }
  async function read() {
    if (busy) {
      dirty = true;
      return;
    }
    busy = true;
    const all = visible && filter.value === "closed";
    try {
      const next = await tasks(all, detail.current());
      const changed = failed || archive !== all || JSON.stringify(next) !== JSON.stringify(rows);
      failed = false;
      archive = all;
      rows = next;
      if (changed && visible) {
        draw();
        detail.refresh(rows);
      }
    } catch {
      failed = true;
      if (visible) draw();
    } finally {
      busy = false;
      if (dirty) {
        dirty = false;
        schedule();
      }
    }
    repaint();
  }
  repaint();
  void read();
  window.applePi?.onChange?.(schedule);
  return (show) => {
    visible = show;
    if (!show) {
      detail.dialog.close();
      return;
    }
    draw();
    if (!matchMedia("(pointer: coarse)").matches) search.focus();
    void read();
  };
}
