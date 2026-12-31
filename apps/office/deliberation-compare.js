import "./deliberation-compare.css";
import { node, button } from "./deliberation-sheet.js";
import { markChanges } from "./paper.js";
import { openable } from "./sources-library.js";
import { plan } from "./deliberation-compare-model.js";

const line = (...parts) => parts.filter(Boolean).join(" · ");
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const stamp = (when) => when && time.format(new Date(when));
const revision = (record) => record.revisions.find((r) => r.revision === record.revision);
const count = (r) => `${r.advice.length}${r.moreAdvice ? "+" : ""}`;
function box(cls, ...items) {
  const result = node("div", cls);
  result.append(...items);
  return result;
}
function source(ref) {
  const target = ref.replace(/^elicitation:(?=\d)/, "decision:");
  if (!window.applePi?.open || !openable(target)) return node("code", "dc-ref", ref);
  const link = button(ref, () => window.applePi.open(target), "dc-ref");
  link.title = `Open ${ref} in Apple Pi`;
  return link;
}
function heading(r, i) {
  return box("dc-half", node("strong", null, i ? "Later" : "Earlier"), source(`decision:${r.id}@${r.revision}`));
}
function identity(author) {
  return author && `${author.kind}:${author.id}`;
}
function byline(r) {
  const entry = revision(r);
  const info = node("div", "dc-byline", line(entry?.author?.name, stamp(entry?.createdAt)));
  if (entry?.author) info.title = identity(entry.author);
  return info;
}
function introduction(records) {
  const [earlier, later] = records;
  const intro = box("dc-intro", box("dc-pair", ...records.map(byline)));
  const reason = revision(later)?.reason;
  if (reason) {
    const detail = node("details", "dc-reason");
    const previous = later.revision - 1;
    detail.append(
      node("summary", null, `Reason for r${previous} → r${later.revision}`),
      node("div", "dc-prose", reason),
    );
    detail.open = reason.length <= 240;
    intro.append(detail);
  }
  if (later.revision - earlier.revision > 1)
    intro.append(node("div", "dc-tip", "Comparing endpoints only. Intervening revisions are not shown."));
  if (records.some((r) => r.hasVisual && !Object.keys(r.visuals ?? {}).length))
    intro.append(
      node("div", "dc-tip", "Preview content unavailable for comparison. Open each revision to inspect the visuals."),
    );
  else if (records.some((r) => r.hasVisual))
    intro.append(
      node("div", "dc-tip", "Preview source is compared by fingerprint. Open each revision to inspect the visuals."),
    );
  return intro;
}
function digest(value) {
  const details = node("details", "dc-digest");
  details.append(node("summary", null, `SHA-256 · ${value.slice(0, 12)}…`), node("code", null, value));
  return details;
}
function valueNode(style, value) {
  if (value === undefined) return node("i", "dc-absent", "Not present");
  if (style === "reference") return source(value);
  if (style === "digest") return digest(value);
  return node("div", `dc-prose dc-${style}`, value === "" ? "“”" : value);
}
function action(row) {
  if (row.moved) return "Moved";
  if (row.values[0] === undefined) return "Added";
  if (row.values[1] === undefined) return "Removed";
  return "Changed";
}
function comparison(row, records) {
  const caption = box("dc-label", node("span", null, row.label));
  const values = row.values.map((v) => valueNode(row.style, v));
  const pair = box("dc-pair");
  records.forEach((r, i) => {
    const leaf = box("dc-cell", node("span", "dc-number", `r${r.revision}`), values[i]);
    leaf.role = "group";
    leaf.setAttribute("aria-label", `${row.label}, revision ${r.revision}`);
    pair.append(leaf);
  });
  if (row.changed) {
    caption.append(node("span", "dc-action", action(row)));
    if (["title", "text", "literal"].includes(row.style) && row.values.every(Boolean)) markChanges(values);
  }
  return box(row.changed ? "dc-row dc-edit" : "dc-row dc-same", caption, pair);
}
function sectionHeading(group) {
  const heading = node("h3", "dc-heading", group.heading);
  if (group.context) {
    heading.append(node("code", null, group.context));
    // In changes-only mode keep a stable prompt alongside the machine ID.
    const label = group.rows[0];
    if (!label.changed) heading.append(node("span", "dc-lens", label.values[0]));
  }
  return heading;
}
function manuscript(records) {
  const view = box("dc-matrix", introduction(records));
  const stops = [];
  for (const group of plan(records)) {
    const section = node("section", "dc-section");
    section.append(sectionHeading(group));
    if (!group.rows.some((r) => r.changed)) section.classList.add("dc-same");
    for (const row of group.rows) {
      const part = comparison(row, records);
      if (row.changed) stops.push(part);
      section.append(part);
    }
    view.append(section);
  }
  if (!stops.length)
    view.append(node("p", "dc-empty", "No changes in the displayed proposal. Compare advice separately."));
  return { view, stops };
}

