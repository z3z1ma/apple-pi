import { places } from "./places.js";

// Carry is private to this window. Pinning is an explicit, revision-guarded
// publication. Keep titles and references, never snapshot message bodies.
function pin(card, note) {
  const { ref, kind, title, local = false } = card;
  return { ref, kind, title: String(title).slice(0, 250), local: !!local, note: String(note ?? "").slice(0, 2000) };
}
function valid(card) {
  return typeof card?.ref === "string" && typeof card.title === "string" && typeof card.kind === "string";
}
export function collections({ getData, zone, notice, changed }) {
  const shelves = new Map();
  let held = [];
  const getBag = () => held;
  function carry(card) {
    if (!valid(card)) return;
    const taken = held.some((c) => c.ref === card.ref);
    held = held.filter((c) => c.ref !== card.ref);
    if (!taken) held.unshift(card);
    notice(`${taken ? "Put away" : "Carrying"} · ${card.title}`);
    changed();
  }
  function find(ref) {
    for (const [key, rows] of Object.entries(getData())) {
      if (key === "meeting") continue;
      if (!Array.isArray(rows)) continue;
      const match = rows.find((c) => c.ref === ref);
      if (match) return match;
    }
    return held.find((c) => c.ref === ref);
  }
  function getPins(id = zone()) {
    const shelf = shelves.get(id);
    if (!shelf) return [];
    return shelf.cards.map((c) => {
      const item = find(c.ref);
      return {
        ...(item ?? { body: "Open the source to inspect this reference.", subtitle: "Pinned reference", agents: [] }),
        ...c,
      };
    });
  }
  function apply(id, value, revision) {
    const cards = Array.isArray(value)
      ? value
          .filter(valid)
          .slice(0, 64)
          .map((c) => pin(c, c.note))
      : [];
    shelves.set(id, { cards, revision });
    changed();
  }
  async function edit(card, note, remove) {
    const id = zone();
    const key = `collection/${id}`;
    const shelf = shelves.get(id);
    if (!shelf) throw Error("Collection not loaded. Try again.");
    const next = shelf.cards.filter((c) => c.ref !== card.ref);
    if (!remove) next.unshift(pin(card, note));
    if (next.length > 64) throw Error("Collection full · remove a pin first");
    try {
      const rev = await applePi.app.state.set(key, next, shelf.revision);
      if (shelves.get(id) === shelf) apply(id, next, rev);
    } catch (err) {
      if (err.status !== 409) throw err;
      const { value, revision } = await applePi.app.state.read(key);
      apply(id, value, revision);
      throw Error("Another person changed this collection. Review it before trying again.");
    }
  }
  function start() {
    const state = window.applePi?.app?.state;
    if (!state?.watch) return;
    for (const { id } of places)
      state.watch(
        `collection/${id}`,
        (value, revision) => apply(id, value, revision),
        () => notice("Could not read shared collection"),
      );
  }
  return {
    start,
    carry,
    getBag,
    getPins,
    find,
    put: (card, note) => edit(card, note, false),
    remove: (card) => edit(card, "", true),
  };
}
