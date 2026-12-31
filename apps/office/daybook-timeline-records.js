import { button, el } from "./panes.js";
import { clock, clusters, clamp } from "./daybook-timeline-layout.js";

function describe(event) {
  const name = event.kind === "deadline" ? "Due" : event.action;
  return [name, event.title].filter(Boolean).join(" · ");
}

function mark(event) {
  const flag = el("i", "dbt-mark");
  flag.dataset.kind = event.kind;
  return flag;
}

function recordRow(event, select) {
  const row = button("", () => select(event), "dbt-record");
  row.append(mark(event), el("b", "", clock(event.at)), el("span", "", describe(event)));
  row.title = describe(event);
  return row;
}

function pin(group, open) {
  const { events, top } = group;
  const first = events.find((e) => e.kind === "deadline") ?? events[0];
  const node = button("", () => open(node, events), "dbt-pin");
  const many = events.length > 1;
  node.title = many
    ? `${events.length} entries · ${clock(events[0].at)}–${clock(events.at(-1).at)}`
    : `${clock(first.at)} · ${describe(first)}`;
  node.setAttribute("aria-label", node.title);
  node.append(mark(first));
  if (many) node.append(el("b", "dbt-count", String(events.length)));
  node.append(el("span", "dbt-caption", `${clock(first.at)}  ${many ? "·  " : ""}${describe(first)}`));
  node.style.top = `${top}px`;
  return node;
}

export function records(root, roll, actions) {
  const popup = el("div", "dbt-stack");
  popup.hidden = true;
  popup.role = "group";
  popup.setAttribute("aria-label", "Timeline entries");
  root.append(popup);
  let anchor;
  function close(restore = false) {
    if (!anchor) return;
    anchor.setAttribute("aria-expanded", "false");
    if (restore) anchor.focus({ preventScroll: true });
    anchor = null;
    popup.hidden = true;
    popup.replaceChildren();
  }
  function select(event) {
    close(true);
    actions.select("event", event.id);
  }
  function open(node, events) {
    if (events.length === 1) return select(events[0]);
    if (node === anchor) return close(true);
    close();
    anchor = node;
    anchor.setAttribute("aria-expanded", "true");
    popup.replaceChildren(...events.map((event) => recordRow(event, select)));
    popup.hidden = false;
    const box = root.getBoundingClientRect(),
      rect = node.getBoundingClientRect();
    popup.style.left = `${clamp(rect.left - box.left, 4, box.width - popup.offsetWidth - 4)}px`;
    const above = rect.top - box.top - popup.offsetHeight - 4;
    popup.style.top = `${above >= 4 ? above : Math.min(rect.bottom - box.top + 4, box.height - popup.offsetHeight - 4)}px`;
    popup.scrollTop = 0;
    popup.firstElementChild.focus({ preventScroll: true });
  }
  popup.onkeydown = (e) => {
    if (e.key === "Escape") close(true);
    else if (e.key === "ArrowDown") e.target.nextElementSibling?.focus();
    else if (e.key === "ArrowUp") e.target.previousElementSibling?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  function outside(e) {
    if (!popup.contains(e.target) && !anchor?.contains(e.target)) close();
  }
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside);
  roll.onscroll = () => close();
  return {
    close,
    draw(day, events) {
      day.groups = clusters(events);
      day.rail.replaceChildren(
        ...day.groups.map((g) => {
          g.node = pin(g, open);
          return g.node;
        }),
      );
    },
    destroy() {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    },
  };
}
