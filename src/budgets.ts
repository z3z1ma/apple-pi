// Optional advisory targets, never admission limits. Numbers are measured from the local record.
export type BudgetTarget = { usd?: number; responses?: number };
export type BudgetReading = {
  trajectory_id: string;
  name: string;
  usd: number | null;
  responses: number | null;
  spent: number;
  completed: number;
  unknown: number;
  in_flight: number;
};

export function validateBudget(target: BudgetTarget) {
  if (target.usd !== undefined && (!Number.isFinite(target.usd) || target.usd < 0))
    throw new Error("Budget USD must be a finite nonnegative number.");
  if (target.responses !== undefined && (!Number.isSafeInteger(target.responses) || target.responses < 0))
    throw new Error("Budget responses must be a nonnegative safe integer.");
}

export function budgetText(b: BudgetReading) {
  const money = (n: number) => `$${n.toFixed(4)}`;
  const dimensions = [
    b.usd !== null && `${money(b.spent)}/${money(b.usd)} used (${money(b.usd - b.spent)} left)`,
    b.responses !== null && `${b.completed}/${b.responses} responses (${b.responses - b.completed} left)`,
  ].filter(Boolean);
  return `${b.name} subtree: ${dimensions.join(", ")}; ${b.in_flight} in flight${b.unknown ? `; ${b.unknown} responses without recorded cost` : ""}`;
}
