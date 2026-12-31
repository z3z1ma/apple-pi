import { id } from "./chalk-view.js";
import { createChalkStore } from "./chalk-store.js";
import { transfer } from "./chalk-trace-store-transfer.js";

// An editor gesture replaces an item; it never mutates a committed one.
// Share the substantial stroke buffers across sheets and undo entries,
// while making it impossible to edit a sibling's starting point in place.
function snapshot(items) {
  if (Object.isFrozen(items)) return items;
  for (const item of items) {
    if (Object.isFrozen(item)) continue;
    if (Array.isArray(item.points) && !Object.isFrozen(item.points)) {
      item.points.forEach(Object.freeze);
      Object.freeze(item.points);
    }
    if (item.source) Object.freeze(item.source);
    Object.freeze(item);
  }
  return Object.freeze(items);
}
const title = (name) =>
  String(name ?? "")
    .trim()
    .slice(0, 80)
    .toWellFormed();

export function createTraceStore(onChange) {
  let active = null,
    locked = false,
    adopting = false,
    generation = 0,
    serial = 0;
  const sheets = [],
    main = { past: [], future: [] };
  const receipts = new WeakMap();
  const draft = createChalkStore((reset) => {
    if (reset) main.past.length = main.future.length = 0;
    const refit = adopting || (reset && !active);
    adopting = false;
    changed(refit);
  });
  function changed(reset) {
    generation++;
    onChange(reset);
  }
  function free() {
    return !locked && !draft.busy;
  }
  function switchTo(sheet) {
    if (!free() || (sheet !== null && !sheets.includes(sheet))) return false;
    active = sheet;
    changed(true);
    return true;
  }
  function create(name, from = active) {
    if (!free() || (from !== null && !sheets.includes(from))) return null;
    const items = snapshot((from ?? draft).items);
    const sheet = {
      id: id(),
      name: title(name) || `Sheet ${serial + 1}`,
      revision: from ? from.revision : draft.revision,
      base: from ? from.base : items,
      items,
      past: [],
      future: [],
    };
    serial++;
    sheets.push(sheet);
    switchTo(sheet);
    return sheet;
  }
  function rename(sheet, name) {
    const next = title(name);
    if (!free() || !sheets.includes(sheet) || !next) return false;
    sheet.name = next;
    changed(false);
    return true;
  }
  function remove(sheet) {
    const at = sheets.indexOf(sheet);
    if (!free() || at < 0) return false;
    sheets.splice(at, 1);
    if (active === sheet) return switchTo(null);
    changed(false);
    return true;
  }
  function edit(next) {
    if (!active) return draft.edit(next);
    active.items = snapshot(next);
    changed(false);
  }
  function check(sheet) {
    if (!sheets.includes(sheet)) return "This sheet is no longer available.";
    if (draft.remote) return "Review shared edits in your draft first.";
    if (!free()) return "Finish editing the board first.";
    return "";
  }
  function plan(sheet, ids) {
    const at = generation;
    const source = sheets.includes(sheet) ? sheet : { items: [], base: [] };
    const { remember, ...preview } = transfer(source, draft.items, ids, receipts);
    const error = check(sheet) || preview.error;
    const next = snapshot(preview.draft);
    const valid = () => !error && at === generation && !check(sheet);
    function apply() {
      if (!valid()) return false;
      main.past.push(draft.items);
      if (main.past.length > 100) main.past.shift();
      main.future.length = 0;
      active = null;
      adopting = true;
      remember();
      draft.edit(next);
      return true;
    }
    return { ...preview, error, valid, apply };
  }
  return {
    // The comparison desk can see beneath a sheet but cannot write there.
    get draft() {
      const { items, base, revision, dirty, remote, ready } = draft;
      return { items: snapshot(items), base: snapshot(base), revision, dirty, remote, ready };
    },
    sheets,
    create,
    switchTo,
    rename,
    remove,
    plan,
    edit,
    get active() {
      return active;
    },
    get past() {
      return (active ?? main).past;
    },
    get future() {
      return (active ?? main).future;
    },
    get items() {
      return (active ?? draft).items;
    },
    get base() {
      return (active ?? draft).base;
    },
    get revision() {
      return active ? undefined : draft.revision;
    },
    get dirty() {
      return !!active || draft.dirty;
    },
    get busy() {
      return draft.busy;
    },
    get ready() {
      return !active && draft.ready;
    },
    get remote() {
      return !active && draft.remote;
    },
    get incoming() {
      return active ? undefined : draft.incoming;
    },
    get conflict() {
      return !active && draft.conflict;
    },
    get error() {
      return active ? "" : draft.error;
    },
    show: () => draft.show(),
    hide() {
      generation++;
      draft.hide();
    },
    lock(value) {
      locked = value;
      draft.lock(value);
    },
    // The publication surface has only one possible operand: the real draft.
    save: () => (active ? Promise.resolve(false) : draft.save()),
    discard: () => !active && draft.discard(),
    merge: () => !active && draft.merge(),
    keepBoth: () => !active && draft.keepBoth(),
    restoration(historical) {
      if (active) throw Error("Return to your draft first.");
      const proposal = draft.restoration(historical);
      return { ...proposal, valid: () => !active && proposal.valid() };
    },
  };
}
