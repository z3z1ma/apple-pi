import { id as newId } from "./chalk-view.js";

export const key = "chalkboard";
const text = (s, max) => typeof s === "string" && s.length <= max;
const coordinate = (n) => Number.isFinite(n) && Math.abs(n) <= 1e6;
const dimension = (n) => Number.isFinite(n) && n > 0 && n <= 1e5;
const index = (items) => new Map(items.map((item) => [item.id, item]));
// Comparing moved strokes across several sheets should not serialize
// thousands of samples to discover that their origins differ.
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || a.x !== b.x || a.y !== b.y) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}
const equal = (a, b) => a.length === b.length && a.every((v, i) => same(v, b[i]));

// Fail closed before publication: source bodies and transient UI fields
// must never hitch a ride on a reviewed card.
const only = (v, fields) => Object.keys(v).every((key) => fields.includes(key));
function sourceValid(s) {
  return (
    s === undefined ||
    (text(s?.ref, 2048) &&
      text(s.title, 250) &&
      text(s.kind, 64) &&
      typeof s.local === "boolean" &&
      only(s, ["ref", "title", "kind", "local"]))
  );
}
function pointValid(p) {
  return (
    Array.isArray(p) &&
    p.length === 3 &&
    coordinate(p[0]) &&
    coordinate(p[1]) &&
    Number.isFinite(p[2]) &&
    p[2] >= 0 &&
    p[2] <= 1
  );
}
function linkValid(item, cards) {
  return (
    only(item, ["id", "type", "from", "to", "relation", "text"]) &&
    cards.has(item.from) &&
    cards.has(item.to) &&
    item.from !== item.to &&
    ["supports", "disputes", "related"].includes(item.relation) &&
    text(item.text, 80)
  );
}
function itemValid(item, cards) {
  if (!item?.id || !text(item.id, 128)) return false;
  if (item.type === "link") return linkValid(item, cards);
  if (!coordinate(item.x) || !coordinate(item.y) || !text(item.color, 7) || !/^#[0-9a-f]{6}$/i.test(item.color))
    return false;
  return item.type === "card" ? cardValid(item) : strokeValid(item);
}
function cardValid(item) {
  return (
    only(item, ["id", "type", "x", "y", "w", "h", "color", "text", "source"]) &&
    dimension(item.w) &&
    dimension(item.h) &&
    text(item.text, 2000) &&
    sourceValid(item.source)
  );
}
function strokeValid(item) {
  return (
    item.type === "stroke" &&
    only(item, ["id", "type", "x", "y", "color", "marker", "points"]) &&
    typeof item.marker === "boolean" &&
    Array.isArray(item.points) &&
    item.points.length > 0 &&
    item.points.length <= 2048 &&
    item.points.every(pointValid)
  );
}
function problem(items) {
  if (!Array.isArray(items)) return "Missing board items";
  if (items.length > 1000) return "Board exceeds 1,000 items";
  const cards = new Set(items.filter((v) => v?.type === "card").map((v) => v.id));
  if (!items.every((v) => itemValid(v, cards)) || index(items).size !== items.length)
    return "Invalid board items or connections";
  if (new TextEncoder().encode(JSON.stringify({ items })).length > 3 * 1024 * 1024) return "Board exceeds 3 MiB";
  return "";
}

function copy(item, other) {
  const id = newId();
  if (item.type === "link" || item.x !== other.x || item.y !== other.y) return { ...item, id };
  return { ...item, id, x: item.x + 20, y: item.y + 20 };
}

// Private tracing sheets use the same identity, validation and copy rules.
export { index as indexItems, same as sameItem, problem as boardProblem, copy as copyItem };

// Replay only the local delta onto the latest board. An item's absence is
// a deletion, not permission to restore the rest of the old snapshot.
function combine(base, items, incoming, keepBoth) {
  const original = index(base),
    local = index(items),
    remote = index(incoming);
  const result = new Map(remote),
    copies = new Map(),
    localLinks = [];
  function add(mine, other) {
    const next = other ? copy(mine, other) : mine;
    if (other) copies.set(mine.id, next.id);
    result.set(next.id, next);
    if (next.type === "link") localLinks.push(next);
  }
  for (const id of new Set([...original.keys(), ...local.keys()])) {
    const before = original.get(id),
      mine = local.get(id),
      theirs = remote.get(id);
    if (same(mine, before) || same(mine, theirs)) continue;
    const conflict = !same(theirs, before);
    if (conflict && !keepBoth) return null;
    if (mine) add(mine, conflict && theirs);
    else if (!conflict) result.delete(id);
  }
  localLinks.forEach((link) => {
    result.set(link.id, { ...link, from: copies.get(link.from) ?? link.from, to: copies.get(link.to) ?? link.to });
  });
  return connect(result, local, remote, keepBoth);
}
function connect(result, local, remote, keepBoth) {
  // A new/edited connection on either side conflicts with removing its
  // endpoint on the other, even if no individual item had a write clash.
  for (const link of result.values()) {
    if (link.type !== "link") continue;
    for (const id of [link.from, link.to]) {
      if (result.has(id)) continue;
      const card = local.get(id) ?? remote.get(id);
      if (!keepBoth || !card) return null;
      result.set(id, card);
    }
  }
  // A restored endpoint still belongs at its original layer.
  return [...new Set([...remote.keys(), ...result.keys()])].map((id) => result.get(id)).filter(Boolean);
}

export function boardChanges(before, after) {
  const a = index(before),
    b = index(after),
    changes = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const from = a.get(id),
      to = b.get(id);
    if (!same(from, to))
      changes.push({ id, before: from, after: to, kind: !from ? "added" : to ? "changed" : "removed" });
  }
  return changes;
}