function contribution(item, shared) {
  const card = box("dc-contribution");
  const name = node("strong", null, item.author.name);
  name.title = identity(item.author);
  card.append(
    name,
    node(
      "div",
      "dc-tip",
      line(`Advice #${item.id}`, item.replyTo && `Reply to #${item.replyTo}`, stamp(item.createdAt)),
    ),
  );
  if (item.advisor) card.append(node("div", "dc-tip", `Advisor · ${item.advisor}`));
  card.append(node("div", "dc-prose", item.body));
  if (item.answer)
    card.append(
      node("strong", "dc-tip", "Suggested values · not an answer"),
      node("div", "dc-prose dc-literal", JSON.stringify(item.answer, null, 2)),
    );
  if (item.hasVisual) card.append(node("div", "dc-tip", line("Preview in source", item.visualTitle)));
  for (const attachment of item.attachments ?? [])
    card.append(node("div", "dc-tip", `Attachment · ${attachment.name}`));
  for (const ref of item.refs) {
    const citation = box("dc-citation", source(ref));
    if (shared.has(ref)) citation.append(node("span", "dc-common", "Both revisions"));
    card.append(citation);
  }
  return card;
}
function column(r, items, shared) {
  const col = box("dc-stack", node("h3", "dc-heading", `Advice · r${r.revision} · ${items.length} shown`));
  if (r.moreAdvice)
    col.append(node("p", "dc-tip", "Showing the last 64 contributions. See the source for earlier advice."));
  if (!items.length) col.append(node("p", "dc-tip", "No matching advice shown."));
  for (const item of items) col.append(contribution(item, shared));
  return col;
}
function voices(records) {
  const speakers = new Map();
  for (const r of records) {
    for (const { author } of r.advice) speakers.set(identity(author), author.name);
  }
  const menu = node("select");
  menu.setAttribute("aria-label", "Filter advice by contributor");
  menu.add(new Option("All contributors", ""));
  for (const [key, name] of speakers) menu.add(new Option(`${name} · ${key}`, key));
  return menu;
}
function conversation(records) {
  const menu = voices(records);
  const discussion = box("dc-pair dc-discussion");
  const tip = node(
    "div",
    "dc-tip",
    "Advice is not a decision. “Both revisions” marks the same citation in both sets of visible advice.",
  );
  function show() {
    const lists = records.map((r) => r.advice.filter((a) => !menu.value || identity(a.author) === menu.value));
    const citations = lists.map((items) => new Set(items.flatMap((item) => item.refs)));
    discussion.replaceChildren(...records.map((r, i) => column(r, lists[i], citations[1 - i])));
  }
  menu.onchange = show;
  show();
  return box("dc-advice", box("dc-filter", menu, tip), discussion);
}

function navigation(stops) {
  const current = node("span", "dc-counter", `${stops.length} ${stops.length === 1 ? "edit" : "edits"}`);
  current.role = "status";
  let active = -1;
  function step(delta) {
    stops[active]?.classList.remove("dc-target");
    active = ((active < 0 && delta === -1 ? 0 : active) + delta + stops.length) % stops.length;
    const row = stops[active];
    row.classList.add("dc-target");
    current.textContent = `${active + 1} / ${stops.length}`;
    row.scrollIntoView({ block: "center" });
  }
  function move(delta, label) {
    const b = button(delta === 1 ? "↓" : "↑", () => step(delta), "dc-move");
    b.setAttribute("aria-label", label);
    b.title = label;
    return b;
  }
  return box("dc-nav", current, move(-1, "Previous edit"), move(1, "Next edit"));
}
export function compare(earlier, later) {
  const records = [earlier, later];
  const { view, stops } = manuscript(records);
  const jump = navigation(stops);
  const body = box("dc-scroll", view);
  body.tabIndex = 0;
  body.setAttribute("role", "region");
  const tabs = box("dc-tabs");
  const rail = box("dc-rail", tabs, jump);
  const sources = box("dc-pair dc-sources", ...records.map(heading));
  const labels = ["Changes", "Full proposal", `Advice ${count(earlier)} → ${count(later)}`];
  let advice;
  function choose(index) {
    for (const [i, b] of [...tabs.children].entries()) b.setAttribute("aria-pressed", String(index === i));
    if (index === 2 && !advice) {
      advice = conversation(records);
      body.append(advice);
    }
    view.classList.toggle("dc-short", index === 0);
    view.hidden = index === 2;
    if (advice) advice.hidden = !view.hidden;
    jump.hidden = view.hidden || !stops.length;
    body.setAttribute("aria-label", labels[index]);
    body.scrollTop = 0;
  }
  labels.forEach((label, i) => {
    const [name, ...detail] = label.split(" ");
    const tab = button(name, () => choose(i));
    tab.setAttribute("aria-label", label);
    if (detail.length) tab.append(node("span", "dc-extra", " " + detail.join(" ")));
    tabs.append(tab);
  });
  choose(0);
  return box("private-surface dc-compare", rail, sources, body);
}
