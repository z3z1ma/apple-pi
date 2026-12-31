import "./desktop.css";
// Read the window under the lens, not a long-running agent’s entire record.
const sky = `<svg viewBox="0 0 300 110" xmlns="http://www.w3.org/2000/svg">
 <defs>
  <linearGradient id="dk-dusk" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#85929e"/><stop offset=".52" stop-color="#ecab83"/><stop offset=".79" stop-color="#ffcf8c"/></linearGradient>
  <pattern id="dk-windows" width="12" height="8" patternUnits="userSpaceOnUse"><rect width="4" height="2" fill="#648183"/><rect x="6" width="3" height="2" fill="#ffcd85"/></pattern>
 </defs>
 <path fill="url(#dk-dusk)" d="M0 0h300v110H0z"/><circle cx="208" cy="53" r="19" fill="#fff6c2"/>
 <path fill="#ffe3b3" opacity=".52" d="M0 31h15l15-4 15 1 10-4 18 2 9 3 38 2-29 2H0zM163 46h72l14-4 12 2 22-7h17v9zM68 40l60-2 22 2z"/>
 <path fill="#a9807b" d="M0 65l34-4 12-7 37-8 9 3 6-2 54 14 18 1 25 7 44-9 16 2 45-7v55H0Z"/>
 <path fill="#646273" d="M0 65h61v9h30V55h22v4h9v16h6V48h14v27h21V61h15v11h12v-5h12v9h23V60h18V41h23v27h34v42H0Z"/>
 <path fill="#314852" d="M0 51h17v30h13V39h13v-5h17v5h6v48h6V65h22v20h22V74h12v12h35v-7h30v11h51V74h28V48h11v-7h17v69H0Z"/>
 <path fill="url(#dk-windows)" d="M30 42h31v53H30zM72 69h22v21H72zM166 82h24v19h-24zM277 52h23v41h-23z"/>
 <path stroke="#152d34" stroke-width="1.4" fill="none" d="M0 14q52 20 140-15M0 24q41 11 129-25M229 21l-11 65m11-65 10 65m-17-33h13m-13 2 14 11h-16l14-11m-10-14h10m-5 0V8M0 86q160 17 300-14"/>
 <path fill="#152d34" d="M0 81h49v11h50v-4h11v7h22v6h49v-6h12v-8h48v6h14v-4h45v21H0Z"/>
 </svg>`;
