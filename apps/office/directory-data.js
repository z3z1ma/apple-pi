// One edition per opening: seats, states and lineage come from the same
// roster. started_by records who started someone, not a fork source or owner.
function edition({ seats, people: roster, styles }) {
  const people = new Map();
  function add(id, desk) {
    const row = roster.get(id);
    if (!row || people.has(id)) return;
    const { name, state } = row;
    people.set(id, { id, name, state, desk, style: styles[id] ?? 0 });
  }
  seats.forEach((id, i) => add(id, i + 1));
  for (const id of roster.keys()) add(id, null);
  return people;
}

function lineage(people, roster) {
  const children = new Map();
  for (const person of people.values()) {
    const starter = roster.get(person.id).started_by;
    if (!people.has(starter) || starter === person.id) continue;
    if (!children.has(starter)) children.set(starter, []);
    children.get(starter).push(person);
  }
  function family(id) {
    const starter = roster.get(id)?.started_by;
    const known = starter !== undefined && starter !== id;
    const parent = known ? (people.get(starter) ?? null) : null;
    return { parent, children: children.get(id) ?? [], known, missing: known && starter !== null && !parent };
  }
  function branch(id) {
    const ids = new Set([id]);
    // Set iteration visits additions once, even on long or cyclic paths.
    for (const member of ids) for (const child of children.get(member) ?? []) ids.add(child.id);
    return ids;
  }
  return { family, branch };
}

function rank({ name, id, state }, text, terms) {
  if (id === text) return 0;
  if (name === text) return 1;
  // Return visits the first match. A desk occupant with an incidental UUID
  // prefix shouldn't outrank a name; agent: explicitly targets IDs only.
  if (name.startsWith(text)) return 2;
  if (id.startsWith(text)) return 3;
  const matches = (term) =>
    term.startsWith("agent:")
      ? id.startsWith(term.slice(6))
      : name.includes(term) || id.includes(term) || state.includes(term);
  return terms.every(matches) ? 4 : -1;
}

export function directoryIndex(roster) {
  const people = edition(roster);
  const { family, branch } = lineage(people, roster.people);
  const entries = Array.from(people.values(), (person) => ({
    person,
    name: person.name.normalize().toLowerCase(),
    id: person.id.toLowerCase(),
    state: person.state,
  }));
  const present = new Set(entries.map((entry) => entry.state));
  const states = ["running", "waiting", "held", "idle"].filter((state) => present.has(state));
  function find(query = "", state, root) {
    const text = query.trim().normalize().toLowerCase();
    const terms = text.split(/\s+/);
    const scope = root ? branch(root) : null;
    const groups = [[], [], [], [], []];
    for (const entry of entries) {
      if (state && state !== entry.state) continue;
      if (scope && !scope.has(entry.person.id)) continue;
      const group = rank(entry, text, terms);
      if (group >= 0) groups[group].push(entry.person);
    }
    return groups.flat();
  }
  return { people, states, find, family };
}
