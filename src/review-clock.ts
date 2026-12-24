import type { Store } from "./store.ts";

// One wall clock per assignment, not per run. A restart or a second select
// must never extend a review. Deadlines are fixed at dispatch.
const minute = 60_000;
type Active = NonNullable<ReturnType<Store["activeReview"]>>;

export function requireReviewTime(store: Store, now = Date.now()) {
  const review = store.activeReview();
  if (!review || now >= Date.parse(review.started) + review.warningMinutes * minute)
    throw new Error("No investigation time remains. Give your final answer now instead of waiting.");
}

export function reviewClock(store: Store, changed: () => void, interrupt: (review: Active) => void) {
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
  function expire(review: Active) {
    const { supervisor, id } = review;
    // A live run owns its settlement. Never let a late answer become the
    // next assignment's report, or abort a replacement run by name.
    if (store.trajectoryById(supervisor)?.state === "running") return interrupt(review);
    store.transaction(() => {
      store.cancelSelect(supervisor);
      store.interruptReview(id);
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
    if (now < reportAt) return reportAt;
    if (now < expires) {
      finishSoon(review);
      return expires;
    }
    expire(review);
    return Infinity;
  };
}