// Historical reads and the live subscription admit exactly the same schema.
export function decodeBoard(value, revision) {
  if (revision === null && value === undefined) return [];
  if (!Number.isSafeInteger(revision) || revision <= 0 || !value || !only(value, ["items"]))
    throw Error("Invalid board data");
  const invalid = problem(value.items);
  if (invalid) throw Error(invalid);
  return value.items;
}

export function createChalkStore(onChange) {
  const state = globalThis.applePi?.app?.state;
  let base = [],
    items = base,
    revision,
    pending,
    deferred,
    preview;
  let shown = false,
    locked = false,
    busy = false,
    dirty = false;
  let stop,
    retry,
    readError = "",
    saveError = "";

  function replace(snapshot, draft = snapshot.items) {
    base = snapshot.items;
    revision = snapshot.revision;
    items = draft;
    dirty = !equal(items, base);
    pending = preview = undefined;
    saveError = "";
    onChange(true);
    return true;
  }
  function refresh() {
    if (pending && !locked && !dirty) return replace(pending);
    preview = pending && combine(base, items, pending.items, false);
    onChange(false);
  }
  function receive(value, rev) {
    // Preserve the gesture preview as well as its coordinates. Even a
    // status-only redraw could replace a stroke that hasn't been committed.
    if (locked) {
      deferred = () => receive(value, rev);
      return;
    }
    let incoming;
    try {
      incoming = decodeBoard(value, rev);
    } catch (error) {
      readError = "Cannot load shared board · " + error.message;
      onChange(false);
      return;
    }
    readError = "";
    if (revision === undefined && dirty && !incoming.length) revision = rev;
    pending = rev === revision ? undefined : { items: incoming, revision: rev };
    refresh();
  }
  function pause() {
    clearTimeout(retry);
    stop?.();
    stop = undefined;
  }
  function failed() {
    if (locked) {
      deferred = failed;
      return;
    }
    readError = "Could not read shared board · Retry";
    onChange(false);
    if (shown && !busy) {
      clearTimeout(retry);
      retry = setTimeout(watch, 5000);
    }
  }
  function watch() {
    pause();
    if (!shown || busy) return;
    if (!state) {
      readError = "Local draft · Open in Apple Pi to share";
      onChange(false);
      return;
    }
    stop = state.watch(key, receive, failed);
  }
  function ready() {
    return !readError && (revision !== undefined || !!pending);
  }
  async function save() {
    if (busy || locked || !dirty || pending || !ready()) return false;
    saveError = problem(items);
    if (saveError) {
      onChange(false);
      return false;
    }
    // Stop the subscription before issuing a CAS: its in-flight read or
    // echo must never race the response. Re-subscription reads afresh.
    pause();
    busy = true;
    const sent = items;
    onChange(false);
    try {
      revision = await state.set(key, { items: sent }, revision);
      base = sent;
      dirty = !equal(items, base);
      return true;
    } catch (err) {
      if (err.status === 409) {
        try {
          const row = await state.read(key);
          receive(row.value, row.revision);
        } catch {
          failed();
        }
      } else saveError = "Could not publish · Check connection and retry";
      return false;
    } finally {
      busy = false;
      onChange(false);
      watch();
    }
  }
  return {
    show() {
      shown = true;
      watch();
    },
    hide() {
      shown = false;
      pause();
    },
    lock(value) {
      locked = value;
      if (locked) return;
      const apply = deferred;
      deferred = undefined;
      if (apply) apply();
      else if (pending) refresh();
    },
    edit(next) {
      items = next;
      dirty = !equal(items, base);
      saveError = "";
      refresh();
    },
    save,
    discard() {
      return !busy && !locked && replace(pending ?? { items: base, revision });
    },
    merge() {
      return !busy && !locked && !!preview && replace(pending, preview);
    },
    keepBoth() {
      if (busy || locked || !pending) return false;
      const merged = combine(base, items, pending.items, true);
      return !!merged && replace(pending, merged);
    },
    // Never move the publication guard backwards. Replay the private delta
    // on an old board and let the ordinary undoable editor adopt the result.
    restoration(historical) {
      if (!ready() || pending || busy || locked) throw Error("Review the latest shared board first.");
      const proposed = dirty ? combine(base, items, historical, false) : historical;
      const draft = proposed ?? combine(base, items, historical, true);
      const invalid = problem(draft);
      if (invalid) throw Error(invalid);
      const expectedItems = items,
        expectedRevision = revision;
      return {
        draft,
        conflict: !proposed,
        valid: () =>
          expectedItems === items && expectedRevision === revision && ready() && !pending && !busy && !locked,
      };
    },
    get incoming() {
      return pending;
    },
    get items() {
      return items;
    },
    get base() {
      return base;
    },
    get revision() {
      return revision;
    },
    get ready() {
      return ready();
    },
    get error() {
      return readError || saveError;
    },
    get busy() {
      return busy;
    },
    get dirty() {
      return dirty;
    },
    get remote() {
      return !!pending;
    },
    get conflict() {
      return preview === null;
    },
  };
}
