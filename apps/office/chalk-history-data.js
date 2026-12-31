import { key, decodeBoard } from "./chalk-store.js";

// Read metadata first. Keep one extra row as the predecessor of the
// oldest visible publication so a page edge never looks like a new board.
const pageSize = 40;
const list = `SELECT id AS revision, created_at, ref, value IS NULL AS removed
 FROM state_events WHERE scope=? AND key=? AND id<? ORDER BY id DESC LIMIT ${pageSize + 1}`;
const exact = `SELECT value FROM state_events WHERE scope=? AND key=? AND id=? AND ref=?`;
export async function archive() {
  const { appId } = await applePi.app.identity();
  const scope = `app:${appId}`,
    cache = new Map();
  async function older(before = Number.MAX_SAFE_INTEGER) {
    const rows = await applePi.sql(list, [scope, key, before]);
    return rows.slice(0, pageSize).map((row, i) => ({ ...row, prior: rows[i + 1] }));
  }
  async function load(row) {
    if (!row || row.removed) return [];
    const { revision, ref } = row;
    if (cache.has(revision)) return cache.get(revision);
    const [record] = await applePi.sql(exact, [scope, key, revision, ref]);
    if (!record) throw Error("Revision unavailable");
    const items = decodeBoard(JSON.parse(record.value), revision);
    cache.set(revision, items);
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    return items;
  }
  return { older, load };
}
