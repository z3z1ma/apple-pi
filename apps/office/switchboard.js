import "./switchboard.css";
import { readSwitch } from "./switch-data.js";
import { switchStage } from "./switch-stage.js";
import { switchDetail } from "./switch-detail.js";

// Only walk explicit citations and formal reply links. A shared endpoint (or a
// shared task) is not enough to turn two deliveries into a conversation.
function adjacency(edges) {
  const adjacent = new Map(edges.map((e) => [e.id, new Set()]));
  for (const edge of edges) {
    for (const id of [edge.replyTo, edge.answer, ...(edge.via ?? [])]) {
      if (!adjacent.has(id) || id === edge.id) continue;
      adjacent.get(id).add(edge.id);
      adjacent.get(edge.id).add(id);
    }
  }
  return adjacent;
}
function indexLinks(edges) {
  const adjacent = adjacency(edges);
  const traces = new Map();
  for (const [id, links] of adjacent) {
    if (!links.size || traces.has(id)) continue;
    const connected = new Set([id]);
    for (const next of connected) for (const link of adjacent.get(next)) connected.add(link);
    const trace = edges
      .filter((e) => connected.has(e.id))
      .map((e) => e.id)
      .reverse();
    for (const member of connected) traces.set(member, trace);
  }
  return traces;
}

function panel(root) {
  root.innerHTML = `<section class="swb-unit" aria-label="Switchboard">
    <div class="swb-band">
      <svg viewBox="0 0 56 40" aria-hidden="true"><path d="M6 11C26 11 29 30 50 30M6 30C26 30 29 11 50 11" fill="none" stroke="currentColor" stroke-width="3"/><g fill="#ffc66e" stroke="#49311f" stroke-width="2"><circle cx="6" cy="11" r="5"/><circle cx="50" cy="11" r="5"/><circle cx="6" cy="30" r="5"/><circle cx="50" cy="30" r="5"/></g></svg>
      <strong>Switchboard</strong>
      <span class="swb-sub">Ops &nbsp; / &nbsp; Direct deliveries</span>
      <span class="swb-grille"></span>
      <button class="swb-info" aria-expanded="false" aria-controls="swb-source">Scope</button>
      <button class="swb-refresh" title="Read a fresh snapshot">Refresh</button>
      <button class="swb-close" aria-label="Close switchboard">×</button>
    </div>
    <div id="swb-source" hidden><b>Delivery, not a read receipt.</b> Only local agent-to-agent metadata. No message bodies. Linked lines have formal replies or explicit message citations; shared participants alone never join two lines. Open counts formal requests in this sample without a recorded answer or dismissal; it does not mean overdue. <span></span></div>
    <div class="swb-tools">
      <div class="swb-keys"><button title="All delivery types">All</button><button title="Formal requests with no recorded answer in this sample">Open</button><button title="Deliveries with a recorded answer, reply or direct citation">Linked</button></div>
      <select class="swb-who" aria-label="Follow an agent"></select>
      <input type="search" class="swb-search" aria-label="Search agent, delivery type or reference" placeholder="Name, type or ref…" maxlength="160">
      <button class="swb-reset">Reset</button>
    </div>
    <div class="swb-tools swb-path" hidden>
      <button class="swb-back" aria-label="Previous by sent time">‹</button>
      <span class="swb-index" role="status"></span>
      <button class="swb-next" aria-label="Next by sent time">›</button>
      <span>By sent time · links can branch · filters paused</span>
    </div>
    <div class="swb-tabs"><button>Panel</button><button>Ticket</button></div>
    <div class="swb-bay"><div class="swb-stage"></div><div class="swb-inspect"></div><div class="swb-blank" role="status"></div></div>
    <div class="swb-jump">
      <span class="swb-count" role="status"></span>
      <select disabled class="swb-pick" aria-label="Inspect a delivery"></select>
      <button disabled class="swb-trace" title="Isolate the whole linked exchange, temporarily ignoring filters">Trace</button>
    </div>
  </section>`;
  const find = (name) => root.querySelector(`.swb-${name}`);
  const ui = Object.fromEntries(
    "info refresh close tools path index back next keys who reset search tabs bay stage inspect blank count pick trace"
      .split(" ")
      .map((name) => [name, find(name)]),
  );
  const source = root.querySelector("#swb-source");
  ui.info.onclick = () => {
    source.hidden = !source.hidden;
    ui.info.setAttribute("aria-expanded", String(!source.hidden));
  };
  ui.note = source.querySelector("span");
  return ui;
}

