// Shared by the instrument and the CLI. A studio is a convention over editable
// task state: don't treat another writer's JSON (or a reused id) as a valid edge.
function studioText(value, field, limit) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > limit ||
    value.includes("\0") ||
    !value.isWellFormed()
  )
    throw new Error(`${field} needs nonblank text of at most ${limit} characters.`);
}

export function studioId(value) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value))
    throw new Error("Use an id of 1–64 lowercase letters, digits, - or _, starting with a letter or digit.");
}

export function studioList(values, field, min, max, check = studioId) {
  if (!Array.isArray(values) || values.length < min || values.length > max || new Set(values).size !== values.length)
    throw new Error(`${field} needs an array of ${min}–${max} distinct entries.`);
  for (const value of values) check(value);
}

function studioLabel(value) {
  studioText(value, "Lens or trait name", 80);
  if (value.trim() !== value || /[\n\r]/.test(value)) throw new Error("Use one line with no outer spaces for labels.");
}

function studioMap(map, field, max, check) {
  if (map === undefined) return;
  if (!map || typeof map !== "object" || Array.isArray(map) || Object.keys(map).length > max)
    throw new Error(`${field} needs an object with at most ${max} entries.`);
  for (const [name, description] of Object.entries(map)) {
    check(name);
    studioText(description, `${field}.${name}`, 500);
  }
}

export function studioFields(value, fields) {
  const extra = Object.keys(value).filter((key) => !fields.includes(key));
  if (extra.length) throw new Error(`Unexpected: ${extra.join(", ")}. Fields: ${fields.join(", ")}.`);
}

// Return the ids that must point to existing candidates in this population.
export function studioTargets(value) {
  const { action, id } = value;
  studioId(id);
  const base = ["action", "id"];
  switch (action) {
    case "brief":
      studioFields(value, [...base, "title", "idea", "lenses"]);
      studioText(value.title, "title", 160);
      studioText(value.idea, "idea", 3000);
      if (value.lenses !== undefined) studioList(value.lenses, "lenses", 0, 16, studioLabel);
      return [];
    case "candidate":
      studioFields(value, [...base, "title", "idea", "traits", "parents", "sample"]);
      studioText(value.title, "title", 160);
      studioText(value.idea, "idea", 3000);
      studioMap(value.traits, "traits", 16, studioLabel);
      studioMap(value.parents, "parents", 8, studioId);
      if (value.sample !== undefined) studioText(value.sample, "sample", 8000);
      return Object.keys(value.parents ?? {});
    case "critique":
      studioFields(value, [...base, "candidate", "lens", "stance", "note"]);
      studioId(value.candidate);
      studioLabel(value.lens);
      if (!["strength", "risk", "question"].includes(value.stance))
        throw new Error("stance: strength, risk or question.");
      studioText(value.note, "note", 3000);
      return [value.candidate];
    case "selection":
      studioFields(value, [...base, "candidates", "purpose", "note"]);
      studioList(value.candidates, "candidates", 1, 16);
      studioText(value.purpose, "purpose", 160);
      studioText(value.note, "note", 3000);
      return value.candidates;
    default:
      throw new Error("Choose read, compare, brief, candidate, critique or selection.");
  }
}

function checkStudioRow(value, row, candidates) {
  const targets = studioTargets(value);
  if (row.key !== `studio/${value.id}`) throw new Error("Mismatched id.");
  for (const target of targets) {
    const pin = candidates.get(target);
    if (!pin || !row.refs.includes(pin)) throw new Error(`Missing candidate or changed pin: ${target}.`);
  }
  if (value.action === "candidate") candidates.set(value.id, row.ref);
}

export function population(rows) {
  const entries = [],
    warnings = [],
    candidates = new Map();
  for (const { value, ...row } of rows.toSorted((a, b) => a.revision - b.revision)) {
    try {
      checkStudioRow(value, row, candidates);
      entries.push({ ...row, ...value });
    } catch (error) {
      warnings.push(`Skipped ${row.ref}: ${error.message}`);
    }
  }
  return { entries: entries.reverse(), warnings };
}
