import "./finder.css";

const pi = window.applePi;
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function button(title, click, text = title) {
  const b = el("button", "", text);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.onclick = click;
  return b;
}
const date = (t) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const clip = (s, n = 8000) => (s.length > n ? s.slice(0, n) + "\n… (excerpt)" : s);
const profile = (id) =>
  pi.sql("SELECT cwd,state,created_at,model FROM trajectories WHERE id=?", [id]).then((rows) => rows[0]);
const places = {
  project: ["Project", "disk"],
  apps: ["Applications", "app"],
  tasks: ["Tasks", "folder"],
  documents: ["Documents", "folder"],
  notes: ["Observations", "notes"],
  reports: ["Reports", "paper"],
  bag: ["Carried", "folder"],
};
const sources = {
  tasks: `SELECT 'task:'||id ref, title, status info, created_at stamp, coalesce(blocked_reason,'') || char(10) || dir body FROM tasks WHERE created_by=?1 OR id IN (SELECT task_id FROM participation WHERE trajectory_id=?1) ORDER BY id DESC LIMIT 80`,
  documents: `SELECT to_ref ref,to_key title,relation info,created_at stamp,from_ref||char(10)||coalesce(note,'') body FROM links WHERE id IN (SELECT max(id) FROM links WHERE to_kind='file' AND author_id=? GROUP BY to_ref) ORDER BY id DESC LIMIT 80`,
  notes: `SELECT 'observation:'||id ref,coalesce(subject,substr(body,1,70)) title,'Observation' info,created_at stamp,substr(body,1,8001) body FROM observations WHERE author_id=? ORDER BY id DESC LIMIT 80`,
  reports: `SELECT 'run:'||run_id ref, 'Run '||run_id title,outcome info,ended_at stamp,substr(body||CASE WHEN result!='null' THEN char(10)||result ELSE '' END,1,8001) body FROM work_returns WHERE trajectory_id=? AND (length(trim(body)) OR result!='null') ORDER BY run_id DESC LIMIT 80`,
  apps: `SELECT 'view:'||path ref,name title,'Workspace app' info,found_at stamp,path body,owner_id FROM extension_files WHERE kind='view' AND state='live' ORDER BY owner_id=? DESC,name LIMIT 80`,
};
const kinds = { tasks: "board", documents: "artifacts", notes: "observations", reports: "work", apps: "apps" };
const empty = {
  tasks: "No tasks created or joined.",
  documents: "No files linked by this agent. Browse Project for working files.",
  notes: "No observations recorded.",
  reports: "No work returns with text.",
  bag: "Carry an item to keep it here.",
};
async function contents(a, api, where) {
  const { key, path = "", offset = 0 } = where;
  if (!key)
    return Object.entries(places).map(([id, [title, icon]]) => ({ title, icon, folder: { key: id }, info: "Folder" }));
  if (key === "bag") return api.getBag().map((card) => ({ title: card.title, info: card.kind, icon: "paper", card }));
  if (key === "project") {
    const root = where.root ?? (await profile(a.id)).cwd;
    const { entries, total } = await pi.api.codebaseEntries({ root, path, offset, count: 200 });
    const items = entries.map((r) => ({
      title: r.name,
      info: r.dir ? "Folder" : r.name.includes(".") ? r.name.split(".").pop().toUpperCase() + " file" : "File",
      icon: r.dir ? "folder" : "paper",
      folder: r.dir ? { key, path: r.path, root } : null,
      file: r.dir ? null : { root, path: r.path },
    }));
    if (offset + items.length < total)
      items.push({
        title: "Next 200 →",
        icon: "folder",
        folder: { key, root, path, offset: offset + items.length },
        info: `${total} items`,
      });
    return items;
  }
  const rows = await pi.sql(sources[key], [a.id]);
  const items = rows.map((r) => {
    const title =
      key === "documents"
        ? r.title.split("/").at(-1)
        : key === "apps"
          ? r.title.replace(/\.(html|json)$/i, "")
          : r.title.split("\n")[0];
    const card = {
      title: title || r.ref,
      ref: r.ref,
      subtitle: `${r.info} · ${date(r.stamp)}`,
      body: clip(r.body || ""),
      kind: kinds[key],
      agents: key === "apps" ? [r.owner_id].filter((id) => id && id !== "workspace") : [a.id],
    };
    return { title: card.title, card, icon: key === "apps" ? "app" : "paper", info: r.info };
  });
  if (key === "apps")
    items.unshift(
      ...["chat", "terminal", "sources", "notes", "photos", "settings"].map((app) => ({
        title: app[0].toUpperCase() + app.slice(1),
        app,
        icon: app,
        info: "Desktop app",
      })),
    );
  return items;
}
const glyphs = {
  back: "M11 3L4 8l7 5z",
  forward: "M5 3l7 5-7 5z",
  up: "M2 8l6-6 6 6h-4v6H6V8z",
  icons: "M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z",
  list: "M1 2h3v2H1zm5 0h9v2H6zM1 7h3v2H1zm5 0h9v2H6zM1 12h3v2H1zm5 0h9v2H6z",
  refresh: "M13 5V1l-1.8 1.8A6 6 0 1 0 14 9h-2a4 4 0 1 1-2.2-4.6L8 6h5z",
};
export function finder(root, a, api) {
  const win = el("div", "fd-window"),
    bar = el("div", "fd-bar"),
    side = el("div", "fd-side"),
    pane = el("div", "fd-pane"),
    status = el("div", "fd-foot"),
    search = el("input"),
    trail = el("div", "fd-trail");
  win.append(bar, side, trail, pane, status);
  root.replaceChildren(win);
  let seq = 0,
    index = 0,
    list = false,
    items = null;
  const history = [{}];
  function navigate(to) {
    history[index].scroll = pane.scrollTop;
    history.splice(++index, Infinity, to);
    void render();
  }
  function move(delta) {
    history[index].scroll = pane.scrollTop;
    index += delta;
    void render();
  }
  function tool(name, title, fn) {
    const b = button(title, fn);
    b.innerHTML = `<svg viewBox="0 0 16 16"><path d="${glyphs[name]}"/></svg>`;
    return b;
  }
  function group(...kids) {
    const g = el("div", "fd-group");
    g.append(...kids);
    bar.append(g);
  }
  const back = tool("back", "Back", () => move(-1)),
    next = tool("forward", "Forward", () => move(1)),
    up = tool("up", "Enclosing folder", () => navigate(parent(history[index])));
  const icons = tool("icons", "Icon view", () => mode(false)),
    rows = tool("list", "List view", () => mode(true));
  function mode(value) {
    list = value;
    icons.setAttribute("aria-pressed", !list);
    rows.setAttribute("aria-pressed", list);
    draw();
  }
  group(back, next, up);
  group(icons, rows);
  group(tool("refresh", "Reload", render));
  search.type = "search";
  search.placeholder = "Search";
  search.setAttribute("aria-label", "Search this folder");
  search.oninput = () => {
    history[index].query = search.value;
    draw();
  };
  const field = el("label", "fd-search");
  field.append(search);
  bar.append(field);
  const links = new Map();
  function shortcut(key, label, icon) {
    const b = button(label, () => navigate({ key }), "");
    b.innerHTML = api.icon(icon);
    b.append(el("span", "", label));
    side.append(b);
    links.set(key, b);
  }
  side.append(el("strong", "", "Devices"));
  shortcut("project", ...places.project);
  side.append(el("strong", "", "Places"));
  shortcut(undefined, a.name, "files");
  for (const key of Object.keys(places).slice(1)) shortcut(key, ...places[key]);
  function parent(w) {
    if (w.item) return w.from;
    if (w.path) return { key: w.key, root: w.root, path: w.path.split("/").slice(0, -1).join("/") };
    return {};
  }
  function crumbs(w) {
    trail.replaceChildren();
    const path = [];
    for (let p = w; p; p = p.key ? parent(p) : null) {
      const dest = p;
      path.unshift(
        button(p.item?.title || p.path?.split("/").at(-1) || places[p.key]?.[0] || a.name, () => navigate({ ...dest })),
      );
    }
    trail.append(...path);
    trail.scrollLeft = trail.scrollWidth;
  }
  function itemCount(n, q, key) {
    const capped = sources[key] && items.length >= (key === "apps" ? 85 : 80);
    return `${n} item${n === 1 ? "" : "s"}${q ? " found" : ""}${capped ? " · limited to 80 records" : ""}`;
  }
  function draw() {
    if (!items) return;
    pane.className = "fd-pane " + (list ? "fd-list" : "fd-grid");
    pane.replaceChildren();
    const q = search.value.toLowerCase();
    const visible = items.filter((i) => i.title.toLowerCase().includes(q));
    for (const item of visible) {
      const b = button(
        item.title,
        () => {
          if (item.app) return api.open(item.app);
          if (item.folder) return navigate(item.folder);
          const from = history[index];
          navigate({ key: from.key, item, from });
        },
        "",
      );
      b.innerHTML = api.icon(item.icon);
      b.append(el("span", "", item.title), el("small", "", item.info));
      pane.append(b);
    }
    const key = history[index].key;
    if (!visible.length)
      pane.append(el("div", "fd-msg", q ? "No matching names." : empty[key] || "This folder is empty."));
    status.textContent = itemCount(visible.length, q, key);
  }
  function preview(card) {
    const tools = el("div", "fd-tools");
    const carry = button("", () => {
      api.carry(card);
      sync();
    });
    function sync() {
      carry.textContent = api.getBag().some((c) => c.ref === card.ref) ? "Put Away" : "Carry";
      carry.setAttribute("aria-label", carry.textContent);
    }
    sync();
    tools.append(carry);
    if (!card.local)
      tools.append(
        button(card.kind === "apps" ? "Launch App ↗" : "Open Source ↗", async () => {
          try {
            await pi.open(card.ref);
          } catch {
            status.textContent = "Source unavailable";
          }
        }),
      );
    pane.replaceChildren(
      tools,
      el("h3", "", card.title),
      el("div", "fd-sub", card.subtitle),
      el("pre", "", card.body),
      el("code", "", card.ref),
    );
    status.textContent = "Read only";
  }
  async function readCard(item) {
    let card = item.card;
    if (item.file) {
      const { path, root } = item.file;
      const { text, revision } = await pi.api.codebaseFile({ path, root });

      card = {
        title: item.title,
        kind: "artifacts",
        ref: `file:${root.replace(/\/$/, "")}/${path}@${revision}`,
        subtitle: path,
        body: clip(text, 32000),
        agents: [],
      };
    }
    return card;
  }
  function setup(w) {
    items = null;
    back.disabled = !index;
    next.disabled = index === history.length - 1;
    up.disabled = !w.key;
    icons.disabled = rows.disabled = search.disabled = !!w.item;
    search.value = w.query || "";
    for (const [key, b] of links) b.setAttribute("aria-current", key === w.key);
    crumbs(w);
    pane.className = "fd-pane";
    pane.replaceChildren();
    status.textContent = "Reading…";
  }
  async function render() {
    const token = ++seq,
      w = history[index];
    setup(w);
    try {
      if (w.item) {
        const card = await readCard(w.item);
        if (token !== seq) return;
        preview(card);
      } else {
        const result = await contents(a, api, w);
        if (token !== seq) return;
        items = result;
        draw();
      }
      pane.scrollTop = w.scroll || 0;
    } catch (err) {
      if (token !== seq) return;
      pane.append(
        el(
          "div",
          "fd-msg",
          `${w.item ? "No text preview" : "Could not read folder"}. ${pi ? err.message : "Outside Apple Pi"}`,
        ),
        button("Try Again", render),
      );
      status.textContent = "Unavailable";
    }
  }
  mode(false);
  void render();
  return () => {
    seq++;
    win.remove();
  };
}

