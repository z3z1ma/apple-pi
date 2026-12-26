import type { Store } from "./store.ts";

// One wall clock per assignment, not per run. A restart or a second select
// must never extend a review. Deadlines are fixed at dispatch.
const minute = 60_000;
const sample = 10_000;
const longGap = 2 * sample;
type Active = NonNullable<ReturnType<Store["activeReview"]>>;

// A Mac can run timers for a few seconds during maintenance wakes. Check
// continuity, not display state or user activity: a headless host and a silent
// foreground command both deserve supervision. Only sample while work runs.
export function patrolClock(intervalMinutes: number, working: () => boolean, check: () => void) {
  const interval = intervalMinutes * minute;
  let last = Date.now();
  let next = last + interval;
  function elapsed() {
    const now = Date.now();
    // Any dispatch path can beat the first timer after resume. Require 30 s
    // of uninterrupted ticks after a gap; another gap restarts that grace.
    if (now - last > longGap) next = Math.max(next, now + 3 * sample);
    if (now < last) next = now + interval;
    last = now;
    return now >= next;
  }
  const timer = setInterval(() => {
    if (elapsed()) check();
  }, sample);
  return {
    due: () => elapsed() && working(),
    // One workspace review covers all elapsed intervals, even if manual.
    covered() {
      next = Date.now() + interval;
    },
    stop: () => clearInterval(timer),
  };
}

export function requireReviewTime(store: Store, now = Date.now()) {
  const review = store.activeReview();
  if (!review || now >= Date.parse(review.started) + review.warningMinutes * minute)
    throw new Error("No investigation time remains. Give your final answer now instead of waiting.");
}

export function reviewClock(store: Store, changed: () => void, interrupt: (review: Active, detail: string) => void) {
  let previous: { id: number; at: number } | undefined;
  let warned: number | undefined;
  function finishSoon(review: Active) {
    const { supervisor, id } = review;
    const waiting = !!store.selectWait(supervisor);
    // Do not remove a just-armed select before its settlement trigger sees
    // it. Settlement emits a state change and checks the deadline again.
    if (waiting && store.trajectoryById(supervisor)?.state === "running") return;
    if (warned === id && !waiting) return;
    store.transaction(() => {
      if (waiting) store.cancelSelect(supervisor);
      store.addFact(
        supervisor,
        `Review #${id} has reached its report warning (${review.limitMinutes} min total limit). Report now with an ordinary final answer. Include unresolved questions; do not wait again.`,
        { wake: waiting },
      );
      if (waiting) store.taskExecution.defer(supervisor);
    });
    warned = id;
    changed();
  }
  function expire(review: Active, gap: number) {
    const { supervisor, id } = review;
    let detail = `Review #${id} exceeded ${review.limitMinutes} minutes.`;
    if (gap > longGap)
      detail += ` Deadline crossed during a ${Math.round(gap / 1000)} s gap in host checks (possible sleep).`;
    // A live run owns its settlement. Never let a late answer become the
    // next assignment's report, or abort a replacement run by name.
    if (store.trajectoryById(supervisor)?.state === "running") return interrupt(review, detail);
    store.transaction(() => {
      store.cancelSelect(supervisor);
      store.interruptReview(id, detail);
      if (store.hasPendingWake(supervisor))
        store.addFact(supervisor, `Review #${id} expired before delivery. Do not resume that assignment.`);
    });
    changed();
  }
  return (now: number) => {
    const review = store.activeReview();
    if (!review) return Infinity;
    const started = Date.parse(review.started);
    const reportAt = started + review.warningMinutes * minute;
    const expires = started + review.limitMinutes * minute;
    // Bound the silence between checks even when no other events fire. A
    // restart has no previous sample; don't infer sleep from review age.
    const gap = previous?.id === review.id && previous.at < expires ? now - previous.at : 0;
    previous = { id: review.id, at: now };
    if (now < reportAt) return Math.min(reportAt, now + sample);
    if (now < expires) {
      finishSoon(review);
      return Math.min(expires, now + sample);
    }
    expire(review, gap);
    return Infinity;
  };
}