const page = 36;
const pi = window.applePi;
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, click, title, cls) {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = click;
  if (title) b.title = title;
  return b;
}
function reveal(text, ref, cls) {
  return button(text, () => pi.open(ref), `Open ${ref} in Apple Pi`, cls);
}
function fold(label, text, error) {
  const box = el("details", null, error ? "dk-error" : "");
  box.append(el("summary", label), el("pre", text));
  return box;
}
function actor(a, row) {
  const details = row.entry.details;
  if (details?.sender) return details.sender;
  if (row.source === "human") return details?.person_name || "Human";
  if (row.source !== "self") return row.source;
  return row.seq <= (a.inheritedThrough ?? a.parent_seq) ? "Inherited" : a.name;
}
function block(part, article) {
  if (part.type === "text" && part.text.trim()) article.append(el("div", part.text, "dk-words"));
  if (part.type === "image") article.append(el("i", "Image · open entry to inspect"));
  if (part.type !== "toolCall") return false;
  const args = part.arguments;
  const command = ["bash", "pipe"].includes(part.name);
  const body = command ? args.command : JSON.stringify(args, null, 2);
  article.append(fold(`${part.name}   ${body?.slice(0, 120) ?? ""}`, body));
  return command;
}
function resultBody(article, body, msg, content) {
  const output = content
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("\n");
  const label = msg.isError ? "Error" : "Result";
  body.append(fold(`${label} · ${msg.toolName}   ${output.slice(0, 110)}`, output, msg.isError));
  article.classList.toggle("dk-command", ["bash", "pipe"].includes(msg.toolName));
}
function messageContent(msg) {
  return typeof msg.content === "string" ? [{ type: "text", text: msg.content }] : (msg.content ?? []);
}
function delivery(entry) {
  if (entry.type !== "custom_message") return entry.message;
  const parts = messageContent(entry);
  const count = entry.details?.attachments?.length;
  if (entry.details && parts[0]?.type === "text")
    parts[0] = { ...parts[0], text: parts[0].text.replace(/^From: [^\n]*\n\n/, "") };
  if (count) return { content: [parts[0], { type: "text", text: `${count} attached · open entry to inspect` }] };
  return { content: parts };
}
function isChat(row, msg) {
  return row.source === "human" || msg.role === "assistant" || row.entry.details?.sender?.endsWith("/human");
}
function entryNode(row, a) {
  const { entry, seq } = row,
    msg = delivery(entry);
  if (!msg) return;
  const article = el("article"),
    body = el("div");
  const name = actor(a, row);
  const stamp = reveal(`#${seq}   ${time.format(new Date(entry.timestamp))}`, `entry:${a.id}/${entry.id}`, "dk-stamp");
  stamp.title = `${new Date(entry.timestamp).toLocaleString()} · Open entry in Apple Pi`;
  article.append(stamp, body);
  const content = messageContent(msg);
  if (msg.role === "toolResult") {
    resultBody(article, body, msg, content);
  } else {
    for (const part of content) if (block(part, body)) article.classList.add("dk-command");
    if (msg.errorMessage) body.append(el("div", msg.errorMessage, "dk-error"));
    if (!body.children.length) return;
    if (body.querySelector(".dk-words")) {
      body.prepend(el("strong", name, row.source === "self" ? "dk-voice" : "dk-other"));
      article.classList.toggle("dk-talk", isChat(row, msg));
    }
  }
  return article;
}
function resources(s, a) {
  const tasks = s.tasks.filter((t) => t.participants.some((p) => p.id === a.id));
  const ids = new Set(tasks.flatMap((t) => t.participants.map((p) => p.id)));
  return {
    questions: (s.elicitations ?? [])
      .filter((q) => q.requesterId === a.id && q.status === "pending" && !q.dismissed)
      .map((q) => [q.spec.title, `decision:${q.id}`]),
    apps: s.views
      .filter((v) => v.trajectory === a.id)
      .map((v) => [v.title || v.path.split("/").pop(), `view:${v.path}`]),
    projects: tasks.map((t) => [`${t.title} · ${t.status}`, `task:${t.id}`]),
    team: s.trajectories
      .filter((p) => p.id !== a.id && (ids.has(p.id) || p.name === a.started_by || p.started_by === a.name))
      .map((p) => [p.name, p.id]),
    commands: s.commands.filter((c) => c.trajectory === a.name).map((c) => `${c.state} · ${c.command}`),
    model: a.model || s.model,
    purpose: a.purpose,
    cwd: a.cwd,
  };
}
function shelf(r, visit) {
  const items = [];
  function group(title, rows, render) {
    if (rows.length) items.push(el("h3", title), ...rows.map(render));
  }
  if (r.purpose) items.push(el("p", r.purpose));
  const link = ([text, ref]) => reveal(`${text} ↗`, ref);
  group("Questions", r.questions, link);
  group("Commands now", r.commands, (c) => fold(c.slice(0, 80), c));
  group("Apps", r.apps, link);
  group("Tasks", r.projects, link);
  group("Related desks", r.team, ([name, id]) => button(name, () => visit(id), `Visit ${name}`));
  items.push(el("h3", "Environment"), el("code", r.model), el("code", r.cwd));
  return items;
}
function status(a) {
  if (!a) return "Unavailable";
  if (a.held) return "Held";
  if (a.select_wait) return "Waiting";
  if (a.interrupted) return "Interrupted";
  return a.state === "running" ? "Running" : "Idle";
}
function compose(node, a, saved, isCurrent) {
  const text = node.querySelector("textarea"),
    draft = node.querySelector(".dk-draft"),
    note = node.querySelector(".dk-note");
  const sync = () => {
    draft.disabled = !text.value.trim();
    note.textContent = "";
  };
  text.placeholder = `Write to ${a.name}…`;
  text.setAttribute("aria-label", text.placeholder);
  text.value = saved.get(a.id) ?? "";
  text.oninput = () => {
    saved.set(a.id, text.value);
    sync();
  };
  text.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      draft.click();
    }
  };
  sync();
  draft.onclick = async () => {
    const message = text.value;
    draft.disabled = true;
    try {
      const s = await pi.state();
      if (!isCurrent() || text.value !== message) return;
      const recipient = s.trajectories.find((t) => t.id === a.id);
      if (recipient?.name !== a.name) throw new Error("Recipient changed. Reopen this desk.");
      pi.draft(message, { to: [recipient.name] });
      note.textContent = `To switch to ${recipient.name}, choose Use. Append keeps the existing recipients. Check the recipient before sending.`;
    } catch (e) {
      note.textContent = e.message;
    } finally {
      draft.disabled = !text.value.trim();
    }
  };
}
// A reply may be separated from its prompt by hundreds of shell calls. Look
// up just the matching sequence numbers, then read those entries normally.
const turns = `SELECT e.seq FROM entries e JOIN lineage l ON l.ancestor_id=e.trajectory_id
  WHERE l.trajectory_id=? AND e.seq<? AND (l.through_seq IS NULL OR e.seq<=l.through_seq)
  AND (e.source='human' OR (e.source='peer' AND json_extract(e.entry,'$.details.sender') LIKE '%/human')
    OR (e.role='assistant' AND EXISTS (SELECT 1 FROM json_each(e.entry,'$.message.content') b
            WHERE json_extract(b.value,'$.type')='text' AND length(trim(json_extract(b.value,'$.text')))>0)))
  ORDER BY e.seq DESC LIMIT 6`;
