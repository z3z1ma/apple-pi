import { captains } from "./captains.js";
import { icon } from "./icons.js";

// The four logs are independent. Read only the visible one, never the fleet's
// transcripts. Names can be reused; campaign links point to identities.
const logs = {
  agent: {
    label: "Agents",
    sql: `SELECT a.id,a.name,CASE WHEN held THEN 'held' ELSE state END AS status,
 substr(purpose,1,1600) AS body, t.title AS task, t.id AS taskId,
 (SELECT max(id) FROM coordination_runs WHERE trajectory_id=a.id) AS run
 FROM trajectories a LEFT JOIN focus f ON f.trajectory_id=a.id AND f.ended_at IS NULL
 LEFT JOIN tasks t ON t.id=f.task_id WHERE a.retired_at IS NULL AND a.id!='workspace'`,
    order: `status='running' DESC,name COLLATE NOCASE`,
  },
  task: {
    label: "Tasks",
    sql: `SELECT t.id,t.title AS name,t.status,
 (SELECT group_concat(a.name,', ') FROM participation p JOIN trajectories a ON a.id=p.trajectory_id WHERE p.task_id=t.id AND p.left_at IS NULL) AS crew,
 substr(coalesce(t.blocked_reason,nullif(c.result,'null'),c.detail),1,1600) AS body,c.completion_id AS closure,c.outcome
 FROM tasks t LEFT JOIN task_results c ON c.completion_id=(SELECT max(id) FROM task_status WHERE task_id=t.id AND status='closed' AND t.status='closed')`,
    order: `status='blocked' DESC,status='closed',id DESC`,
  },
  decision: {
    label: "Decisions",
    sql: `SELECT e.id,e.revision,json_extract(e.spec,'$.title') AS name,e.status, a.name AS author,
 substr(json_extract(e.spec,'$.description'),1,1200) AS body,substr(e.answer,1,1200) AS answer,e.task_id AS taskId
 FROM elicitations e LEFT JOIN trajectories a ON a.id=e.requester_id`,
    order: `status='pending' DESC,id DESC`,
  },
  observation: {
    label: "Evidence",
    sql: `SELECT o.id,coalesce(o.subject,'Observation '||o.id) AS name,
 coalesce(a.name,'Human') AS status,substr(o.body,1,2400) AS body,o.created_at AS recorded,o.focused_task_id AS taskId
 FROM observations o LEFT JOIN trajectories a ON a.id=o.author_id`,
    order: "id DESC",
  },
};

