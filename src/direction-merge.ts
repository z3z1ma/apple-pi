import { isDeepStrictEqual as equal } from "node:util";
import type { DirectionReason as Reason } from "./core/tool-results.d.ts";
import type { Portable } from "./direction-markdown.ts";

function fields<T extends object>(base: T, local: T, project: T, conflicts: string[], prefix = ""): T {
  const result = { ...local };
  const keys = Object.keys({ ...base, ...local, ...project }) as (keyof T & string)[];
  for (const key of keys) {
    if (equal(project[key], base[key]) || equal(project[key], local[key])) continue;
    if (!equal(local[key], base[key])) conflicts.push(prefix + key);
    else if (Object.hasOwn(project, key)) result[key] = project[key];
    else delete result[key];
  }
  return result;
}

// Reasons have no IDs. Anchor unchanged entries first, then require a unique
// surviving phrase for each edit. Never guess from array position alone.
function align(base: Reason[], side: Reason[]) {
  const positions = base.map((r) => side.findIndex((s) => equal(r, s)));
  const anchored = new Set(positions);
  for (const [i, r] of base.entries()) {
    const exact = positions[i]!;
    if (exact >= 0) {
      if (side.findLastIndex((s) => equal(r, s)) !== exact) return;
      continue;
    }
    const matches = side.flatMap((s, j) =>
      !anchored.has(j) && (r.why === s.why || r.revisit === s.revisit) ? [j] : [],
    );
    if (matches.length !== 1) return;
    positions[i] = matches[0]!;
  }
  if (positions.some((p, i) => i > 0 && p <= positions[i - 1]!)) return;
  return {
    gap: (i: number) => side.slice((positions[i - 1] ?? -1) + 1, positions[i]),
    at: (i: number) => side[positions[i]!]!,
  };
}

// Keep each writer's order within a gap. Shared additions must agree on
// content and placement; break ties between unrelated additions local-first.
function additions(local: Reason[], project: Reason[], inserted: Set<string>) {
  const result: Reason[] = [];
  let start = 0;
  for (const r of local) {
    const index = project.findIndex((s) => r.why === s.why);
    if (index >= 0) {
      if (index < start || !equal(r, project[index])) return;
      result.push(...project.slice(start, index));
      start = index + 1;
    }
    result.push(r);
  }
  result.push(...project.slice(start));
  for (const r of result) {
    if (inserted.has(r.why)) return;
    inserted.add(r.why);
  }
  return result;
}

function reasons(base: Reason[], local: Reason[], project: Reason[], conflicts: string[]) {
  if (equal(local, project) || equal(base, project)) return local;
  if (equal(base, local)) return project;
  const left = align(base, local);
  const right = align(base, project);
  if (!left || !right) return;
  const result: Reason[] = [];
  const inserted = new Set<string>();
  for (let i = 0; i <= base.length; i++) {
    const gap = additions(left.gap(i), right.gap(i), inserted);
    if (!gap) return;
    result.push(...gap);
    if (i < base.length) result.push(fields(base[i]!, left.at(i), right.at(i), conflicts, `reasons[${i}].`));
  }
  return result;
}

function same(a: Portable, b: Portable) {
  return !!a.retired === !!b.retired && equal(a.body, b.body);
}

function identity(base: Portable | null, local: Portable, project: Portable) {
  const conflicts: string[] = [];
  if (project.slug !== local.slug || (base && base.slug !== local.slug)) conflicts.push("slug");
  if (project.body.kind !== local.body.kind || (base && base.body.kind !== local.body.kind)) conflicts.push("kind");
  return conflicts;
}

export function mergeDirection(
  base: Portable | null,
  local: Portable,
  project: Portable,
): { merged?: Portable; conflicts: string[] } {
  const conflicts = identity(base, local, project);
  if (conflicts.length) return { conflicts };
  if (same(local, project)) return { merged: local, conflicts };
  if (!base) return { conflicts: ["creation"] };
  if (same(base, local)) return { merged: project, conflicts };
  if (same(base, project)) return { merged: local, conflicts };
  if (!!base.retired !== !!local.retired || !!base.retired !== !!project.retired) return { conflicts: ["retired"] };

  const { reasons: before, ...original } = base.body;
  const { reasons: here, ...left } = local.body;
  const { reasons: there, ...right } = project.body;
  const merged = fields(original, left, right, conflicts);
  const list = reasons(before, here, there, conflicts);
  if (!list) return { conflicts: [...conflicts, "reasons"] };
  if (conflicts.length) return { conflicts };
  return { merged: { ...local, body: { ...merged, reasons: list } }, conflicts };
}
