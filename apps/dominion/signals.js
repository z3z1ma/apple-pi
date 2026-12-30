// Never persist a live reading into a campaign. A save captures the mooring,
// not a claim that an agent is still at work or a decision is still pending.
const report = `WITH marks AS (SELECT value AS id FROM json_each(?))
 SELECT 'agent' AS type,a.id, CASE WHEN held THEN 'held' ELSE state END AS status
 FROM trajectories a JOIN marks m ON a.id=m.id WHERE a.retired_at IS NULL
 UNION ALL SELECT 'task',t.id,t.status FROM tasks t JOIN marks m ON t.id=m.id`;
function station(api) {
  const statuses = new Map();
  let due = 0,
    key = "",
    reading = false,
    offline = false;
  api.signal = (link) => {
    const status = offline ? "offline" : (statuses.get(link.id) ?? "…");
    const name = link.name.length > 22 ? link.name.slice(0, 21) + "…" : link.name;
    return `${name} · ${status}`;
  };
  return async () => {
    if (document.hidden || reading || !window.applePi) return;
    const marks = [...api.game.entities, ...api.game.islands].flatMap((e) => (e.link ? [e.link.id] : []));
    const query = JSON.stringify(marks);
    if (key === query && due > performance.now()) return;
    key = query;
    due = performance.now() + 12000;
    if (!marks.length) {
      statuses.clear();
      return;
    }
    reading = true;
    try {
      const rows = await applePi.sql(report, [query]);
      statuses.clear();
      for (const id of marks) statuses.set(id, "unavailable");
      for (const r of rows) statuses.set(r.id, r.status);
      offline = false;
    } catch {
      offline = true;
    } finally {
      reading = false;
    }
  };
}
function course(api, fleet) {
  const first = fleet[0];
  const point = first.orders.at(-1) ?? first;
  return api.game.islands.find((i) => i.link && Math.hypot(point.x - i.x, point.z - i.z) < i.r)?.link;
}
export function signals(api, crew) {
  const read = station(api);
  const button = document.createElement("button");
  button.hidden = true;
  document.querySelector("#hud .signals").append(button);
  let lastSave = "";
  return () => {
    read();
    if (lastSave !== api.saveStatus) {
      lastSave = api.saveStatus;
      if (!/^(New campaign|Saved )/.test(lastSave)) api.toast(lastSave);
    }
    const fleet = api.selection.filter((e) => e.ship && e.link && e.owner === 1);
    button.hidden = !fleet.length || !!api.mode;
    if (button.hidden) return;
    const task = course(api, fleet);
    const agents = fleet.map((e) => e.link);
    const to = fleet.length === 1 ? agents[0].name : `${agents.length} agents`;
    const label = `Draft orders · ${to}${task ? " → " + task.name : ""}`;
    button.textContent = label.length > 55 ? label.slice(0, 54) + "…" : label;
    button.title = label;
    button.onclick = () => crew.expedition(agents, task);
  };
}