// A transcript viewer. Only the inputs to the directory reader and SQL
// bindings vary. No command text, past or present, goes to a shell.
const help = `jobs [n]       recent shell activity without command text
history [n]    last n calls (1–80); click to inspect
show ID        command, timing and result status
status         agent state and project
pwd  ls [dir]  browse project files
cd [dir]       change folder (.. goes up)
cat FILE       read text (first 16k characters)
clear          clear this display
↑ ↓            recall viewer commands`;
function resolve(cwd, arg) {
  const parts = arg.startsWith("/") || arg.startsWith("~/") || arg === "~" ? [] : cwd.split("/").filter(Boolean);
  for (const part of arg.replace(/^~(\/|$)/, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
const calls = `SELECT id,queued_at,started_at,ended_at,state,exit_code,substr(command,1,16001) command FROM commands WHERE trajectory_id=?`;
function outcome(c) {
  return c.exit_code == null ? c.state : `exit ${c.exit_code}`;
}
function details(c) {
  return `#${c.id}  ${outcome(c)}\nQueued   ${date(c.queued_at)}\nStarted  ${c.started_at ? date(c.started_at) : "—"}\nEnded    ${c.ended_at ? date(c.ended_at) : "—"}\n${clip(c.command, 16000)}`;
}
export function terminal(root, a, _api) {
  const win = el("div", "fd-term"),
    log = el("div", "fd-log"),
    prompt = el("div", "fd-prompt"),
    label = el("span"),
    input = el("input");
  input.setAttribute("aria-label", "Read-only command viewer. Type help for commands");
  input.spellcheck = false;
  input.autocomplete = "off";
  input.autocapitalize = "none";
  input.maxLength = 1024;
  prompt.append(label, input);
  win.append(log, prompt);
  root.replaceChildren(win);
  let cwd = "",
    cursor = 0,
    draft = "",
    busy = false,
    closed = false;
  const recall = [];
  function print(text, cls) {
    const line = el("div", cls, text);
    log.append(line);
    while (log.childElementCount > 300) log.firstChild.remove();
    return line;
  }
  function bottom() {
    win.scrollTop = win.scrollHeight;
  }
  function inspect(c) {
    const b = button(
      `Inspect #${c.id}`,
      () => {
        if (!busy) void submit(`show ${c.id}`);
      },
      "",
    );
    b.append(
      el("span", "fd-id", `${c.id}  `),
      el("span", c.exit_code === 0 ? "fd-ok" : "fd-result", outcome(c).padEnd(10)),
      el(
        "span",
        "fd-script",
        c.command == null
          ? `${date(c.queued_at)}  ${c.background ? "background" : "foreground"}`
          : c.command.trim().split("\n")[0] || "…",
      ),
    );
    log.append(b);
    while (log.childElementCount > 300) log.firstChild.remove();
  }
  async function history(cmd, arg) {
    if (arg && !/^([1-9]|[1-7]\d|80)$/.test(arg)) return print("usage: history [1–80]", "fd-result");
    const rows = await pi.sql(
      `SELECT id,state,exit_code,queued_at,background,${cmd === "jobs" ? "NULL" : "substr(command,1,200)"} command FROM commands WHERE trajectory_id=? ORDER BY id DESC LIMIT ?`,
      [a.id, Number(arg || 8)],
    );
    if (!rows.length) return print("No shell calls recorded for this agent.");
    for (const row of rows.reverse()) inspect(row);
  }
  async function show(arg) {
    if (!/^\d+$/.test(arg)) return print("usage: show ID", "fd-result");
    const [row] = await pi.sql(calls + " AND id=?", [a.id, Number(arg)]);
    return print(row ? details(row) : "No such command for this agent.");
  }
  async function browse(cmd, arg) {
    if (!arg && cmd === "cat") return print("usage: cat FILE", "fd-result");
    const path = resolve(cwd, cmd === "cd" && !arg ? "~" : arg),
      root = (await profile(a.id)).cwd;
    if (cmd === "cat") return print(clip((await pi.api.codebaseFile({ root, path })).text, 16000));
    const { entries, total } = await pi.api.codebaseEntries({ root, path, count: cmd === "cd" ? 1 : 500 });
    if (cmd === "cd") {
      cwd = path;
      return;
    }
    display(entries, total);
  }
  function display(entries, total) {
    const list = print("");
    for (const item of entries)
      list.append(el("span", item.dir ? "fd-dir" : "", item.name + (item.dir ? "/" : "") + "  "));
    if (!total) print("(empty)");
    else if (total > entries.length) print(`Showing ${entries.length} of ${total}.`);
  }
  async function status() {
    const r = await profile(a.id);
    return print(
      `${a.name}  ${r.state}  ${r.model || "default model"}\nCreated ${date(r.created_at)}\nProject: ${r.cwd}`,
    );
  }

  function read(cmd, arg) {
    if (["ls", "cd", "cat"].includes(cmd)) return browse(cmd, arg);
    if (["jobs", "history"].includes(cmd)) return history(cmd, arg);
    switch (cmd) {
      case "help":
        return print(help);
      case "clear":
        return log.replaceChildren();
      case "whoami":
        return print(a.name);
      case "pwd":
        return print("/" + cwd + "  (project)");
      case "status":
        return status();
      case "show":
        return show(arg);
      default:
        return print(`${cmd}: not available. Read-only viewer; type help.`, "fd-result");
    }
  }
  const promptText = () => `${a.name}:${cwd ? cwd.split("/").pop() : "~"} $ `;
  async function submit(value) {
    if (busy) return;
    busy = true;
    input.readOnly = true;
    const text = value.trim();
    print(promptText() + text, "fd-echo");
    input.value = "";
    if (text && text !== recall.at(-1)) {
      recall.push(text);
      if (recall.length > 100) recall.shift();
    }
    cursor = recall.length;
    draft = "";
    label.textContent = "Reading…";
    bottom();
    try {
      if (text) {
        const cmd = text.split(/\s/, 1)[0];
        await read(
          cmd,
          text
            .slice(cmd.length)
            .trim()
            .replace(/^(['"])(.*)\1$/, "$2"),
        );
      }
    } catch (err) {
      print(pi ? `Read failed: ${err.message}` : "Outside Apple Pi · no records available.", "fd-result");
    }
    if (closed) return;
    label.textContent = promptText();
    busy = false;
    input.readOnly = false;

    bottom();
  }
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void submit(input.value);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      if (cursor === recall.length) draft = input.value;
      cursor = Math.min(recall.length, Math.max(0, cursor + (e.key === "ArrowUp" ? -1 : 1)));
      input.value = recall[cursor] ?? draft;
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (e.ctrlKey && e.key === "l") {
      e.preventDefault();
      log.replaceChildren();
    }
  };
  win.onclick = () => {
    if (!window.getSelection()?.toString()) input.focus();
  };
  print("Apple Pi · read only · type history or help · click to inspect", "fd-muted");

  void submit("jobs");
  return () => {
    closed = true;
    win.remove();
  };
}
