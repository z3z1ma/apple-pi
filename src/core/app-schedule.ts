import type { AppSchedule, DayPlan } from "./page-api.d.ts";

export function interval(ms: number) {
  for (const [size, unit] of [
    [86400000, "day"],
    [3600000, "hour"],
    [60000, "minute"],
    [1000, "second"],
  ] as const) {
    if (ms % size === 0) return ms === size ? `Every ${unit}` : `Every ${ms / size} ${unit}s`;
  }
  return `Every ${ms} ms`;
}

export function intervalLabel(minutes: number) {
  if (minutes === 60) return "Hourly";
  return interval(minutes * 60000);
}
function planLabel(plan: DayPlan) {
  if (!plan) return "Off";
  if ("times" in plan) return plan.times.join(", ");
  if (!("from" in plan)) return intervalLabel(plan.every);
  const outside = plan.outside ? intervalLabel(plan.outside).toLowerCase() : "off";
  return `${intervalLabel(plan.every)} ${plan.from}–${plan.to}, ${outside} outside`;
}
export function scheduleLabel(schedule: AppSchedule) {
  return `Weekdays: ${planLabel(schedule.weekdays)} · Weekends: ${planLabel(schedule.weekends)}`;
}
