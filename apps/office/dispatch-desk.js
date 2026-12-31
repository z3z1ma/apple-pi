import { el, btn } from "./dispatch-ui.js";
import { channels } from "./dispatch-tree.js";

function key(text, title, act, cls = "") {
  const b = btn(text, act, `dp-knob ${cls}`);
  b.title = title;
  return b;
}
function pressed(button, on) {
  button.setAttribute("aria-pressed", String(on));
}

export function heading(root, api) {
  const bar = el("header", "dp-masthead"),
    stamp = el("div", "dp-stamp"),
    clock = el("time"),
    dial = el("span", "dp-dial");
  dial.setAttribute("aria-hidden", "true");
  const mast = el("div", "dp-mast");
  mast.append(el("span", "", "Observatory"), el("h1", "", "Dispatch"));
  stamp.append(el("span", "", "As of"), clock);
  const live = key("Live", "Check for changes every 30 seconds while viewing the board", api.live, "dp-live");
  live.append(el("span", "", " · 30s"));
  const refresh = key("", "Refresh now", api.refresh, "dp-refresh");
  refresh.setAttribute("aria-label", "Refresh now");
  refresh.append(el("b", "", "↻"), el("span", "", "Refresh"));
  const close = key("×", "Close Dispatch · Esc", api.close, "dp-close");
  close.setAttribute("aria-label", "Close Dispatch");
  const message = el("div", "dp-warning");
  message.setAttribute("role", "status");
  bar.append(dial, mast, stamp, refresh, live, close);
  root.append(bar, message);
  function update({ readAt, busy, error, auto }) {
    pressed(live, auto);
    refresh.setAttribute("aria-disabled", String(busy));
    refresh.setAttribute("aria-busy", String(busy));
    message.textContent = error
      ? readAt
        ? "Refresh failed. Showing the last snapshot."
        : "Board unavailable. Try Refresh."
      : "";
    stamp.hidden = !readAt;
    if (!readAt) return;
    const date = new Date(readAt);
    clock.dateTime = readAt;
    clock.textContent = date.toLocaleTimeString([], {
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    stamp.title = `Snapshot · ${date.toLocaleString()}`;
    dial.style.setProperty("--hand", `${date.getHours() * 30 + date.getMinutes() / 2}deg`);
    dial.style.setProperty("--minute", `${date.getMinutes() * 6}deg`);
  }
  return update;
}
function switches(root, change) {
  const bank = el("div", "dp-switches"),
    compact = el("select", "dp-select");
  bank.setAttribute("role", "group");
  bank.setAttribute("aria-label", "Filter matching agents");
  compact.setAttribute("aria-label", "Filter matching agents");
  const buttons = channels.map(([id, label, title]) => {
    const b = key("", title, () => change(id), "dp-channel"),
      value = el("b");
    b.style.setProperty("--lamp", `var(--dp-${id})`);
    b.append(el("span", "", label), value);
    bank.append(b);
    const option = el("option");
    option.value = id;
    compact.append(option);
    return { b, value, id, label, option };
  });
  compact.onchange = () => change(compact.value);
  root.append(bank, compact);
  return (active, counts) => {
    for (const { b, value, id, label, option } of buttons) {
      pressed(b, id === active);
      value.textContent = String(counts[id]);
      option.textContent = `${label} · ${counts[id]}`;
    }
    compact.value = active;
  };
}

export function controls(root, filters, api) {
  const strip = el("div", "dp-console"),
    teamName = el("span", "dp-name");
  const team = key("", "Choose a team", api.pick, "dp-team"),
    upper = key("↑", "Parent team", api.up, "dp-up");
  team.setAttribute("aria-haspopup", "dialog");
  team.append(teamName, el("span", "", "▾"));
  const leaves = key(
    "Leaves",
    "Only agents with no crew below them on this board",
    () => {
      filters.leaves = !filters.leaves;
      api.filter();
    },
    "dp-leaves",
  );
  const leafTotal = el("span");
  leaves.append(leafTotal);
  const crumb = el("span");
  upper.append(crumb);
  const wrap = el("label", "dp-query"),
    search = el("input", "dp-field");
  search.type = "search";
  search.placeholder = "Find agent, task or ID";
  search.setAttribute("aria-label", search.placeholder);
  search.oninput = () => {
    filters.query = search.value;
    api.filter();
  };
  search.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      api.first(e.key === "Enter");
    }
  };
  wrap.append(search, el("kbd", "", "/"));
  const clear = key("Reset", "Clear filters in this team", api.reset, "dp-reset");
  strip.append(team, upper, leaves, wrap, clear);
  const update = switches(strip, (channel) => {
    filters.channel = channel;
    api.filter();
  });
  root.append(strip);
  function show({ counts, parent, scope, leafCount }) {
    const name = scope?.name ?? (filters.teamId ? "Missing team" : "All teams");
    teamName.textContent = name;
    team.title = `Choose a team · ${name}`;
    team.setAttribute("aria-label", team.title);
    upper.hidden = !filters.teamId;
    crumb.textContent = parent?.name ?? "All teams";
    leafTotal.textContent = String(leafCount);
    upper.title = parent ? `Up to ${parent.name}` : "Up to all teams";
    upper.setAttribute("aria-label", upper.title);
    pressed(leaves, filters.leaves);
    if (search.value !== filters.query) search.value = filters.query;
    clear.setAttribute("aria-disabled", String(!filters.query && !filters.leaves && filters.channel === "all"));
    update(filters.channel, counts);
  }
  return { show, search };
}
