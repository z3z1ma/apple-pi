import { el, btn } from "./dispatch-ui.js";

function choices({ all, ranges, leaves, byId }) {
  const list = [{ name: "All teams", size: all.length, depth: 0, leaves }];
  for (const agent of all) {
    const { start, end, depth, leaves: n } = ranges.get(agent.id);
    if (end === start + 1) continue;
    const parent = byId.get(agent.parentId);
    list.push({ name: agent.name, agent, parent, depth, leaves: n, size: end - start });
  }
  return list;
}
function option(item, current, choose) {
  const { name, agent, parent, depth, size, leaves } = item;
  const button = btn("", () => choose(agent), "dp-team-choice"),
    label = el("span", "dp-team-label");
  const indent = el("span", "dp-indent", depth ? "└" : "");
  indent.setAttribute("aria-hidden", "true");
  indent.style.width = `${depth ? Math.min(depth, 5) * 12 + 10 : 0}px`;
  const line = el("span", "", name);
  if (agent) {
    const origin = parent ? `Under ${parent.name} · ` : "";
    label.append(line, el("span", "", origin + agent.id.slice(0, 8)));
    button.title = `${name} · agent:${agent.id}`;
  } else label.append(line);
  button.append(indent, label, el("b", "", String(size)), el("b", "", String(leaves)));
  if ((agent?.id ?? null) === current) button.setAttribute("aria-current", "true");
  return button;
}
function navigate(e, search, list) {
  const from = e.target === search;
  if (from && e.key === "Enter") {
    e.preventDefault();
    return list.querySelector("button")?.click();
  }
  if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  if (e.key === "ArrowUp") return ((list.contains(e.target) && e.target.previousElementSibling) || search).focus();
  (from ? list.querySelector("button") : e.target.nextElementSibling)?.focus();
}
export function pickTeam(root, data, current, onChoose) {
  const dialog = el("dialog", "dp-chooser"),
    header = el("div", "dp-choose-head"),
    search = el("input", "dp-field"),
    list = el("div", "dp-team-list");
  const items = choices(data);
  const title = "Choose a team";
  dialog.setAttribute("aria-label", title);
  header.append(
    el("h2", "", title),
    btn("Close", () => dialog.close(), "dp-knob"),
  );
  search.type = "search";
  search.placeholder = "Find a team leader by name or ID";
  search.autofocus = true;
  search.setAttribute("aria-label", search.placeholder);
  const key = el("div", "dp-team-key"),
    n = el("span");
  n.setAttribute("role", "status");
  key.append(n, el("span", "", "Crew"), el("span", "", "Leaves"));
  dialog.append(
    header,
    el(
      "p",
      "",
      "Each team includes its leader and everyone started below them. Leaves have no crew of their own on this board.",
    ),
    search,
    key,
    list,
  );
  function choose(agent) {
    dialog.close();
    onChoose(agent);
  }
  function filter() {
    const query = search.value.trim().toLowerCase();
    const matched = query
      ? items.filter((t) => t.name.toLowerCase().includes(query) || t.agent?.id.includes(query))
      : items;
    list.replaceChildren(...matched.map((t) => option(t, current, choose)));
    const count = matched.filter((t) => t.agent).length;
    n.textContent = count === 1 ? "1 team" : `${count} teams`;
    if (!matched.length)
      list.append(el("p", "", "No matching team leader. Search the board to find individual agents."));
    list.scrollTop = 0;
  }
  search.oninput = filter;
  dialog.onkeydown = (e) => {
    if (!e.isComposing) navigate(e, search, list);
  };
  dialog.onclose = () => dialog.remove();
  root.append(dialog);
  filter();
  dialog.showModal();
  list.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
}
