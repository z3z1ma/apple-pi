import "./deliberation-rehearsal.css";
import { button, constraints, formatValue, node, valueList } from "./deliberation-sheet.js";

// Two scratch columns, never a form or a candidate answer. Keep all marks
// in memory by exact proposal; even identical field IDs don't cross revisions.
const sides = ["A", "B"];
const key = (r) => `decision:${r.id}@${r.revision}`;
const blank = () => ({ marks: new Map(), writing: new Map(), reason: "" });
const empty = (plan) => !plan.marks.size && !plan.writing.size && !plan.reason;
function picks(plan, field) {
  const text = plan.writing.get(field.id) ?? "";
  const selected = plan.marks.get(field.id) ?? [];
  if (field.kind === "choice" && selected.length) return selected;
  const extra = field.kind === "multi_choice" ? text.split("\n") : [text];
  return [...selected, ...extra.filter((s) => s.trim())];
}
function warning(field, items) {
  if (!items.length) return field.required === false ? "Optional" : "Open";
  if (field.kind === "ranked_choice" && items.length !== field.options.length)
    return `Ranked ${items.length} of ${field.options.length}`;
  if (field.kind === "multi_choice" && new Set(items).size !== items.length) return "Duplicate choices";
  if (!["number", "multi_choice"].includes(field.kind)) return "";
  return limits(field, field.kind === "number" ? Number(items[0]) : items.length);
}
function limits(field, n) {
  if (!Number.isFinite(n)) return "Not a number";
  if (n < field.min) return `Below ${field.min}`;
  if (n > (field.max ?? 100) && field.kind === "multi_choice") return `Over ${field.max ?? 100} choices`;
  if (n > field.max) return `Above ${field.max}`;
  return "";
}
function describe(field, items) {
  const caution = warning(field, items);
  const labels = items.map((v, i) => {
    const text = formatValue(field, v);
    return field.kind === "ranked_choice" ? `${i + 1}. ${text}` : text;
  });
  if (caution) labels.push(`[${caution}]`);
  return labels.join(" · ");
}
function summary(r, plans) {
  if (!plans || plans.every(empty)) return "";
  const lines = [`Hypothetical alternatives for ${key(r)} — not a decision or authorization.`];
  plans.forEach((plan, i) => {
    if (empty(plan)) return;
    lines.push(`\nTrial ${sides[i]}`);
    for (const field of r.spec.fields) {
      const items = picks(plan, field);
      if (items.length) lines.push(`${field.label} [${field.id}]: ${describe(field, items)}`);
    }
    if (plan.reason) lines.push(`Reasoning: ${plan.reason}`);
  });
  return lines.join("\n");
}
function mark(plan, f, value) {
  const values = plan.marks.get(f.id) ?? [];
  const many = f.kind === "ranked_choice" || f.kind === "multi_choice";
  const next = values.includes(value) ? values.filter((v) => v !== value) : [...(many ? values : []), value];

  if (next.length) plan.marks.set(f.id, next);
  else plan.marks.delete(f.id);
}
function alternative(field, option, plans, refresh) {
  const row = node("div", "test-row");
  const label = node("div", "test-label");
  label.append(node("strong", null, option.label));
  if (typeof option.value === "string" && option.value !== option.label) label.append(node("code", null, option.value));
  if (option.description) label.append(node("p", null, option.description));
  row.append(label);
  const buttons = plans.map((plan, i) => {
    const b = button(
      sides[i],
      () => {
        mark(plan, field, option.value);
        refresh();
      },
      "token",
    );
    b.dataset.side = sides[i];
    b.setAttribute("aria-label", `Trial ${sides[i]} · ${field.label} · ${option.label}`);
    row.append(b);
    return b;
  });
  function sync() {
    buttons.forEach((b, i) => {
      const order = plans[i].marks.get(field.id)?.indexOf(option.value) ?? -1;
      b.setAttribute("aria-pressed", String(order >= 0));
      if (field.kind === "ranked_choice") b.textContent = order < 0 ? sides[i] : `${sides[i]}${order + 1}`;
    });
  }
  return { row, sync };
}
function writing(group, field, plans, refresh) {
  const pair = node("div", "test-pair");
  const custom = field.allowCustom && field.kind === "multi_choice";
  const controls = plans.map((plan, i) => {
    const label = node("label", null, sides[i]);
    const input = node(field.kind === "number" ? "input" : "textarea");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 12000;
    if (field.kind === "number") input.inputMode = "decimal";
    input.placeholder = custom ? "Other choices, one per line" : field.allowCustom ? "Other choice" : field.label;
    input.setAttribute("aria-label", `Trial ${sides[i]} · ${input.placeholder}`);
    input.oninput = () => {
      if (field.kind === "choice") plan.marks.delete(field.id);
      if (input.value) plan.writing.set(field.id, input.value);
      else plan.writing.delete(field.id);
      refresh();
    };
    label.append(input);
    pair.append(label);
    return input;
  });
  group.append(pair);
  return () =>
    controls.forEach((input, i) => {
      const value = plans[i].writing.get(field.id) ?? "";
      if (input.value !== value) input.value = value;
      const ignored = field.kind === "choice" && value && plans[i].marks.has(field.id);
      input.classList.toggle("inactive", !!ignored);
      input.title = ignored ? "Not used · edit to use this instead" : "";
    });
}
function optionSet(field) {
  if (field.kind !== "boolean") return field.options ?? [];
  return [
    { label: "True", value: true },
    { label: "False", value: false },
  ];
}
function experiment(field, plans, changed) {
  const group = node("section", "test-field");
  group.append(node("h3", null, field.label), node("small", null, constraints(field)));
  if (field.description) group.append(node("p", null, field.description));
  if (field.kind === "ranked_choice")
    group.append(node("p", null, "Pick in order, best first. Pick again to remove a rank."));
  const refresh = () => {
    sync();
    changed();
  };
  const syncs = optionSet(field).map((o) => {
    const { row, sync } = alternative(field, o, plans, refresh);
    group.append(row);
    return sync;
  });
  if (!syncs.length || field.allowCustom) syncs.push(writing(group, field, plans, refresh));
  const hint = node("div", "test-hint");
  group.append(hint);
  function sync() {
    for (const update of syncs) update();
    const notes = plans.map((plan, i) => {
      const other = field.kind === "choice" && plan.marks.has(field.id) && plan.writing.has(field.id);
      const text = other ? "Custom text set aside" : warning(field, picks(plan, field));
      return text && `${sides[i]}: ${text}`;
    });
    hint.textContent = notes.filter(Boolean).join(" · ");
  }
  sync();
  return group;
}
function reasoning(plans, changed) {
  const section = node("section", "test-field");
  const pair = node("div", "test-pair");
  section.append(node("h3", null, "What would change your mind?"), pair);
  plans.forEach((plan, i) => {
    const label = node("label", null, sides[i]);
    const input = node("textarea");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 4000;
    input.placeholder = "Assumptions, trade-offs, open questions…";
    input.setAttribute("aria-label", `Reasoning for trial ${sides[i]}`);
    input.value = plan.reason;
    input.oninput = () => {
      plan.reason = input.value;
      changed();
    };
    label.append(input);
    pair.append(label);
  });
  return section;
}
// Show only explicit, structured suggestions for this exact question. A
// comment mentioning an option isn't a vote, and a default isn't advice.
function context(block, field, r) {
  const voices = r.advice.filter((item) => item.answer && Object.hasOwn(item.answer, field.id));
  const panel = node("details", "test-context");
  function add(label, value) {
    if (value === undefined) return;
    panel.append(node("small", null, label), valueList(field, value));
  }
  add("Requester's recommendation", field.recommended);
  add("Default in proposal", field.default);
  for (const item of voices) add(`Advice #${item.id} · ${item.author.name}`, item.answer[field.id]);
  if (panel.childElementCount) {
    panel.prepend(node("summary", null, "Suggestions · not decisions"));
    if (r.moreAdvice) panel.append(node("small", null, "Earlier advice in source."));
    block.append(panel);
  }
}
function comparison(f, inputs) {
  if (inputs.every((items) => !items.length)) return "Not explored";
  const normalized = inputs.map((items) => (f.kind === "multi_choice" ? items.toSorted() : items));
  return JSON.stringify(normalized[0]) === JSON.stringify(normalized[1]) ? "Same in both trials" : "Different";
}
function review(r, plans) {
  const report = node("div", "test-review");
  for (const f of r.spec.fields) {
    const block = node("section", "test-field");
    const inputs = plans.map((p) => picks(p, f));
    const pair = node("div", "test-pair");
    block.append(node("h3", null, f.label), node("small", null, comparison(f, inputs)), pair);
    for (const [i, items] of inputs.entries()) pair.append(node("div", null, `${sides[i]} · ${describe(f, items)}`));
    context(block, f, r);
    report.append(block);
  }
  const reasons = node("div", "test-pair");
  plans.forEach((p, i) => reasons.append(node("div", null, `${sides[i]} · ${p.reason || "No reasoning noted"}`)));
  report.append(node("h3", null, "Reasoning"), reasons);
  return report;
}
function workshop(r, plans, body, footer, notebook) {
  const intro = node("div", "test-intro");
  if (r.revision !== r.currentRevision)
    intro.append(node("small", null, `Earlier proposal · now at revision ${r.currentRevision}`));
  intro.append(
    node("h2", null, r.title),
    node("p", null, "Choose ideas for A and B. Nothing is submitted. Trials stay in this window until reload."),
  );
  if (r.spec.description) {
    const context = node("details");
    context.append(node("summary", null, "Proposal context"), node("p", null, r.spec.description));
    intro.append(context);
  }
  let reviewing = false;
  let position = 0;
  let undo;
  const clear = button(
    "Clear trials",
    () => {
      if (undo) {
        plans.splice(0, 2, ...undo);
        undo = null;
      } else {
        undo = plans.splice(0, 2, blank(), blank());
      }
      draw();
    },
    "test-clear",
  );
  intro.append(clear);
  const toggle = button(
    "Review both",
    () => {
      if (!reviewing) position = body.scrollTop;
      reviewing = !reviewing;
      draw();
      if (!reviewing) body.scrollTop = position;
    },
    "test-review-key",
  );
  const copy = button("Copy A to B", () => {
    plans[1] = structuredClone(plans[0]);
    draw();
  });
  copy.title = "Start B with a copy of A while B is blank";
  const changed = () => {
    if (!plans.every(empty)) undo = null;
    clear.textContent = undo ? "Restore trials" : "Clear trials";
    clear.disabled = !undo && plans.every(empty);
    copy.disabled = empty(plans[0]) || !empty(plans[1]);
  };
  function draw() {
    const fields = r.spec.fields;
    toggle.textContent = reviewing ? "Keep exploring" : "Review both";
    body.replaceChildren(intro);
    if (reviewing) body.append(review(r, plans));
    else body.append(...fields.map((f) => experiment(f, plans, changed)), reasoning(plans, changed));
    changed();
    body.scrollTop = 0;
  }
  footer.append(copy, toggle, button("Notebook →", notebook));
  draw();
}
export function rehearsals(root) {
  const data = new Map();
  const dialog = node("dialog", "private-surface trials");
  dialog.setAttribute("aria-label", "Try alternatives privately");
  root.append(dialog);
  function close() {
    dialog.close();
    dialog.replaceChildren();
  }
  dialog.onclose = () => {
    if (!dialog.open) dialog.replaceChildren();
  };
  function open(r, notes) {
    const ref = key(r);
    if (!data.has(ref)) data.set(ref, [blank(), blank()]);
    const title = node("div", "test-bar");
    const body = node("div", "test-scroll");
    body.tabIndex = 0;
    const footer = node("div", "test-bar");
    title.append(node("strong", null, "Private trials"), node("code", null, ref), button("Back", close));
    dialog.replaceChildren(title, body, footer);
    workshop(r, data.get(ref), body, footer, () => {
      close();
      notes();
    });
    dialog.showModal();
  }
  return { open, close, summary: (r) => summary(r, data.get(key(r))) };
}