async function earlierChat(name, before) {
  const matches = await pi.sql(turns, [name, before]);
  const result = await Promise.all(
    matches.reverse().map(({ seq }) => pi.api.entries({ name, count: 1, after: seq - 1 })),
  );
  return result.flat();
}
function history(node, a) {
  const scroller = node.querySelector(".dk-scroll"),
    list = node.querySelector(".dk-list"),
    empty = node.querySelector(".dk-empty");
  const earlier = node.querySelector(".dk-earlier"),
    latest = node.querySelector(".dk-last");
  let first,
    last,
    chatStart,
    chatEnd = false,
    hasPrevious = false,
    busy = false,
    wanted = 0;
  const bottom = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 24;
  function check() {
    latest.hidden = bottom();
    earlier.hidden = node.dataset.mode === "chat" ? chatEnd || !hasPrevious : !hasPrevious;
    const selector = { chat: ".dk-talk", commands: ".dk-command" }[node.dataset.mode] ?? "article";
    empty.hidden = Boolean(list.querySelector(selector));
    empty.textContent =
      {
        commands: "No shell calls in these entries.",
        chat: "No conversation in these entries. Check the transcript or load earlier entries.",
      }[node.dataset.mode] ?? "No messages in these entries.";
  }
  function jump() {
    scroller.scrollTop = scroller.scrollHeight;
    check();
  }
  latest.onclick = jump;
  scroller.onscroll = () => {
    latest.hidden = bottom();
  };
  const modes = node.querySelectorAll("[data-filter]");
  for (const tab of modes)
    tab.onclick = () => {
      node.classList.remove("dk-expanded");
      node.querySelector(".dk-info").setAttribute("aria-expanded", "false");
      node.dataset.mode = tab.dataset.filter;
      for (const b of modes) b.setAttribute("aria-pressed", String(b === tab));
      jump();
    };
  function tail(rows) {
    return rows.at(-1)?.seq ?? last ?? 0;
  }
  function prependWindow(rows, added) {
    first = rows[0]?.seq ?? first;
    hasPrevious = rows.length === page && first > 1;
    for (const row of list.querySelectorAll("[data-early]")) if (Number(row.dataset.early) >= first) row.remove();
    const next = list.querySelector("article:not([data-early])");
    if (next) next.before(...added);
    else list.append(...added);
  }
  function insert(rows, back) {
    const follow = bottom() || last === undefined;
    const height = scroller.scrollHeight;
    const added = rows.map((row) => entryNode(row, a)).filter(Boolean);
    if (back || first === undefined) {
      prependWindow(rows, added);
    } else list.append(...added);
    if (!back) last = tail(rows);
    check();
    if (back) scroller.scrollTop += scroller.scrollHeight - height;
    else if (follow) jump();
  }
  async function extendChat(auto) {
    const rows = await earlierChat(a.id, Math.min(first, chatStart ?? first));
    const height = scroller.scrollHeight;
    const follow = auto && bottom() && node.dataset.mode === "chat";
    chatEnd = rows.length < 6;
    chatStart = rows[0]?.seq;
    const additions = rows
      .map((r) => {
        const n = entryNode(r, a);
        if (n) n.dataset.early = r.seq;
        return n;
      })
      .filter(Boolean);
    list.prepend(...additions);
    check();
    if (follow) jump();
    else scroller.scrollTop += scroller.scrollHeight - height;
  }
  async function load(back) {
    if (back && node.dataset.mode === "chat") {
      await extendChat(false);
      return true;
    }
    const initial = last === undefined;
    const at = back ? { before: first } : { after: last };
    const rows = await pi.api.entries({ name: a.id, count: page, ...at });
    insert(rows, back);
    if (initial && hasPrevious && list.querySelectorAll(".dk-talk").length < 3 && node.isConnected)
      await extendChat(true);
    return back || rows.length > 0;
  }
  async function read(back = false) {
    if (busy || !node.isConnected) return;
    busy = earlier.disabled = true;
    let more = false;
    try {
      const advanced = await load(back);
      more = advanced && last < wanted;
      node.querySelector(".dk-fault").hidden = true;
    } catch (e) {
      const fault = node.querySelector(".dk-fault");
      fault.hidden = false;
      fault.textContent = `Retry read · ${e.message}`;
      fault.onclick = () => read(back || (last >= wanted && node.dataset.mode === "chat" && hasPrevious));
    } finally {
      busy = earlier.disabled = false;
    }
    if (more) void read();
  }
  earlier.onclick = () => read(true);
  return (seq) => {
    wanted = seq ?? 0;
    if (last === undefined || last < wanted) void read();
  };
}
export function desktop(root, { close, visit, find }) {
  const saved = new Map();
  let active;
  async function refresh() {
    const current = active;
    if (!current) return;
    try {
      const state = await pi.state();
      if (active === current) current.update(state);
    } catch (e) {
      current.status.textContent = `Read failed · ${e.message}`;
    }
  }
  pi?.onChange(refresh);
  return (a) => {
    active = null;
    root.replaceChildren();
    if (!a) return;
    const desk = el("section", null, "dk");
    desk.dataset.mode = "chat";
    desk.innerHTML = `<header><button class="dk-back">← Office</button><b></b><span class="dk-status"></span><button class="dk-find">Switch</button></header>
      <main><nav><button data-filter="chat" aria-pressed="true">Chat</button><button data-filter="all" aria-pressed="false">Transcript</button><button data-filter="commands" aria-pressed="false">Shell</button><button class="dk-info" aria-expanded="false">Desk</button></nav>
      <button class="dk-fault" hidden></button>
      <div class="dk-scroll" tabindex="0" aria-label="Agent record"><div class="dk-page"><button class="dk-earlier" hidden>↑ Earlier entries</button><div class="dk-list"></div><p class="dk-empty">Reading…</p></div></div>
      <footer><button class="dk-last" hidden>↓ Latest</button><div class="dk-note" role="status"></div><div class="dk-input"><textarea rows="2"></textarea><button class="dk-draft" title="Review in Apple Pi · ⌘ / Ctrl + Enter">Draft ↗</button></div></footer></main>
      <aside><div class="dk-sky" aria-hidden="true">${sky}</div><div class="dk-resources"></div></aside>`;
    root.append(desk);
    const get = (q) => desk.querySelector(q);
    get(".dk-back").onclick = () => close();
    get(".dk-find").onclick = () => find();
    get("header b").textContent = a.name;
    get("nav").append(reveal("Apple Pi ↗", `agent:${a.id}`, "dk-open"));
    get(".dk-info").onclick = (e) =>
      e.currentTarget.setAttribute("aria-expanded", String(desk.classList.toggle("dk-expanded")));
    let read;
    let signature;
    const current = {
      status: get(".dk-status"),
      update(s) {
        const live = s.trajectories.find((t) => t.id === a.id);
        current.status.textContent = status(live);
        if (!live) {
          get(".dk-empty").textContent = "Desk unavailable. Open Apple Pi for the saved record.";
          return;
        }
        get("header b").textContent = live.name;
        read ??= history(desk, live);
        read(live.last_seq);
        const data = resources(s, live),
          key = JSON.stringify(data);
        if (key === signature) return;
        signature = key;
        get(".dk-resources").replaceChildren(...shelf(data, visit));
      },
    };
    active = current;
    compose(desk, a, saved, () => active === current);
    get(".dk-back").focus({ preventScroll: true });
    void refresh();
  };
}
