import { validateSong } from "./bell-music.js";

const key = "bellflower/music-box";
const format = "bellflower/1";
const limit = 256;
const damaged = "Unknown music box format. Nothing was replaced.";
const full = "The box is full. No scores were removed.";
const titleHelp = "Give your score a visible title on the stand first.";
const unconfirmed = "Publication not confirmed. Refresh the box to check before trying again.";
const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
const capacity = 3 * 1024 * 1024;
const validRevision = (revision) => Number.isSafeInteger(revision) && revision > 0;

function check(ok, message = damaged) {
  if (!ok) throw new Error(message);
}
function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
// validateSong strips unknown data. Never silently strip a field or rewrite
// earlier songs when appending to an unfamiliar edition of the collection.
function exact(data, canonical) {
  if (data === canonical) return true;
  if (!canonical || typeof canonical !== "object" || !data || typeof data !== "object") return false;
  const keys = Object.keys(canonical);
  return (
    Object.keys(data).length === keys.length &&
    keys.every((k) => Object.hasOwn(data, k) && exact(data[k], canonical[k]))
  );
}
function score(song) {
  const copy = validateSong(song);
  check(
    copy.title.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}]/u.test(copy.title) && /[^\s\p{Cf}]/u.test(copy.title),
    titleHelp,
  );
  check(
    copy.tracks.some((t) => t.notes.length),
    "Add some notes on the stand first.",
  );
  return freeze(copy);
}
function unpack({ value, revision }) {
  if (revision === null && value === undefined) return { songs: [], revision };
  check(validRevision(revision));
  check(value.format === format && Array.isArray(value.songs) && value.songs.length <= limit);
  check(bytes(value) <= capacity);
  const songs = value.songs.map(score);
  check(exact(value, { format, songs }));
  return { songs, revision };
}
export async function readBox() {
  let stored;
  try {
    stored = await window.applePi.app.state.read(key);
  } catch {
    throw new Error("Can’t read shared scores. Your score is still on the stand.");
  }
  try {
    return freeze(unpack(stored));
  } catch {
    throw new Error(damaged);
  }
}
export function reviewScore(base, draft) {
  const song = score(draft);
  check(!base.songs.some((s) => exact(s, song)), "This exact score is already in the box.");
  check(base.songs.length < limit, full);
  const value = freeze({ format, songs: [song, ...base.songs] });
  check(bytes(value) <= capacity, full);
  // Only the reviewed snapshot may be sent; no live composer fields, no
  // implicit retry on a new base and no second write from a repeated click.
  let submitted = false;
  async function publish() {
    check(!submitted, unconfirmed);
    submitted = true;
    try {
      const revision = await window.applePi.app.state.set(key, value, base.revision);
      check(validRevision(revision));
      return freeze({ revision, songs: value.songs });
    } catch (error) {
      if (error?.status === 409) throw new Error("The box changed. Refresh and review your score again.");
      throw new Error(unconfirmed);
    }
  }
  return { song, publish };
}
