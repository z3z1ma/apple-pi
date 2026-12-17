import assert from "node:assert/strict";
import { test } from "node:test";
import { recordTail } from "../src/ui/record-tail.ts";

test("activity refreshes coalesce, revisit outstanding calls and ignore a late answer after navigation", async () => {
  const ids: number[] = [];
  const data = [
    { id: 2, pending: false },
    { id: 4, pending: true },
    { id: 9, pending: false },
  ];
  const published: (typeof data)[] = [];
  const reader = recordTail(
    async (after) => {
      ids.push(after);
      return data.filter((row) => row.id > after);
    },
    (row) => row.pending,
    (rows) => published.push(rows),
  );
  await Promise.all([reader.refresh(), reader.refresh(), reader.refresh()]);
  assert.deepEqual(ids, [0, 2]);
  data[1] = { id: 4, pending: false };
  await reader.refresh();
  assert.deepEqual(published.at(-1), data);
  data.push({ id: 12, pending: true });
  const late = reader.refresh();
  reader.close();
  await late;
  assert.deepEqual(ids, [0, 2, 2, 9]);
  assert.equal(published.at(-1)?.length, 3);
});