function directory(people) {
  const names = new Map(),
    counts = new Map();
  for (const p of people) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
  for (const p of people) {
    const extra = counts.get(p.name) > 1 ? ` · ${p.id.slice(0, 8)}` : "";
    names.set(p.id, p.name + extra + (p.retired ? " (retired)" : ""));
  }
  return names;
}
function catalog(ui, data, person) {
  const names = directory(data.people);
  const entries = [...names].sort((a, b) => a[1].localeCompare(b[1]));
  ui.who.replaceChildren(new Option("All agents", ""), ...entries.map(([id, label]) => new Option(label, id)));
  if (person && !names.has(person)) ui.who.add(new Option("Outside sample", person));
  ui.who.value = person ?? "";
  ui.note.textContent = data.note;
  const labels = new Map();
  for (const e of data.edges) labels.set(e.id, `${names.get(e.from)} → ${names.get(e.to)} · ${e.label} · ${e.ref}`);
  return { ...data, names, labels, traces: indexLinks(data.edges) };
}
function matches(edge, person, query, labels) {
  if (person && person !== edge.from && person !== edge.to) return false;
  return !query || [labels.get(edge.id), ...edge.refs].some((x) => x.toLowerCase().includes(query));
}
function filtered(ui, state, data) {
  const query = ui.search.value.trim().toLowerCase();
  const all = data.edges.filter((e) => matches(e, state.person, query, data.labels));
  const groups = [all, all.filter((e) => e.pending), all.filter((e) => data.traces.has(e.id))];
  const labels = ["All", "Open", "Linked"];
  Array.from(ui.keys.children).forEach((key, i) => {
    key.textContent = `${labels[i]} ${groups[i].length}`;
    key.setAttribute("aria-pressed", String(state.filter === i && !state.trace));
  });
  return groups[state.filter].map((e) => e.id);
}
function route(ui, trace, chain, edge) {
  ui.tools.hidden = !!trace;
  ui.path.hidden = !trace;
  if (!trace) return;
  const index = chain.indexOf(edge);
  ui.index.textContent = `Trace ${index + 1} / ${chain.length}`;
  ui.back.disabled = index === 0;
  ui.next.disabled = index === chain.length - 1;
}
function jump(ui, model, data, trace) {
  const { visible, edge, chain } = model;
  route(ui, trace, chain, edge);
  const choices = visible.map((id) => new Option(data.labels.get(id), id));
  if (!edge) choices.unshift(new Option(visible.length ? "Choose a delivery…" : "No deliveries", ""));
  ui.pick.replaceChildren(...choices);
  ui.pick.value = edge ?? "";
  ui.pick.disabled = !visible.length;
  ui.trace.disabled = !chain.length;
  ui.trace.textContent = trace ? "End trace" : `Trace${chain.length ? " " + chain.length : ""}`;
  ui.trace.setAttribute("aria-pressed", String(!!trace));
  ui.count.textContent = data.stale
    ? "Refresh failed · old sample"
    : `${visible.length} of ${data.edges.length} · sample`;
  ui.trace.title = trace
    ? "Return to the original selection and filters"
    : "Isolate the whole linked exchange, temporarily ignoring filters";
}
function noMatches(ui, data, filter) {
  if (!data.edges.length) return "No direct agent deliveries in this sample.";
  if (ui.search.value.trim() || ui.who.value) return "Nothing matches in this snapshot. Reset to see all deliveries.";
  return filter === 1
    ? "No open requests in this sample. Only formal requests count."
    : "No linked deliveries in this sample. A link needs a formal reply or an explicit citation.";
}
function empty(ui, text, loading = false) {
  ui.stage.hidden = !!text;
  ui.inspect.hidden = loading;
  ui.blank.classList.toggle("swb-loading", loading);
  ui.blank.hidden = !text;
  ui.blank.textContent = text;
}
function activate(ui, ticket) {
  ui.bay.classList.toggle("swb-ticket-open", ticket);
  Array.from(ui.tabs.children).forEach((button, i) => button.setAttribute("aria-pressed", String(!!i === ticket)));
}