function read(type, search, linked, scope) {
  const { sql, order } = logs[type];
  const match = search
    ? "WHERE instr(lower(name||char(10)||status||char(10)||id||char(10)||coalesce(body,'')), lower(?))"
    : "";
  const by = scope?.type === "agent" ? " WHERE o.author_id=?" : " WHERE o.focused_task_id=?";
  const from = scope ? sql + by : sql;
  const first = linked.length ? `id IN (${linked.map(() => "?")}) DESC,` : "";
  return applePi.sql(`SELECT * FROM (${from}) ${match} ORDER BY ${first}${order} LIMIT 81`, [
    ...(scope ? [scope.id] : []),
    ...(search ? [search] : []),
    ...linked,
  ]);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const button = (action, text) => `<button data-action="${action}">${esc(text)}</button>`;
const ref = (type, row) => `${type}:${row.id}${row.revision || row.closure ? "@" + (row.revision || row.closure) : ""}`;
const ship = (e) => e.ship && e.owner === 1;
function places(api, type) {
  if (type === "agent") return api.game.entities.filter(ship);
  if (type === "task") return api.game.islands.filter((i) => i.seen || i.owner === 1 || i.link);
  return [];
}
const placeName = (api, e) =>
  e.ship ? `${api.defs[e.kind].name} ${e.id}${e.captain ? " · " + captains[e.captain].name : ""}` : e.name;
function context(api, type) {
  const unit = api.selection[0];
  if (type === "agent") return unit && ship(unit) ? unit : null;
  if (type === "task") return api.game.islands.find((i) => i.id === unit?.island);
}

function mooring(api, type, row, preference) {
  const fleet = places(api, type);
  const current = fleet.find((e) => e.link?.id === row.id);
  const selected = context(api, type);
  const target = preference ?? current ?? selected ?? fleet[0];
  const noun = type === "agent" ? "ship" : "island";
  const box = document.createElement("section");
  box.className = "berth";
  if (!target) {
    box.textContent = `No ${noun} available to link.`;
    return box;
  }
  box.innerHTML = `<strong>${icon(target.kind || "beacon", 36)}<span></span></strong>
 <div class="actions"><select aria-label="Campaign ${noun}"></select><button></button>${button("locate", "Locate")}</div>
 <small>Campaign only · No work is assigned.</small>`;
  const select = box.querySelector("select"),
    action = box.querySelector("button");
  const locate = box.querySelector("[data-action=locate]");
  for (const e of fleet)
    select.add(new Option(placeName(api, e) + (e.link ? " · " + e.link.name : ""), e.id, false, e === target));
  function change() {
    const chosen = fleet[select.selectedIndex];
    box.querySelector("span").textContent = current ? `Linked to ${placeName(api, current)}` : `Link a ${noun}`;
    action.textContent = chosen === current ? "Unlink" : chosen.link ? "Replace link" : current ? "Move link" : "Link";
    action.onclick = () => {
      api.link(chosen, chosen === current ? null : { name: row.name, type, id: row.id });
      const next = mooring(api, type, row, chosen);
      box.replaceWith(next);
      next.querySelector("select").focus();
    };
    locate.onclick = () => {
      api.escape();
      api.focus(chosen.x, chosen.z);
      if (chosen.ship) api.select([chosen]);
    };
  }
  select.onchange = change;
  change();
  return box;
}

function excerpt(text, limit) {
  return text.length >= limit ? text.slice(0, limit) + "…" : text;
}
function notes(row, type) {
  const lines = [];
  if (row.taskId) lines.push(`Task ${row.taskId}${row.task ? " · " + row.task : ""}`);
  if (row.crew) lines.push(`Participants · ${row.crew}`);
  if (row.author) lines.push(`Requested by ${row.author}`);
  if (row.recorded) lines.push(new Date(row.recorded).toLocaleString());
  if (row.outcome) lines.push("Result · " + row.outcome);
  if (row.body) lines.push(excerpt(row.body, { agent: 1600, task: 1600, decision: 1200, observation: 2400 }[type]));
  if (row.answer) lines.push("Answer · " + excerpt(row.answer, 1200));
  return lines.map((line) => `<p>${esc(line)}</p>`).join("");
}

function pinLabel(type, row) {
  if (row.run) return "Pin run " + row.run;
  if (type === "task" && !row.closure) return "Add live task";
  return "Pin source";
}
function record(type, row, key, pin) {
  return `${button("list", "‹ Results")}<small>${esc(row.status)} · ${type === "agent" ? "Agent" : esc(key)}</small>
 <h3>${esc(row.name)}</h3><div class="actions">${button("open", "Open ↗")}${pin ? button("pin", pinLabel(type, row)) : ""}${type === "agent" ? button("write", "Write orders") : ""}${type === "agent" || type === "task" ? button("related", "Evidence") : ""}</div>
 <div class="notes">${notes(row, type)}</div>`;
}
const frame = `<header>${icon("supply", 46)}<h2 id="crew-heading">Crew</h2><span>Apple Pi</span>
 ${button("orders", "Orders")}<button aria-label="Close crew" data-action="close">×</button></header>
 <nav aria-label="Workspace records">${Object.entries(logs)
   .map(([k, v]) => button(k, v.label))
   .join("")}</nav>
 <div class="logs"><section class="index"><input aria-label="Search records" type="search" placeholder="Search records">
 <button hidden data-action="scope"></button><div class="rows"></div></section><article tabindex="-1"></article></div>
 <footer><span role="status"></span>${button("refresh", "Refresh")}</footer>
 <section class="orders" hidden><h3>Expedition orders</h3>
 <div class="dispatch-status" role="status"></div><button data-action="replace" hidden></button>
 <div class="actions">To <div class="recipients"></div>${button("pick", "Add agent")}</div>
 <label>Brief<textarea rows="6" placeholder="What should your agent investigate or change?"></textarea></label>
 <div class="pins"></div>
 <p>Review in the Apple Pi composer. Only you can send this message.</p>
 <div class="actions">${button("back", "Back to logs")}${button("draft", "Open draft")}${button("reset", "Reset")}${button("recover", "Recover last brief")}</div></section>`;

function suggested(task) {
  const aim = task
    ? `For task #${task.id} (${JSON.stringify(task.name)}), check the current task record and its latest evidence.`
    : "Review your current work against its latest evidence.";
  return `${aim} Report what changed, any blocker and the next concrete step. Cite the records you relied on. Report only; don’t change anything.`;
}

// The composer addresses names. Check them against the actual ship links,
// including retired-and-reused names, immediately before offering the draft.
async function checkTargets(agents, refs) {
  const tasks = refs.filter((key) => key.startsWith("task:")).map((k) => Number.parseInt(k.slice(5), 10));
  const missing = await applePi.sql(
    `SELECT 'agent '||json_extract(j.value,'$.name') AS target
 FROM json_each(?) j LEFT JOIN trajectories a ON a.id=json_extract(j.value,'$.id')
 AND a.name=json_extract(j.value,'$.name') COLLATE BINARY AND a.retired_at IS NULL AND a.id!='workspace' WHERE a.id IS NULL
 UNION ALL SELECT 'task #'||j.value FROM json_each(?) j LEFT JOIN tasks t ON j.value=t.id WHERE t.id IS NULL`,
    [JSON.stringify(agents), JSON.stringify(tasks)],
  );
  return missing.map((r) => r.target);
}

function dispatch($) {
  const page = $(".orders"),
    brief = $("textarea"),
    message = $(".dispatch-status");
  const action = (name) => $(`[data-action=${name}]`);
  const pick = action("pick"),
    draft = action("draft"),
    replace = action("replace");
  const targets = new Map(),
    pins = new Set();
  let revision = 0,
    last;
  function snapshot() {
    return { agents: [...targets.values()], refs: [...pins], text: brief.value };
  }
  function occupied() {
    return targets.size || pins.size || brief.value;
  }
  function show(open) {
    page.hidden = !open;
    for (const el of [$("nav"), $(".logs"), $("footer"), action("orders")]) el.hidden = open;
    if (open) (targets.size ? brief : pick).focus();
    else action("orders").focus();
    page.scrollTop = 0;
  }
  function enable() {
    draft.disabled = !targets.size || !brief.value.trim();
    action("reset").hidden = !occupied();
    action("recover").hidden = !last || !!occupied();
  }
  function edit() {
    revision++;
    enable();
    message.textContent = "";
    replace.hidden = true;
  }
  function chips(selector, entries, remove) {
    const group = $(selector);
    group.replaceChildren();
    for (const [key, name] of entries) {
      const b = document.createElement("button");
      b.textContent = name + " ×";
      b.ariaLabel = "Remove " + name;
      b.onclick = () => {
        remove(key);
        sync();
      };
      group.append(b);
    }
  }
  function sync() {
    edit();
    action("orders").textContent = `Orders${pins.size ? " · " + pins.size : ""}`;
    chips(
      ".recipients",
      [...targets.values()].map((a) => [a.id, a.name]),
      (k) => targets.delete(k),
    );
    chips(
      ".pins",
      [...pins].map((k) => [k, k]),
      (k) => pins.delete(k),
    );
    if (!pins.size) $(".pins").textContent = "Pin sources from the logs to include them here.";
    const toggle = $("[data-ref]");
    if (toggle) toggle.ariaPressed = String(pins.has(toggle.dataset.ref));
  }
  function pin(key) {
    const toggle = action("pin");
    if (!toggle) return;
    toggle.dataset.ref = key;
    toggle.ariaPressed = String(pins.has(key));
    toggle.onclick = () => {
      if (!pins.delete(key)) pins.add(key);
      sync();
    };
  }
  function set({ agents = [], refs = [], text = "" } = {}) {
    last = occupied() ? snapshot() : null;
    targets.clear();
    pins.clear();
    brief.value = text;
    brief.setSelectionRange(0, 0);
    brief.scrollTop = 0;
    for (const { id, name } of agents) targets.set(id, { id, name });
    for (const key of refs) pins.add(key);
    sync();
  }
  async function verify(offer) {
    const version = ++revision,
      { agents, refs, text } = snapshot();
    draft.disabled = true;
    message.textContent = "Checking recipients…";
    try {
      const unknown = await checkTargets(agents, refs);
      if (version !== revision) return;
      if (unknown.length) {
        page.scrollTop = 0;
        message.textContent = `Unknown or changed: ${unknown.join(", ")}. Remove or reselect before drafting.`;
        return;
      }
      message.textContent = "";
      if (!offer) return;
      applePi.draft(text, { to: agents.map((a) => a.name), refs });
      set();
      message.textContent = "Draft offered to the Apple Pi composer. Nothing sent.";
    } catch (error) {
      if (version === revision) {
        page.scrollTop = 0;
        message.textContent = "Could not verify recipients. " + error.message;
      }
    } finally {
      if (version === revision) enable();
    }
  }
  function begin(next, conflict) {
    function start() {
      set(next);
      show(true);
      verify(false);
    }
    if (!conflict) return start();
    edit();
    show(true);
    message.textContent = "Your current brief is unchanged.";
    replace.hidden = false;
    replace.textContent = "Start new orders for " + (next.agents.map((a) => a.name).join(", ") || "this task");
    replace.onclick = start;
  }
  function expedition(agents, task) {
    begin({ agents, refs: task ? [`task:${task.id}`] : [], text: suggested(task) }, occupied());
  }
  function write(agent) {
    if (targets.has(agent.id)) return show(true);
    if (targets.size) begin({ agents: [agent] }, true);
    else begin({ agents: [agent], refs: [...pins], text: brief.value }, false);
  }
  pick.onclick = async () => {
    edit();
    const version = revision;
    try {
      const agent = await applePi.pickAgent({ label: "Add recipient to expedition…" });
      if (!agent || version !== revision) return;
      targets.set(agent.id, agent);
      sync();
    } catch {
      if (version === revision) message.textContent = "Could not open agent picker. Try again.";
    } finally {
      if (version === revision) enable();
    }
  };
  brief.oninput = edit;
  draft.onclick = () => verify(true);
  action("reset").onclick = () => set();
  action("recover").onclick = () => {
    set(last);
    verify(false);
  };
  function back() {
    if (page.hidden) return false;
    edit();
    show(false);
    return true;
  }
  action("back").onclick = back;
  action("orders").onclick = () => show(true);
  sync();
  return { write, pin, back, expedition, followUp: (next) => begin(next, occupied()) };
}

export function host(api) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "crew-heading");
  dialog.innerHTML = frame;
  document.querySelector("#host").append(dialog);
  const $ = (s) => dialog.querySelector(s);
  const article = $("article"),
    rows = $(".rows"),
    search = $("input"),
    status = $("[role=status]"),
    logsBox = $(".logs");
  const orders = dispatch($);
  let scope,
    type = "agent",
    selection,
    request = 0,
    due = Infinity,
    previous = "";
  function detail(row, explicit) {
    selection = row.id;
    for (const b of rows.children) b.ariaCurrent = String(b.dataset.id === String(selection));
    const key = ref(type, row);
    const pin = type === "agent" ? row.run && `run:${row.run}` : key;
    article.innerHTML = record(type, row, key, pin);
    $("[data-action=open]").onclick = () => applePi.open(key);
    $("[data-action=list]").onclick = () => {
      logsBox.classList.remove("reading");
      $("[aria-current=true]")?.focus();
    };
    if (type === "agent") $("[data-action=write]").onclick = () => orders.write(row);
    if ($("[data-action=related]")) {
      $(".notes").before(mooring(api, type, row));
      $("[data-action=related]").onclick = () => tab("observation", { type, id: row.id, name: row.name });
    }
    orders.pin(pin);
    article.scrollTop = 0;
    if (explicit) {
      logsBox.classList.add("reading");
      if ($("[data-action=list]").offsetWidth) article.focus();
    }
  }
  function missingLink(list) {
    const place = context(api, type);
    const link = place?.link;
    if (!link || search.value || list.some((r) => r.id === link.id)) return false;
    article.innerHTML = `${button("list", "‹ Results")}<small>Link unavailable</small><h3>${esc(link.name)}</h3><p>No current record for the link on ${esc(placeName(api, place))}.</p>${button("unlink", "Unlink")}`;
    $("[data-action=list]").onclick = () => {
      logsBox.classList.remove("reading");
      search.focus();
    };
    $("[data-action=unlink]").onclick = () => {
      api.link(place, null);
      tab(type);
    };
    return true;
  }
  function render(list) {
    const focused = rows.contains(document.activeElement);
    const scroll = rows.scrollTop;
    rows.replaceChildren();
    for (const row of list) {
      const b = document.createElement("button");
      b.dataset.id = row.id;
      b.innerHTML = `<b>${esc(row.name)}</b><small>${esc(row.status)}${type === "agent" ? "" : " · #" + row.id}</small>`;
      b.onclick = () => detail(row, true);
      rows.append(b);
    }
    if (!list.some((row) => row.id === selection) && missingLink(list)) return;
    if (list.length) detail(list.find((r) => r.id === selection) ?? list[0], false);
    else {
      rows.textContent = "No matching records.";
      article.replaceChildren();
      logsBox.classList.remove("reading");
    }
    rows.scrollTop = scroll;
    if (focused) $("[aria-current=true]")?.focus({ preventScroll: true });
  }
  function accept(list, auto) {
    const more = list.length > 80;
    if (more) list.pop();
    const snapshot = JSON.stringify(list);
    // Do not move targets or replace a source mid-review.
    if (auto && previous && snapshot !== previous) {
      status.textContent = "Records changed · Refresh to review";
      return;
    }
    if (!auto || !previous) render(list);
    previous = snapshot;
    status.textContent = `${more ? "First 80 · Narrow your search" : list.length + (list.length === 1 ? " record" : " records")} · ${new Date().toLocaleTimeString()}`;
  }
  async function refresh(auto = false) {
    const id = ++request;
    due = Infinity;
    if (!auto) status.textContent = "Reading workspace…";
    try {
      const linked = places(api, type).flatMap((e) => (e.link ? [e.link.id] : []));
      const list = await read(type, search.value.trim(), linked, scope);
      if (id !== request) return;
      accept(list, auto);
    } catch (error) {
      if (id === request) status.textContent = `${previous ? "Showing earlier records · " : ""}${error.message}`;
    } finally {
      if (id === request) due = performance.now() + 12000;
    }
  }
  function tab(next, filter) {
    scope = filter;
    const chip = $("[data-action=scope]");
    chip.hidden = !scope;
    if (scope) {
      chip.textContent = (scope.type === "agent" ? "By " : "During ") + scope.name + " ×";
      chip.onclick = () => tab("observation");
      search.focus();
    }
    type = next;
    previous = "";
    selection = context(api, type)?.link?.id;
    search.value = "";
    search.placeholder = "Search " + logs[type].label.toLowerCase();
    for (const b of $("nav").children) b.ariaPressed = String(b.dataset.action === type);
    logsBox.classList.toggle("reading", selection != null);
    rows.replaceChildren();
    article.replaceChildren();
    refresh();
  }
  search.oninput = () => {
    request++;
    previous = "";
    due = performance.now() + 150;
    logsBox.classList.remove("reading");
    status.textContent = "Searching…";
    rows.replaceChildren();
    article.replaceChildren();
  };
  for (const b of $("nav").children) b.onclick = () => tab(b.dataset.action);
  $("[data-action=refresh]").onclick = () => refresh();
  function close() {
    request++;
    orders.back();
    dialog.close();
    api.modal = false;
  }
  $("[data-action=close]").onclick = close;
  dialog.oncancel = (e) => {
    e.preventDefault();
    escape();
  };
  function escape() {
    if (!dialog.open) return false;
    if (!orders.back()) close();
    return true;
  }
  function open() {
    if (dialog.open) return;
    api.modal = true;
    api.play("open");
    dialog.showModal();
    if (!window.applePi?.sql) {
      for (const el of [$("nav"), $(".logs"), $("footer"), $("[data-action=orders]")]) el.hidden = true;
      if (!$(".offline"))
        dialog.insertAdjacentHTML(
          "beforeend",
          `<section class="offline">${icon("fleet", 88)}<h3>Flying solo</h3><p>Open Dominion in Apple Pi to link agents to ships and tasks to islands, review decisions and draft expedition orders.</p><p>The full campaign is playable offline.</p>${button("return", "Return to the fleet")}</section>`,
        );
      $("[data-action=return]").onclick = close;
      return;
    }
    tab(context(api, "task") ? "task" : "agent");
  }
  return {
    open,
    escape,
    followUp(next) {
      open();
      orders.followUp(next);
    },
    expedition(agents, task) {
      open();
      if (window.applePi?.sql) orders.expedition(agents, task);
    },
    update() {
      if (dialog.open && performance.now() > due && !document.hidden) refresh(!!previous);
    },
  };
}
