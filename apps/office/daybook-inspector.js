import { el, button } from "./panes.js";
import { addDays, dayKey, dayStart, formatTime } from "./daybook-time.js";
import { blockLimits } from "./daybook-plan.js";
import "./daybook-inspector.css";

const minute = 60000;
const month = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const date = new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const zoned = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset" });
const stamp = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
});
const kinds = {
  decision: "Decision",
  task: "Task",
  run: "Return",
  idea: "Idea",
  observation: "Field note",
  deadline: "Task deadline",
};
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const contains = (block, at) => block.start <= at && at < block.end;
const deadline = (item) => item.kind === "deadline";
const note = (text) => el("div", "dbi-note", text);

// Only planned blocks consume a slot. A record, even a deadline, is a point.
// createPlan sorts by start. Walk through any chain of intersecting plans.
function gap(blocks, start, duration) {
  for (const b of blocks) {
    if (b.start >= start + duration) break;
    start = Math.max(start, b.end);
  }
  return { start, end: start + duration };
}
function followUp(model, event) {
  const start = Math.ceil(model.now / (15 * minute)) * 15 * minute;
  const seed = gap(model.blocks, start, 30 * minute);
  return { ...seed, title: `Follow up: ${event.title}`.slice(0, blockLimits.title), ref: event.ref };
}
// On a clock-change day the same wall time can name two different instants.
function clock(at) {
  const day = dayKey(at);
  return dayStart(addDays(day, 1)) - dayStart(day) === 86400000 ? formatTime(at) : zoned.format(at);
}
function range({ start, end }) {
  return `${clock(start)}–${clock(end)}`;
}
function period(block) {
  const { start, end } = block;
  if (dayKey(start) !== dayKey(end))
    return `${date.format(start)} · ${clock(start)} → ${date.format(end)} · ${clock(end)}`;
  return `${date.format(start)} · ${range(block)}`;
}
function elapsed({ start, end }) {
  const mins = Math.floor((end - start) / minute);
  const hours = Math.floor(mins / 60);
  return [hours && `${hours} hr`, mins % 60 && `${mins % 60} min`].filter(Boolean).join(" ");
}
function control(text, run, style = "", key = text) {
  const b = button(text, run, "dbi-control " + style);
  b.dataset.key = key;
  return b;
}
function detail(item) {
  if (deadline(item)) return item.author ? `Target set by ${item.author}` : "Task deadline";
  if (item.kind) return [kinds[item.kind], item.action, item.author].filter(Boolean).join(" · ");
  const until = dayKey(item.start) === dayKey(item.end) ? "" : month.format(item.end) + " ";
  return `Until ${until}${formatTime(item.end)} · ${elapsed(item)}`;
}
function row(ctx, item) {
  const plan = !item.kind;
  const at = plan ? item.start : item.at;
  const slot = dayKey(at) === ctx.model.day ? formatTime(at) : `${month.format(at)}\n${formatTime(at)}`;
  const kind = plan ? "block" : "event";
  const b = control("", () => ctx.actions.select(kind, item.id), "dbi-row", `${kind}:${item.id}`);
  b.dataset.marker = plan ? item.color : item.kind;
  const copy = el("span", "dbi-copy");
  copy.append(el("bdi", "", item.title), el("small", "", detail(item)));
  b.append(el("time", "", slot), copy);
  b.title = `${plan ? period(item) : date.format(at) + " · " + stamp.format(at)}\n${item.title}`;
  return b;
}
function group(ctx, label, items) {
  if (!items.length) return;
  const section = el("section", "dbi-group");
  const title = el("h4", "", label);
  title.append(el("span", "", String(items.length)));
  section.append(title);
  let count = 0;
  function reveal(limit) {
    const batch = items.slice(count, limit);
    const rows = batch.map((item) => row(ctx, item));
    section.append(...rows);
    count += rows.length;
    if (count < items.length) {
      const size = Math.min(24, items.length - count);
      const more = control(
        `Show ${size} more`,
        () => {
          more.remove();
          ctx.limits.set(label, count + size);
          reveal(count + size)[0].focus();
        },
        "dbi-more",
        "more:" + label,
      );
      section.append(more);
    }
    return rows;
  }
  reveal(ctx.limits.get(label) ?? 6);
  ctx.body.append(section);
}
function source(ctx, ref) {
  const bar = el("div", "dbi-source");
  const thread = control("Open in Threads", () => ctx.actions.thread(ref));
  thread.title = "Read the source and explore its connections in Office";
  bar.append(thread, el("code", "", ref));
  ctx.body.append(bar);
}
function shown(ctx, items, qualifier) {
  group(ctx, "Open task deadlines" + qualifier, items.filter(deadline));
  group(
    ctx,
    "Shared records" + qualifier,
    items.filter((e) => !deadline(e)),
  );
  ctx.body.append(
    note(
      ctx.model.loading ? "Loading shared records…" : "Only visible records are listed. They don’t measure time spent.",
    ),
  );
}
function day(ctx) {
  const { model, body, actions } = ctx;
  const start = dayStart(model.day),
    end = dayStart(addDays(model.day, 1));
  const plans = model.blocks.filter((b) => overlaps(b, { start, end }));
  const items = model.events.filter((e) => start <= e.at && e.at < end);
  const top = el("div", "dbi-tools");
  top.append(el("h3", "", date.format(start)));
  if (model.view !== "day") top.append(control("Day view", () => actions.day(model.day)));
  body.append(top);
  if (!plans.length) body.append(note("No time blocks planned."));
  group(ctx, "Planned · this page", plans);
  shown(ctx, items, "");
}
function eventPage(ctx, event) {
  const { actions, body, model } = ctx;
  body.dataset.marker = event.kind;
  const status = deadline(event) ? detail(event) : [event.action, event.author].filter(Boolean).join(" · ");
  body.append(
    el("strong", "dbi-tag", kinds[event.kind]),
    el("h3", "", event.title),
    el("div", "dbi-time", `${date.format(event.at)} · ${stamp.format(event.at)}`),
    el("div", "dbi-meta", status),
  );
  if (deadline(event)) body.append(note("Current target for an open task, not a recorded outcome."));
  const bar = el("div", "dbi-tools");
  const plan = control("Plan follow-up…", () => actions.edit(followUp(ctx.latest(), event)), "dbi-primary");
  plan.title = "Draft a linked 30-minute block in the next opening in your plan";
  bar.append(plan);
  body.append(bar);
  source(ctx, event.ref);
  group(
    ctx,
    "Linked plans",
    model.blocks.filter((b) => b.ref === event.ref),
  );
  group(
    ctx,
    "Other plans at this time",
    model.blocks.filter((b) => b.ref !== event.ref && contains(b, event.at)),
  );
  group(
    ctx,
    "Also from this source",
    model.events.filter((e) => e.ref === event.ref && e.id !== event.id),
  );
  if (event.taskId)
    group(
      ctx,
      `Other items · Task ${event.taskId}`,
      model.events.filter((e) => e.taskId === event.taskId && e.ref !== event.ref),
    );
}
function conflicts(ctx, block) {
  const others = ctx.model.blocks.filter((b) => b.id !== block.id);
  const busy = others.filter((b) => overlaps(block, b));
  if (!busy.length) return;
  const next = gap(others, block.start, block.end - block.start);
  const box = el("div", "dbi-conflict");
  box.append(el("b", "", busy.length === 1 ? "Overlaps another plan" : `Overlaps ${busy.length} plans`));
  if (next.end <= dayStart(addDays(dayKey(block.start), 1))) {
    box.append(control(`Move to ${range(next)}`, () => ctx.actions.move(block.id, next)));
  }
  ctx.body.append(box);
  group(ctx, "Overlapping plans", busy);
}
function blockPage(ctx, block) {
  const { body, model, actions } = ctx;
  body.dataset.marker = block.color;
  const bar = el("div", "dbi-tools");
  bar.append(
    control("Edit…", () => actions.edit(block), "dbi-primary"),
    control("Focus…", () => actions.focus(block)),
    control("Remove…", () => actions.remove(block.id), "dbi-remove"),
  );
  body.append(
    el("strong", "dbi-tag", "Plan · private to this page"),
    el("h3", "", block.title),
    el("div", "dbi-time", period(block)),
    el("div", "dbi-meta", `${elapsed(block)} planned`),
    bar,
  );
  conflicts(ctx, block);
  if (block.notes) body.append(el("div", "dbi-notes", block.notes));
  if (block.ref) source(ctx, block.ref);
  shown(
    ctx,
    model.events.filter((e) => contains(block, e.at)),
    " in block",
  );
}
function content(ctx) {
  const { model, body } = ctx;
  const { kind, id } = model.selected;
  if (kind === "day") return day(ctx);
  if (kind === "block") {
    const block = model.blocks.find((b) => b.id === id);
    if (block) return blockPage(ctx, block);
  } else {
    const event = model.events.find((e) => e.id === id);
    if (event) return eventPage(ctx, event);
  }
  body.append(note(model.loading ? "Loading…" : "That item is no longer in view."));
}
export function daybookInspector(root, a, api, state, actions) {
  const panel = el("aside", "dbi-panel private-surface");
  panel.setAttribute("aria-label", "Daybook details");
  const head = el("div", "dbi-head");
  const back = control("‹ Day", () => actions.select("day"));
  const heading = el("b", "");
  const close = control("×", () => actions.close(), "dbi-close");
  close.setAttribute("aria-label", "Close details");
  head.append(back, heading, close);
  const body = el("div", "dbi-body");
  panel.append(head, body);
  root.append(panel);
  const agenda = new Map();
  const details = new Map();
  let agendaTop = 0;
  let model;
  function refresh(same = true) {
    const active = body.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const kind = model.selected.kind;
    const top = same ? body.scrollTop : kind === "day" ? agendaTop : 0;
    const limits = kind === "day" ? agenda : details;
    back.hidden = kind === "day";
    heading.textContent = { day: "Agenda", block: "Time block", event: "Shared item" }[kind];
    body.replaceChildren();
    delete body.dataset.marker;
    content({ model, actions, body, limits, latest: () => model });
    if (model.warning) body.append(el("div", "dbi-warning", model.warning));
    if (active) {
      const next = same && Array.from(body.querySelectorAll("button")).find((b) => b.dataset.key === active);
      (next || close).focus({ preventScroll: true });
    }
    body.scrollTop = top;
  }
  function update(next) {
    const same =
      model?.day === next.day && model.selected.kind === next.selected.kind && model.selected.id === next.selected.id;
    const redraw = !same || ["blocks", "events", "loading", "view", "warning"].some((k) => model[k] !== next[k]);
    if (model?.day !== next.day) {
      agenda.clear();
      agendaTop = 0;
    } else if (model.selected.kind === "day") agendaTop = body.scrollTop;
    if (!same) details.clear();
    model = next;
    if (redraw) refresh(same);
  }
  return {
    update,
    destroy() {
      panel.remove();
    },
  };
}