export function switchboard(root, api) {
  const ui = panel(root);
  // trace stores the edge to return to when the temporary view is closed.
  const state = { person: null, edge: null, trace: null, filter: 0 };
  const stage = switchStage(ui.stage, { onEdge, onPerson, getReduced: api.getReduced });
  const detail = switchDetail(ui.inspect, { onEdge, onPerson, api });
  let data,
    epoch = 0;
  function paint() {
    if (!data) return;
    const visible = state.trace ? data.traces.get(state.edge) : filtered(ui, state, data);
    if (!visible.includes(state.edge)) state.edge = state.person ? null : (visible[0] ?? null);
    const model = {
      names: data.names,
      people: data.people,
      edges: data.edges,
      visible,
      person: state.trace ? null : state.person,
      edge: state.edge,
      chain: data.traces.get(state.edge) ?? [],
    };
    jump(ui, model, data, state.trace);
    empty(ui, visible.length ? "" : noMatches(ui, data, state.filter));
    if (visible.length) stage.show(model);
    detail.show(model);
  }
  function filter(which) {
    state.trace = null;
    state.filter = which;
    paint();
  }
  function clear() {
    ui.search.value = ui.who.value = "";
    state.person = null;
    state.filter = 0;
    state.trace = null;
  }
  function step(by) {
    const chain = data.traces.get(state.edge);
    state.edge = chain[chain.indexOf(state.edge) + by];
    paint();
  }
  function onEdge(id) {
    if (!data?.labels.has(id)) return;
    if (!state.trace && !filtered(ui, state, data).includes(id)) clear();
    state.edge = id;
    activate(ui, true);
    paint();
  }
  function onPerson(id, keepFilters = false) {
    if (!keepFilters) clear();
    state.person = id || null;
    ui.who.value = id ?? "";
    state.edge = null;
    activate(ui, false);
    paint();
  }
  async function refresh() {
    const token = ++epoch;
    ui.bay.inert = ui.refresh.disabled = true;
    ui.refresh.textContent = "Reading…";
    if (!data) empty(ui, "Reading delivery metadata…", true);
    const result = await readSwitch().catch(() => null);
    if (token !== epoch) return;
    ui.bay.inert = ui.refresh.disabled = false;
    ui.refresh.textContent = "Refresh";
    if (!result || result.error) {
      if (data) {
        data.stale = true;
        paint();
      } else empty(ui, "Delivery records unavailable. Try Refresh.", true);
      return;
    }
    data = catalog(ui, result, state.person);
    if (!data.traces.get(state.edge)?.includes(state.trace)) state.trace = null;
    paint();
  }
  ui.close.onclick = () => api.close();
  ui.refresh.onclick = refresh;
  ui.reset.onclick = () => onPerson(null);
  ui.search.onkeydown = (e) => {
    if (e.key !== "Escape" || !ui.search.value) return;
    e.preventDefault();
    ui.search.value = "";
    filter(state.filter);
  };
  ui.search.oninput = () => filter(state.filter);
  ui.who.onchange = () => onPerson(ui.who.value, true);
  ui.pick.onchange = () => onEdge(ui.pick.value);
  ui.next.onclick = () => step(1);
  ui.back.onclick = () => step(-1);
  ui.trace.onclick = () => {
    if (state.trace) {
      state.edge = state.trace;
      state.trace = null;
    } else state.trace = state.edge;
    activate(ui, false);
    paint();
  };
  Array.from(ui.keys.children).forEach((button, i) => (button.onclick = () => filter(i)));
  Array.from(ui.tabs.children).forEach((button, i) => (button.onclick = () => activate(ui, !!i)));
  return (on, id) => {
    if (!on) {
      epoch++;
      detail.close();
      return;
    }
    if (id) {
      clear();
      state.person = id;
      state.edge = null;
    }
    activate(ui, false);
    refresh();
  };
}
