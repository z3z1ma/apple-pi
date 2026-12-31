import "./dispatch.css";
import { el } from "./dispatch-ui.js";
import { loadDispatch } from "./dispatch-data.js";
import { channels, tree, view } from "./dispatch-tree.js";
import { heading, controls } from "./dispatch-desk.js";
import { pickTeam } from "./dispatch-teams.js";
import { createBoard } from "./dispatch-board.js";
import { createInspector } from "./dispatch-inspector.js";
import { createComposer } from "./dispatch-compose.js";

function monitor(root, close, receive) {
  const status = { busy: false, auto: false, error: false };
  let disposed = false,
    timer;
  const update = heading(root, { close, refresh, live });
  const dialog = () => root.querySelector("dialog[open]");
  function live() {
    status.auto = !status.auto;
    update(status);
    clearInterval(timer);
    if (status.auto) {
      timer = setInterval(() => {
        if (!document.hidden && !root.inert) refresh();
      }, 30000);
      refresh();
    }
  }
  async function refresh() {
    if (status.busy || dialog() || disposed) return;
    status.busy = true;
    update(status);
    const result = await loadDispatch().catch(() => null);
    if (disposed) return;
    status.busy = false;
    // Never replace what a person is reviewing behind a picker or a draft.
    if (!dialog()) {
      status.error = !result;
      if (result) status.readAt = result.readAt;
      update(status);
      receive(result);
    } else update(status);
  }
  return {
    refresh,
    destroy() {
      disposed = true;
      clearInterval(timer);
    },
  };
}

function shortcuts(root, search, escape) {
  function modified(e) {
    return e.altKey || e.metaKey || e.ctrlKey;
  }
  function handle(e) {
    if (root.inert || e.defaultPrevented || e.isComposing || root.querySelector("dialog[open]")) return;
    if (modified(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      escape();
    } else if (e.key === "/" && !e.target.matches("input, textarea, select")) {
      e.preventDefault();
      search();
    }
  }
  // WebKit may leave the keyboard on body after a pointer activation.
  document.addEventListener("keydown", handle);
  return () => document.removeEventListener("keydown", handle);
}
function initial(channel) {
  const key = channel?.toLowerCase();
  return { channel: channels.some(([id]) => id === key) ? key : "all", query: "", teamId: null, leaves: false };
}
function station(root, api, channel) {
  const filters = initial(channel),
    narrow = matchMedia("(width < 1000px)");
  let data = tree({ agents: [] }),
    filtered = view(data, filters),
    selectedId = null,
    detail = false;
  const watch = monitor(root, api.close, receive);
  const desk = controls(root, filters, { pick, up, filter: refine, reset, first });
  const stage = el("div", "dp-stage"),
    track = el("section", "dp-track"),
    rail = el("aside", "dp-rail"),
    notice = el("div", "dp-notice", "Reading the studio…");
  notice.setAttribute("role", "status");
  rail.tabIndex = -1;
  stage.append(track, rail);
  stage.hidden = true;
  root.append(stage, notice);
  const board = createBoard(track, { select, team, up, inspect: (a) => select(a, true) });
  const composer = createComposer(root);
  const inspector = createInspector(rail, {
    getReduced: api.getReduced,
    select,
    team,
    back,
    reveal,
    compose: (a, ctx) => composer.show(a, ctx, data.all),
  });
  const scope = () => data.byId.get(filters.teamId);
  const parent = () => data.byId.get(scope()?.parentId);
  function receive(result) {
    if (!result) {
      if (!data.readAt) notice.textContent = "No snapshot available.";
      return;
    }
    const firstRead = !data.readAt;
    data = tree(result);
    stage.hidden = false;
    filter(firstRead && !narrow.matches);
  }
  // Explicit filtering moves the slip with the results. Refresh never retargets it.
  function refine() {
    filter(true, data.byId.get(selectedId));
  }
  function filter(preselect, preferred) {
    filtered = view(data, filters);
    if (preselect)
      selectedId = preferred && filtered.agents.includes(preferred) ? preferred.id : (filtered.agents[0]?.id ?? null);
    desk.show({
      counts: filtered.counts,
      scope: scope(),
      parent: parent(),
      leafCount: filters.teamId ? (data.ranges.get(filters.teamId)?.leaves ?? 0) : data.leaves,
    });
    draw();
  }
  function draw() {
    const selected = data.byId.get(selectedId) ?? null;
    if (!selected) detail = false;
    root.classList.toggle("dp-reading", detail);
    if (!data.readAt) return;
    notice.textContent = selectedId && !selected ? "Selected agent no longer listed. Choose another agent." : "";
    const { agents } = filtered;
    board.show({ ...data, agents, selected, team: scope() ?? null, reduced: api.getReduced() });
    if (!narrow.matches || detail)
      inspector.show(selected, data.all, data.readAt, { outside: !!selected && !agents.includes(selected) });
    else inspector.show(null, data.all, data.readAt);
  }
  function select(agent, inspect = false) {
    selectedId = agent.id;
    if (inspect && narrow.matches) detail = true;
    draw();
    if (inspect && detail) rail.focus({ preventScroll: true });
  }
  function back() {
    detail = false;
    draw();
    board.focus();
  }
  function first(inspect) {
    if (!filtered.agents.length) return;
    select(filtered.agents[0], inspect);
    if (!detail) board.focus();
  }
  function team(a, preferred) {
    detail = false;
    filters.teamId = a?.id ?? null;
    filters.query = "";
    filter(true, preferred);
    board.focus();
  }
  function up() {
    team(parent(), scope());
  }
  function pick() {
    if (data.readAt) pickTeam(root, data, filters.teamId, team);
  }
  function reset() {
    Object.assign(filters, initial(), { teamId: filters.teamId });
    refine();
  }
  function reveal(agent) {
    detail = false;
    selectedId = agent.id;
    const branch = data.ranges.get(filters.teamId),
      at = data.ranges.get(selectedId).start;
    if (!branch || at < branch.start || at >= branch.end) filters.teamId = null;
    reset();
    board.focus();
  }
  function resize() {
    detail = narrow.matches && rail.contains(document.activeElement);
    draw();
  }
  function escape() {
    if (document.activeElement === desk.search && filters.query) {
      filters.query = "";
      refine();
    } else if (detail) back();
    else api.close();
  }
  function search() {
    if (detail) {
      detail = false;
      draw();
    }
    desk.search.select();
    desk.search.focus();
  }
  const detach = shortcuts(root, search, escape);
  narrow.addEventListener("change", resize);
  filter();
  watch.refresh();
  return () => {
    watch.destroy();
    detach();
    narrow.removeEventListener("change", resize);
    composer.close();
    root.querySelector("dialog[open]")?.close();
    board.destroy();
    inspector.destroy();
    root.classList.remove("dp-reading");
    root.replaceChildren();
  };
}
export function dispatch(root, api) {
  let destroy;
  return (on, channel) => {
    destroy?.();
    destroy = on ? station(root, api, channel) : null;
  };
}
