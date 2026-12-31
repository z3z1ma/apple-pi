import { boardChanges, boardProblem, copyItem, indexItems, sameItem } from "./chalk-store.js";

// Removing a card requires removing its edges. A new or edited edge on
// the draft pins that card: losing either one would discard newer work.
function connections(items) {
  const incident = new Map();
  for (const link of items) {
    if (link.type !== "link") continue;
    for (const id of [link.from, link.to]) {
      if (!incident.has(id)) incident.set(id, []);
      incident.get(id).push(link);
    }
  }
  return incident;
}
function remove(ctx, { id, before }) {
  const { result, original, incident, selected, required, conflicts } = ctx;
  if (!result.has(id)) return;
  const edges = incident.get(id) ?? [];
  if (!sameItem(before, result.get(id)) || edges.some((edge) => !sameItem(edge, original.get(edge.id)))) {
    conflicts.add(id);
    return;
  }
  result.delete(id);
  for (const edge of edges) {
    result.delete(edge.id);
    if (!selected.has(edge.id)) required.add(edge.id);
  }
}

// A later pass can bring an edge to an already transferred copy. Remember
// only the exact copy, not the entire draft, and never reuse an edited one.
function previous(ctx, item) {
  const prior = ctx.receipts.get(item);
  return prior && sameItem(ctx.result.get(prior.id), prior) ? prior : null;
}
function place(ctx, source, proposed = source) {
  const { id } = source;
  const current = ctx.result.get(id),
    before = ctx.original.get(id);
  const prior = previous(ctx, source);
  if (prior && prior.from === proposed.from && prior.to === proposed.to) return prior;
  if (sameItem(proposed, current)) return current;
  let next = proposed;
  if (!sameItem(current, before) || (current && proposed !== source)) {
    ctx.conflicts.add(id);
    // A deletion remains a deletion. Bring a missing sheet item under a
    // fresh id, not by reviving its old handle in other people's work.
    next = copyItem(proposed, current ?? {});
  }
  ctx.result.set(next.id, next);
  ctx.transfers.set(source, next);
  return next;
}
function endpoint(ctx, id) {
  const card = ctx.sheet.get(id);
  if (card?.type !== "card") {
    ctx.error = "This connection is missing a card.";
    return id;
  }
  const known = ctx.transfers.get(card) ?? previous(ctx, card);
  if (known) return known.id;
  if (ctx.result.get(id)?.type === "card") return id;
  ctx.required.add(id);
  return place(ctx, card).id;
}
function connect(ctx, link) {
  const from = endpoint(ctx, link.from),
    to = endpoint(ctx, link.to);
  const target = from === link.from && to === link.to ? link : { ...link, from, to };
  place(ctx, link, target);
}
function reason({ error, conflicts }, changes, result, applied) {
  if (error) return error;
  if (!changes.length) return "Choose at least one change.";
  if (!applied.length) return conflicts.size ? "Newer work prevents these removals." : "Already in your draft.";
  return boardProblem(result);
}
export function transfer(sheet, draft, ids, receipts) {
  const changes = boardChanges(sheet.base, sheet.items);
  const selected = new Set(ids ?? changes.map((c) => c.id));
  const chosen = changes.filter((c) => selected.has(c.id));
  const ctx = {
    original: indexItems(sheet.base),
    sheet: indexItems(sheet.items),
    result: indexItems(draft),
    incident: connections(draft),
    selected,
    receipts,
    transfers: new Map(),
    required: new Set(),
    conflicts: new Set(),
  };
  // Never depend on the order of the clicks or on edges following cards
  // in storage. Only explicitly selected edits and graph dependencies move.
  for (const change of chosen) if (!change.after) remove(ctx, change);
  for (const { after } of chosen) if (after && after.type !== "link") place(ctx, after);
  for (const { after } of chosen) if (after?.type === "link") connect(ctx, after);
  const result = [...ctx.result.values()];
  const applied = boardChanges(draft, result);
  return {
    changes,
    draft: result,
    applied,
    required: ctx.required,
    conflicts: ctx.conflicts,
    error: reason(ctx, chosen, result, applied),
    remember: () => {
      for (const [source, placed] of ctx.transfers) receipts.set(source, placed);
    },
  };
}
