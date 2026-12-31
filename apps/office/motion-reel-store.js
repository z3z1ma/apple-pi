import { validateMovie } from "./motion-model.js";

const key = "motion/reels";
const format = "motion/1";
const maxReels = 128;
const maxBytes = 3 * 1024 * 1024;
const full = "The reel case is full. No films were removed.";
const damaged = "Can’t read this edition of the reel case. Nothing was replaced.";
const unknown = "Publication not confirmed. Refresh to check before trying again.";
const validRevision = (r) => Number.isSafeInteger(r) && r > 0;
function check(ok, message = damaged) {
  if (!ok) throw new Error(message);
}
function fits(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length <= maxBytes;
}
// Old clients must not discard fields they do not understand when appending
// a reel. Compare the full JSON tree, independent of object property order.
function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  );
}
function print(draft) {
  const movie = validateMovie(draft);
  check(/[^\s\p{Cf}]/u.test(movie.title), "Give the film a title before sharing.");
  return movie;
}
// The revision stays bound to the exact immutable shelf that was read. The
// only write capability is a one-shot submission of a reviewed snapshot.
function shelf(reels, revision) {
  const match = (movie) => reels.findIndex((reel) => equal(movie, reel));
  function review(draft) {
    const movie = print(draft);
    check(match(movie) === -1, "This film is already on the shelf.");
    check(reels.length < maxReels, full);
    const value = Object.freeze({ format, reels: Object.freeze([movie, ...reels]) });
    check(fits(value), full);
    let sent = false;
    async function publish() {
      check(!sent, unknown);
      sent = true;
      try {
        const next = await window.applePi.app.state.set(key, value, revision);
        check(validRevision(next));
        return shelf(value.reels, next);
      } catch (error) {
        if (error?.status === 409) throw new Error("The reel case changed. Refresh and review your film again.");
        throw new Error(unknown);
      }
    }
    return { movie, publish };
  }
  return { reels: Object.freeze(reels), match, review };
}
function unpack({ value, revision }) {
  if (value === undefined && revision === null) return shelf([], null);
  check(validRevision(revision));
  check(value.format === format && Array.isArray(value.reels) && value.reels.length <= maxReels && fits(value));
  const reels = Array.from(value.reels, print);
  check(equal(value, { format, reels }));
  return shelf(reels, revision);
}
export async function readReels() {
  let data;
  try {
    data = await window.applePi.app.state.read(key);
  } catch {
    throw new Error("Couldn’t reach shared reels. Your film is still in the studio.");
  }
  try {
    return unpack(data);
  } catch {
    throw new Error(damaged);
  }
}
