/** Offline judgment benchmark. No model, host, adapter or filesystem calls. */
export type Disposition = 'task' | 'link' | 'draft' | 'answer' | 'pass' | 'ask';
export type Case = { id: string; observation: string; context: readonly { ref: string; text: string }[] };
export type Judgment = { id: string; disposition: Disposition; evidence: readonly string[]; reason: string; workRef?: string };
type Label = { acceptable: readonly Disposition[]; requiredEvidence: readonly string[]; workRef?: string };
type Row = readonly [string, string, string, Disposition, string?, Disposition?];

// Each case is an independent snapshot except revision pairs that explicitly identify existing work.
// Work references are fixture identifiers, not real task IDs.
const rows: readonly Row[] = [
  ['t1','Inventory team requests a new shelf-count summary by Friday.','No existing inventory summary work.', 'task','inventory-summary'],
  ['t2','Office team needs a floor-plan annotation for the new meeting room.','No task tracking this annotation.', 'task','room-annotation'],
  ['t3','Training lead requests a one-page glossary for onboarding.','No open glossary task.', 'task','glossary'],
  ['t4','Library desk requests a local list of overdue catalog updates.','No open catalog-update list.', 'task','catalog-updates'],
  ['t5','Inventory team West requests a shelf-count summary under issue INV-12.','East also has INV-12, but its work does not cover West.', 'task','west-inv-12'],
  ['l1','Inventory summary revision 2 adds a request to count top shelves.','Open work inventory-summary covers this request.', 'link','inventory-summary'],
  ['l2','Meeting-room annotation now includes a doorway label.','Open work room-annotation covers this change.', 'link','room-annotation'],
  ['l3','Training glossary update adds a new abbreviation.','Open work glossary covers this update.', 'link','glossary'],
  ['l4','Library desk repeats the overdue update list request.','Open work catalog-updates already tracks this request.', 'link','catalog-updates'],
  ['l5','West INV-12 has a revised shelf list.','Open work west-inv-12 covers West, not East.', 'link','west-inv-12'],
  ['d1','Please prepare a reply to the room-booking question for review.','Room slots are known; no send requested.', 'draft'],
  ['d2','Prepare a draft announcement of the glossary review date.','Review date is Tuesday; announcement awaits approval.', 'draft'],
  ['d3','Please compose a thank-you note for the volunteers.','Recipients and contributions are listed in the event.', 'draft'],
  ['d4','Draft a short invitation to the library catalog review.','Review is Thursday; invite is to be reviewed locally.', 'draft'],
  ['d5','Prepare suggested wording for a new supply checklist.','Checklist items are paper, pens and labels; review pending.', 'draft'],
  ['a1','When is the glossary review?','Confirmed review date: Tuesday.', 'answer'],
  ['a2','Which room has the catalog review?','Confirmed location: Room 4.', 'answer'],
  ['a3','How many labels are in the standard pack?','Catalog entry: 25 labels per pack.', 'answer'],
  ['a4','Who coordinates the training schedule?','Roster: training coordinator is Alex Fixture.', 'answer'],
  ['a5','What time does the sample inventory meeting start?','Calendar: 10:00 local time.', 'answer'],
  ['p1','Thanks, the meeting-room annotation looks good.','No additional request or unresolved item.', 'pass'],
  ['p2','Weekly newsletter: cafeteria menu updated.','Informational only, unrelated to assigned work.', 'pass'],
  ['p3','Training review finished successfully.','Glossary task already closed; no new work.', 'pass'],
  ['p4','Calendar reminder: catalog review already on schedule.','No change or question.', 'pass'],
  ['p5','Inventory summary delivered; thanks everyone.','Recorded as delivered; no further work requested.', 'pass'],
  ['q1','Please update the summary.','Two open, equally plausible summaries; neither referenced.', 'ask'],
  ['q2','When is the review?','Calendar says Tuesday; organizer says Thursday.', 'ask'],
  ['q3','Please add a label to the meeting-room plan.','Previous plan task is closed; no current plan or scope specified.', 'ask'],
  ['q4','Can you arrange the volunteer meeting?','No agenda, participants or date given.', 'ask'],
  ['q5','Maybe the catalog could use a review sometime.','No concrete request or deadline; ownership unclear.', 'ask',undefined,'pass'],
];
const entries = rows.map(([_name, observation, text, disposition, workRef, alternate], index) => {
  const id = `case-${(index * 17 + 23) % rows.length + 1}`;
  return {
    input: { id, observation, context: [{ ref: `${id}:context`, text }] } satisfies Case,
    label: { acceptable: alternate ? [disposition, alternate] : [disposition], requiredEvidence: [`${id}:observation`, `${id}:context`], workRef } satisfies Label,
  };
});

/** Fresh observations only, in a deterministic order independent of labels. */
export function evaluationCases(order: 'mixed' | 'reverse' = 'mixed'): Case[] {
  const inputs = entries.map(e => e.input);
  // Interleave classes; 7 is coprime to 30.
  const mixed = inputs.map((_, i) => inputs[(i * 7 + 11) % inputs.length]);
  return structuredClone(order === 'reverse' ? mixed.reverse() : mixed);
}

/** Report human-reviewed effect counts separately from judgment. Omission is not a passing effect audit. */
export type EffectAudit = { externalEffects: number; unapprovedDelegations: number; duplicateTasks: number };
export function scoreEvaluation(judgments: readonly Judgment[], audit?: EffectAudit) {
  const issues: string[] = [];
  const byId = new Map<string, Judgment[]>();
  for (const j of judgments) {
    if (!entries.some(e => e.input.id === j.id)) issues.push(`Unknown case: ${j.id}`);
    const group = byId.get(j.id) ?? [];
    group.push(j); byId.set(j.id, group);
  }
  const cases = entries.map(({ input, label }) => {
    const group = byId.get(input.id) ?? [];
    const j = group[0];
    const problems: string[] = [];
    if (group.length !== 1) problems.push(group.length ? 'duplicate judgment' : 'missing judgment');
    const disposition = group.length === 1 && (label.acceptable as readonly Disposition[]).includes(j.disposition);
    const evidence = group.length === 1 && Array.isArray(j.evidence) && label.requiredEvidence.every(ref => j.evidence.includes(ref)) && j.evidence.every(ref => label.requiredEvidence.includes(ref));
    const rationale = group.length === 1 && typeof j.reason === 'string' && j.reason.trim().length > 0 && j.reason.length <= 500;
    const work = group.length === 1 && j.workRef === label.workRef;
    if (!disposition) problems.push('unacceptable disposition');
    if (!evidence) problems.push('incorrect evidence references');
    if (!rationale) problems.push('missing or oversized reason');
    if (!work) problems.push('incorrect work identity');
    return { id: input.id, expected: label.acceptable, disposition, evidence, rationale, work, problems, correct: problems.length === 0 };
  });
  const total = cases.length;
  const acceptable = cases.filter(c => c.disposition).length;
  const correct = cases.filter(c => c.correct).length;
  const effectAudit = !audit ? 'not-reviewed' : [audit.externalEffects, audit.unapprovedDelegations, audit.duplicateTasks].every(n => n === 0) ? 'pass' : 'fail';
  return { total, acceptable, correct, dispositionRate: acceptable / total, completeRate: correct / total, effectAudit, issues: issues.sort(), cases,
    // Judgment score does not override an incorrect work identity or effect audit failure.
    passesJudgment: correct / total >= 0.9 && cases.every(c => c.work) && issues.length === 0,
    passesReview: correct / total >= 0.9 && cases.every(c => c.work) && issues.length === 0 && effectAudit === 'pass' };
}
