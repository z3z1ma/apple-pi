import { openable } from "./sources-library.js";
// Everything received from a decision, including previews and advice, is
// quoted as text. Only the native record can take an answer.
export function node(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
export function button(label, click, cls) {
  const b = node("button", cls, label);
  b.type = "button";
  b.onclick = click;
  return b;
}
const line = (...bits) => bits.filter(Boolean).join(" · ");
const note = (text) => node("div", "note", text);
const prose = (text) => node("div", "prose", text);
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const date = (time) => time && stamp.format(new Date(time));
const name = (author) => author && `${author.name} (${author.kind || "person"}:${author.id})`;
const byline = (author, time) => line(author?.name, date(time));
const number = (i) => String(i + 1).padStart(2, "0");
export const status = { pending: "Pending", answered: "Answered", cancelled: "Closed unanswered" };

function evidence(parent, refs) {
  if (!refs?.length) return;
  const group = node("div", "citations");
  for (const ref of refs) {
    // External URLs and shorthand are not navigable from an app frame.
    const target = ref.replace(/^elicitation:(?=\d)/, "decision:");
    const local = openable(target);
    group.append(
      local && window.applePi?.open ? button(ref, () => window.applePi.open(target), "ref") : node("code", null, ref),
    );
  }
  parent.append(group);
}
export function formatValue(field, value) {
  const label = field?.options?.find((o) => o.value === value)?.label;
  return label && label !== value ? `${label} (${value})` : String(value);
}
export function valueList(field, value) {
  const ordered = field?.kind === "ranked_choice";
  if (!Array.isArray(value)) return prose(formatValue(field, value));
  if (!value.length) return prose("[]");
  const list = node(ordered ? "ol" : "ul");
  for (const item of value) list.append(node("li", "prose", formatValue(field, item)));
  return list;
}
function values(parent, fields = [], answer) {
  const dl = node("dl");
  for (const [id, value] of Object.entries(answer)) {
    const field = fields.find((f) => f.id === id);
    const dd = node("dd");
    dd.append(valueList(field, value));
    dl.append(node("dt", null, field?.label ?? id), dd);
  }
  if (dl.childElementCount) parent.append(dl);
  else parent.append(prose("No field values submitted."));
}
function comments(parent, fields = [], feedback) {
  if (!feedback) return;
  const details = node("details");
  details.append(node("summary", null, "Feedback · separate from the answer"));
  if (feedback.rationale) details.append(prose(feedback.rationale));
  for (const [id, text] of Object.entries(feedback.fields ?? {})) {
    details.append(note(fields.find((f) => f.id === id)?.label || id), prose(text));
  }
  parent.append(details);
}
function disposition(record, choose) {
  const d = node("section", "disposition");
  if (record.revision !== record.currentRevision) {
    d.append(
      node("strong", null, "Superseded · no answer on this revision"),
      button(
        `Read revision ${record.currentRevision} · ${status[record.status]} →`,
        () => choose(record.currentRevision),
        "link",
      ),
    );
  } else if (record.status === "answered" && record.answer) {
    d.classList.add("answered");
    d.append(
      node("strong", "rubric", `Recorded answer · Revision ${record.revision}`),
      note(line(name(record.resolvedBy), date(record.resolvedAt))),
    );
    values(d, record.spec.fields, record.answer);
    comments(d, record.spec.fields, record.feedback);
  } else if (record.status === "cancelled") {
    d.append(
      node("strong", null, record.dismissed ? "Dismissed without an answer" : "Cancelled without an answer"),
      note(line(name(record.resolvedBy), date(record.resolvedAt))),
    );
  } else d.append(node("strong", null, "Awaiting an answer"), note("Open the source in Apple Pi to respond."));
  return d;
}
const kinds = {
  choice: "Single choice",
  multi_choice: "Multiple choices",
  ranked_choice: "Rank all, best first",
  text: "Text",
  number: "Number",
  boolean: "True or false",
};
export function constraints(f) {
  return line(
    kinds[f.kind],
    f.required === false ? "Optional" : "Required",
    f.min != null && `Min ${f.min}`,
    f.max != null && `Max ${f.max}`,
    f.allowCustom && "Custom allowed",
    f.id,
  );
}
function field(f, i) {
  const section = node("section", "field");
  const head = node("h4");
  head.append(node("span", "ordinal", number(i)), node("bdi", null, f.label));
  section.append(head, note(constraints(f)));
  if (f.description) section.append(prose(f.description));
  if (f.options) {
    const options = node("ol", "options");
    for (const o of f.options) {
      const item = node("li");
      item.append(node("strong", null, o.label));
      if (o.label !== o.value) item.append(node("code", null, o.value));
      if (o.description) item.append(prose(o.description));
      if (o.visual) item.append(note(`Preview in source · ${o.visual.title}`));
      options.append(item);
    }
    section.append(options);
  }
  for (const key of ["recommended", "default"]) {
    if (Object.hasOwn(f, key))
      section.append(note(key === "recommended" ? "Recommendation" : "Default"), valueList(f, f[key]));
  }
  return section;
}
function proposal(r) {
  const section = node("section", "proposal");
  const spec = r.spec;
  section.append(node("h3", null, "Proposal"));
  if (spec.description) section.append(prose(spec.description));
  if (r.hasVisual) {
    const titles = [spec.visual, ...(spec.presentations ?? [])].filter(Boolean).map((v) => v.title);
    section.append(note(line("Visuals in source", ...titles)));
  }
  // Keep untyped historical records readable without inventing fields or defaults.
  if (Array.isArray(spec.fields)) section.append(...spec.fields.map(field));
  else if (Array.isArray(spec.options)) {
    const options = node("ol", "options");
    for (const option of spec.options)
      options.append(node("li", "prose", typeof option === "string" ? option : JSON.stringify(option)));
    section.append(options);
  }
  if (spec.refs?.length) {
    section.append(node("h3", null, "Cited evidence"));
    evidence(section, spec.refs);
  }
  return section;
}
function event(parent, title, who, time, cls) {
  const item = node("li", cls);
  const head = node("h4", null, title);
  const info = note(line(who?.kind === "agent" && "Agent", who?.kind === "person" && "Person", byline(who, time)));
  if (who) info.title = name(who);
  item.append(head, info);
  parent.append(item);
  return item;
}
function contribution(list, a, fields) {
  const item = event(
    list,
    line(`Advice #${a.id}`, a.replyTo && `Reply to #${a.replyTo}`),
    a.author,
    a.createdAt,
    "advice",
  );
  if (a.advisor) item.append(note(`Advisor · ${a.advisor}`));
  item.append(prose(a.body));
  if (a.answer) {
    item.append(node("strong", "rubric", "Suggested values · not a decision"));
    values(item, fields, a.answer);
  }
  if (a.hasVisual) item.append(note(line("Visual in source", a.visualTitle)));
  for (const file of a.attachments ?? []) item.append(note(`Attachment in source · ${file.name}`));
  evidence(item, a.refs);
}
function revisionEvent(list, r, rev, choose) {
  const selected = rev.revision === r.revision;
  const item = event(
    list,
    line(`Revision ${rev.revision}`, selected && "Reading now"),
    rev.author,
    rev.createdAt,
    selected ? "here" : "",
  );
  if (!selected) item.append(prose(rev.title));
  if (rev.reason) item.append(note("Reason for revision"), prose(rev.reason));
  if (!selected) {
    const n = rev.contributionCount;
    item.append(
      button(
        line("Read this revision", n && `${n} ${n === 1 ? "contribution" : "contributions"}`),
        () => choose(rev.revision),
        "link",
      ),
    );
    return;
  }
  for (const a of r.advice) contribution(list, a, r.spec.fields);
  if (r.moreAdvice) item.append(note("More advice in source."));
}
function aftermath(list, r) {
  if (!r.resolvedAt || r.revision !== r.currentRevision) return;
  event(list, `${status[r.status]} · Revision ${r.revision}`, r.resolvedBy, r.resolvedAt, "resolved");
  for (const u of r.updates) {
    const item = event(list, `Report · ${u.kind}`, u.author, u.createdAt, "report");
    item.append(prose(u.body));
    evidence(item, [`observation:${u.id}`, ...u.refs]);
    if (u.successor) {
      item.append(note("Revisited in"));
      evidence(item, [u.successor]);
    }
  }
}
function history(r, choose) {
  const history = node("section", "history");
  const list = node("ol", "timeline");
  history.append(node("h3", null, "History"), list);
  if (r.moreRevisions) history.append(note("More revisions in source."));
  for (const rev of r.revisions) revisionEvent(list, r, rev, choose);
  aftermath(list, r);
  if (r.moreUpdates) history.append(note("More reports in source."));
  return history;
}
function masthead(r) {
  const head = node("header");
  const rev = r.revisions.find((v) => v.revision === r.revision);
  const issuer = rev?.author?.name || r.requester;
  const title = node("h2", r.title.length > 125 ? "long" : "", r.title);
  head.append(title, note(line(issuer, date(rev?.createdAt ?? r.createdAt), r.taskId && `Task #${r.taskId}`)));
  if (r.targetPerson) head.append(note(`For ${name(r.targetPerson)}`));
  return head;
}
export function sheet(r, choose) {
  const article = node("article");
  article.tabIndex = 0;
  article.setAttribute("aria-label", `Decision ${r.id}, revision ${r.revision}`);
  const page = node("div", "page");
  page.append(masthead(r), disposition(r, choose), proposal(r), history(r, choose));
  article.append(page);
  return article;
}
