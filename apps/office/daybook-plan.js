export const blockColors = Object.freeze(["blue", "teal", "violet", "rose", "amber"]);
export const blockLimits = Object.freeze({ title: 120, notes: 4000, ref: 2048 });

function text(label, value, limit) {
  if (typeof value !== "string" || value.length > limit) throw Error(`${label} must be at most ${limit} characters.`);
  return value;
}

function instant(ms) {
  if (!Number.isSafeInteger(ms)) return false;
  const year = new Date(ms).getFullYear();
  return year >= 1 && year <= 9999;
}

function block(id, { title, start, end, color = "blue", notes = "", ref }) {
  if (!instant(start) || !instant(end)) throw Error("Choose valid dates and times.");
  if (end - start < 60000) throw Error("Allow at least one minute for the block.");
  if (!blockColors.includes(color)) throw Error("Choose a block color.");
  const name = text("Title", title, blockLimits.title).trim();
  if (!name) throw Error("Give the block a title.");
  const item = { id, title: name, start, end, color, notes: text("Notes", notes, blockLimits.notes) };
  if (ref !== undefined) item.ref = text("Reference", ref, blockLimits.ref);
  return Object.freeze(item);
}

// Page-private. A gesture adds one history entry; unchanged blocks are shared
// across snapshots. IDs never rewind with history, even on a new branch.
export function createPlan() {
  let blocks = Object.freeze([]);
  let serial = 0;
  const past = [],
    future = [];
  function commit(next) {
    past.push(blocks);
    if (past.length > 100) past.shift();
    future.length = 0;
    blocks = Object.freeze(next.sort((a, b) => a.start - b.start || a.end - b.end));
  }
  function travel(from, to) {
    if (!from.length) return false;
    to.push(blocks);
    blocks = from.pop();
    return true;
  }
  return {
    get blocks() {
      return blocks;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    undo: () => travel(past, future),
    redo: () => travel(future, past),
    add(data) {
      const item = block(`plan-${++serial}`, data);
      commit([...blocks, item]);
      return item;
    },
    update(id, patch) {
      const old = blocks.find((b) => b.id === id);
      if (!old) throw Error("This block is no longer in the plan.");
      const next = block(id, { ...old, ...patch });
      if (JSON.stringify(next) === JSON.stringify(old)) return old;
      commit(blocks.map((b) => (b === old ? next : b)));
      return next;
    },
    remove(id) {
      const next = blocks.filter((b) => b.id !== id);
      if (next.length === blocks.length) return false;
      commit(next);
      return true;
    },
  };
}
