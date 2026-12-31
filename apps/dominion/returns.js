import { reports } from "./reports.js";
import "./returns.css";
const layout = `<header><div><small>APPLE PI · CAMPAIGN PAUSED</small><h2>Signal fleet</h2></div><button data-refresh>Refresh</button><button data-leave>Return to sea</button></header>
<section class="water"><div class="lookout"><select aria-label="Fleet"></select><input type="search" aria-label="Search fleet" placeholder="Find an agent or report"></div>
<div class="convoy"></div><footer><button data-prev aria-label="Previous ships">‹</button><span role="status"></span><button data-next aria-label="Next ships">›</button></footer></section>
<section class="reading"><div class="dispatches"></div><div class="decide"><button data-sail title="Link to available airships in this campaign. No message is sent.">Sail together</button><button data-compare>Compare</button><button data-draft>Draft follow-up</button></div></section>`;
function button(text, action) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = action;
  return b;
}
function message(r) {
  const page = document.createElement("article");
  const add = (tag, text) => {
    const e = document.createElement(tag);
    e.textContent = text;
    page.append(e);
    return e;
  };
  add("small", [r.state, r.parentName && `Started by ${r.parentName}`].filter(Boolean).join(" · "));
  add("h3", r.name);
  if (r.taskId) page.append(button(`Focus · ${r.taskName}`, () => applePi.open(`task:${r.taskId}`)));
  if (r.questionRef) page.append(button(`Decision · ${r.question}`, () => applePi.open(r.questionRef)));
  if (r.ref) {
    add("h4", `${r.outcome} · ${new Date(r.at).toLocaleString()}`);
    add("p", r.text);
    page.append(button(`Open ${r.ref} ↗`, () => applePi.open(r.ref)));
  } else add("p", "No report found. The agent may still be working or may not have recorded a result.");
  page.append(button("Open agent ↗", () => applePi.open(`agent:${r.id}`)));
  return page;
}
function groups(rows) {
  const choices = new Map([
    ["all", "Recent crews"],
    ["linked", "Linked ships"],
    ["decision", "Awaiting decisions"],
    ["running", "Running now"],
  ]);
  const teams = new Map(),
    tasks = new Map();
  for (const r of rows) {
    if (r.parentName) teams.set(r.parent, `Crew · ${r.parentName}`);
    if (r.taskId) tasks.set(`task:${r.taskId}`, `Focus · ${r.taskName}`);
  }
  for (const group of [teams, tasks])
    for (const [id, name] of [...group].sort((a, b) => a[1].localeCompare(b[1]))) choices.set(id, name);
  return choices;
}
function includes(r, scope, api) {
  if (scope === "all") return true;
  if (scope === "linked") return api.game.entities.some((e) => e.link?.id === r.id);
  if (scope === "running") return r.state === "running";
  if (scope === "decision") return !!r.questionRef;
  if (scope.startsWith("task:")) return scope === `task:${r.taskId}`;
  return r.parent === scope;
}
function shipType(r) {
  if (r.questionRef) return "dreadnought";
  if (r.state === "running") return "scout";
  if (r.ref?.startsWith("observation:") || !r.parent) return "tender";
  return "frigate";
}
function dragOrders(b, r, choose) {
  b.draggable = true;
  b.ondragstart = (e) => {
    e.dataTransfer.setData("application/x-dominion-ship", r.id);
    e.dataTransfer.effectAllowed = "link";
  };
  b.ondragover = (e) => {
    if (e.dataTransfer.types.includes("application/x-dominion-ship")) e.preventDefault();
  };
  b.ondrop = (e) => {
    e.preventDefault();
    const from = e.dataTransfer.getData("application/x-dominion-ship");
    if (from && from !== r.id) choose(r, from);
  };
}
function flotilla(api, dock, choose) {
  let ships = [];
  const place = () => {
    if (!api.couriers) return;
    api.couriers = ships.map(({ el, kind }) => {
      const r = el.getBoundingClientRect();
      return {
        kind,
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        size: Math.min(r.width * 0.75, r.height * 1.27, 172),
      };
    });
  };
  new ResizeObserver(place).observe(dock);
  return (list, selections) => {
    ships = [];
    dock.replaceChildren();
    for (const r of list) {
      const b = button("", () => choose(r));
      dragOrders(b, r, choose);
      b.dataset.agent = r.id;
      b.ariaPressed = String(selections.includes(r));
      const spot = document.createElement("div");
      const label = document.createElement("strong");
      label.textContent = r.name;
      const detail = document.createElement("span");
      detail.textContent = r.questionRef
        ? "Decision pending"
        : r.state === "running"
          ? "Under way"
          : r.state === "held"
            ? "Held"
            : r.ref
              ? r.outcome
              : "Idle";
      b.title = [r.name, r.text].filter(Boolean).join(" · ").slice(0, 240);
      b.append(spot, label, detail);
      dock.append(b);
      ships.push({
        el: spot,
        kind: shipType(r),
      });
    }
    place();
  };
}
export function returns(api, crew) {
  const dialog = document.createElement("dialog");
  dialog.id = "returns";
  dialog.innerHTML = layout;
  dialog.ariaLabel = "Signal fleet";
  document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s);
  const status = $("[role=status]"),
    scope = $("select"),
    find = $("input"),
    compare = $("[data-compare]"),
    sail = $("[data-sail]"),
    draft = $("[data-draft]");
  let aboard = [],
    data = [],
    picked = [],
    comparing = false,
    page = 0,
    revision = 0,
    stamp = "",
    first = true;
  const draw = flotilla(api, $(".convoy"), choose);
  function read() {
    const pages = $(".dispatches");
    pages.replaceChildren(...picked.map(message));
    if (!picked.length) pages.textContent = "Select an airship to read its latest dispatch.";
    pages.scrollTop = 0;
    sail.disabled = !picked.length;
    sail.textContent =
      picked.length && picked.every((p) => api.game.entities.some((e) => e.link?.id === p.id))
        ? "Find in sky"
        : "Sail together";
    dialog.classList.toggle("pair", picked.length === 2);
    compare.disabled = !picked.length;
    compare.ariaPressed = String(comparing);
    compare.textContent = comparing ? "Cancel comparison" : picked.length === 2 ? "Keep first" : "Compare";
    draft.disabled = !picked.length;
    draft.textContent = picked.length === 2 ? "Draft cross-check" : "Draft follow-up";
  }
  function choose(row, from) {
    if (from) {
      const anchor = data.find((r) => r.id === from);
      if (!anchor) return;
      picked = [anchor];
      comparing = true;
    }
    if (comparing && picked[0] === row) return;
    picked = comparing ? [picked[0], row] : [row];
    comparing = false;
    api.play("select");
    drawPage();
    read();
  }
  function drawPage() {
    const search = find.value.trim().toLowerCase();
    const matches = data.filter(
      (r) =>
        includes(r, scope.value, api) &&
        [r.name, r.text, r.taskName, r.question, r.parentName].join(" ").toLowerCase().includes(search),
    );
    const n = 6;
    page = Math.min(page, Math.max(0, Math.ceil(matches.length / n) - 1));
    const start = page * n;
    draw(matches.slice(start, start + n), picked);
    $("[data-prev]").disabled = !page;
    $("[data-next]").disabled = start + n >= matches.length;
    const count = matches.length
      ? `${start + 1}–${Math.min(matches.length, start + n)} of ${matches.length}`
      : "No ships here";
    status.textContent = comparing ? `Choose a second ship · ${count}` : `${count} · ${stamp}`;
  }
  function reset() {
    page = 0;
    drawPage();
  }
  function populate(rows) {
    const options = groups(rows);
    const owner = rows.find((r) => r.name === applePi.view?.owner);
    const previous = first ? owner?.id : scope.value;
    scope.replaceChildren(...[...options].map(([k, v]) => new Option(v, k)));
    scope.value = options.has(previous) ? previous : "all";
    if (aboard.length) {
      scope.value = "linked";
      find.value = "";
      page = 0;
      picked = aboard;
      aboard = [];
    }
    picked = picked.map((p) => rows.find((r) => r.id === p.id)).filter(Boolean);
    if (!picked.length && first) picked = rows.filter((r) => includes(r, scope.value, api)).slice(0, 1);
    first = false;
    comparing = false;
  }
  async function refresh() {
    const ticket = ++revision;
    status.textContent = "Looking for dispatches…";
    try {
      const rows = await reports();
      if (ticket !== revision) return;
      data = rows;
      populate(rows);
      stamp = (rows.length === 500 ? "Latest 500 · " : "") + new Date().toLocaleTimeString();
      drawPage();
      read();
    } catch (error) {
      if (ticket === revision) status.textContent = `${data.length ? "Earlier readings · " : ""}${error.message}`;
    }
  }
  function close() {
    if (!dialog.open) return false;
    revision++;
    dialog.close();
    api.modal = false;
    api.couriers = null;
    document.body.classList.remove("at-anchor");
    return true;
  }
  function open() {
    if (api.locked()) return;
    api.modal = true;
    aboard = linked().slice(0, 2);
    api.couriers = [];
    api.play("open");
    document.body.classList.add("at-anchor");
    dialog.showModal();
    drawPage();
    read();
    refresh();
  }
  function linked() {
    return api.selection.filter((e) => e.ship && e.owner === 1 && e.link).map((e) => e.link);
  }
  function board() {
    const available = [...new Set([...api.selection, ...api.game.entities])].filter((e) => e.ship && e.owner === 1);
    const free = available.filter((e) => !e.link);
    const ships = picked.map((p) => available.find((e) => e.link?.id === p.id) ?? free.shift());
    if (!ships.every(Boolean)) {
      status.textContent = "No free hull · Use Crew to change a link, or commission a ship.";
      return;
    }
    ships.forEach((e, i) => {
      if (!e.link) api.link(e, { type: "agent", id: picked[i].id, name: picked[i].name });
    });
    close();
    api.select(ships);
    api.focus(ships[0].x, ships[0].z);
    api.toast("Linked in this campaign · Signal fleet opens their reports");
  }
  sail.onclick = board;
  function offer() {
    const refs = [...new Set(picked.flatMap((r) => [r.ref, r.questionRef]).filter(Boolean))];
    const text = picked.some((r) => !r.ref)
      ? "Report what changed in your current work and what remains unresolved. Cite the records you relied on. Report only; don’t change anything."
      : picked.length === 2
        ? "Compare the two attached reports. Identify the most consequential disagreement or missing check. Cite evidence and propose a way to settle it. Report only; don’t change anything."
        : "Check this dispatch against the current evidence. What has changed, what remains unresolved and what should I decide next? Cite sources. Report only; don’t change anything.";
    close();
    crew.followUp({ agents: picked, refs, text });
  }
  compare.onclick = () => {
    if (picked.length === 2) picked = picked.slice(0, 1);
    else comparing = !comparing;
    read();
    drawPage();
  };
  draft.onclick = offer;
  find.oninput = reset;
  scope.onchange = () => {
    find.value = "";
    if (!comparing) {
      picked = data.filter((r) => includes(r, scope.value, api)).slice(0, 1);
      read();
    }
    reset();
  };
  $("[data-prev]").onclick = () => {
    page--;
    drawPage();
  };
  $("[data-next]").onclick = () => {
    page++;
    drawPage();
  };
  $("[data-refresh]").onclick = refresh;
  $("[data-leave]").onclick = close;
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  const launch = button("Signal fleet", open);
  launch.className = "harbor";
  launch.title = "Read and compare real agent reports · J";
  if (window.applePi?.sql) document.querySelector("#hud").append(launch);
  window.addEventListener("keydown", (e) => {
    if (e.key === "j" && !e.metaKey && !e.altKey && !e.ctrlKey && !e.repeat && window.applePi?.sql) open();
  });
  function update() {
    const count = linked().length;
    const label = count ? (count === 1 ? "Read dispatch" : "Compare crew") : "Signal fleet";
    if (launch.textContent !== label) launch.textContent = label;
  }
  return { close, update };
}
