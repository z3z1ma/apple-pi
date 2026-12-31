// Match questions by ID and options by submitted value, not label or array
// position. A renamed value is a removal and an addition even at the same index.
function index(items, identity) {
  const result = new Map(),
    counts = new Map();
  items.forEach((item, i) => {
    const id = identity(item, i);
    const repeat = counts.get(id) ?? 0;
    counts.set(id, repeat + 1);
    result.set(JSON.stringify([id, repeat]), { item, i });
  });
  return result;
}
function align(arrays, identity) {
  const [a, b] = arrays.map((list) => index(list ?? [], identity));
  return Array.from(new Set([...b.keys(), ...a.keys()]), (key) => [a.get(key), b.get(key)]);
}
function group(heading, context) {
  return { heading, context, rows: [] };
}
function add(section, label, values, style = "text") {
  if (values.every((v) => v === undefined)) return;
  section.rows.push({ label, values, style, changed: values[0] !== values[1] });
}
const literal = (value) => JSON.stringify(value);
function property(section, pair, key, label, style) {
  add(
    section,
    label,
    pair.map((v) => (style === "literal" ? literal(v?.[key]) : v?.[key])),
    style,
  );
}
function preview(section, pair, label) {
  add(
    section,
    label,
    pair.map((v) => v?.title),
  );
  add(
    section,
    `${label} content${pair[0]?.title && pair[0].title === pair[1]?.title ? " · " + pair[0].title : ""}`,
    pair.map((v) => v?.digest),
    "digest",
  );
}
function illustration(record, visual, path) {
  return visual && { title: visual.title, digest: record.visuals?.[`${path}.html`] };
}
function overview(records) {
  const section = group("Proposal");
  const specs = records.map((r) => r.spec);
  property(section, specs, "title", "Title", "title");
  property(section, specs, "description", "Context");
  property(section, specs, "options", "Original options", "literal");
  preview(
    section,
    records.map((r) => illustration(r, r.spec.visual, "$.visual")),
    "Preview",
  );
  const count = Math.max(...specs.map((s) => s.presentations?.length ?? 0));
  for (let i = 0; i < count; i++) {
    preview(
      section,
      records.map((r) => illustration(r, r.spec.presentations?.[i], `$.presentations[${i}]`)),
      `Presentation ${i + 1}`,
    );
  }
  return section;
}
const types = {
  choice: "Single choice",
  multi_choice: "Multiple choices",
  ranked_choice: "Rank all",
  boolean: "True or false",
  text: "Text",
  number: "Number",
};
function requirement(field) {
  if (!field) return;
  if (field.required === undefined) return "Required (implicit)";
  return field.required ? "Required" : "Optional";
}
function fieldSection(entries, id) {
  const fields = entries.map((e) => e?.item);
  const section = group("Question", id);
  property(section, fields, "label", "Prompt", "title");
  property(section, fields, "description", "Description");
  add(
    section,
    "Position",
    entries.map((e) => e && String(e.i + 1)),
  );
  add(
    section,
    "Response",
    fields.map((f) => f && (types[f.kind] ?? f.kind)),
  );
  add(section, "Requirement", fields.map(requirement));
  for (const [key, name] of [
    ["min", "Minimum"],
    ["max", "Maximum"],
    ["allowCustom", "Custom values"],
    ["default", "Default"],
    ["recommended", "Recommendation"],
  ]) {
    property(section, fields, key, name, "literal");
  }
  return section;
}
function optionSection(records, entries, options, id) {
  const values = options.map((o) => o?.item);
  const section = group("Option", `${id} · value ${literal((values[1] ?? values[0]).value)}`);
  property(section, values, "label", "Label");
  property(section, values, "description", "Description");
  add(
    section,
    "Position",
    options.map((o) => o && String(o.i + 1)),
  );
  preview(
    section,
    options.map(
      (o, k) => o && illustration(records[k], o.item.visual, `$.fields[${entries[k].i}].options[${o.i}].visual`),
    ),
    "Preview",
  );
  return section;
}
function evidence(records) {
  const section = group("Cited evidence");
  for (const pair of align(
    records.map((r) => r.spec.refs),
    (ref) => ref,
  )) {
    const ordinal = pair.map((p) => p && String(p.i + 1));
    const moved = pair.every(Boolean) && ordinal[0] !== ordinal[1];
    section.rows.push({
      label: moved ? `Position ${ordinal.join(" → ")}` : `Reference ${ordinal[1] ?? ordinal[0]}`,
      values: pair.map((p) => p?.item),
      style: "reference",
      changed: ordinal[0] !== ordinal[1],
      moved,
    });
  }
  return section;
}
export function plan(records) {
  const sections = [overview(records)];
  for (const entries of align(
    records.map((r) => r.spec.fields),
    (f) => f.id,
  )) {
    const id = (entries[1] ?? entries[0]).item.id;
    sections.push(fieldSection(entries, id));
    const options = entries.map((e) => e?.item.options);
    for (const pair of align(options, (o) => o.value)) sections.push(optionSection(records, entries, pair, id));
  }
  const citations = evidence(records);
  if (citations.rows.length) sections.push(citations);
  return sections;
}
