import { useEffect, useState } from "react";
import { replies } from "./api.ts";
import { readingPlace, type ReadingPlace } from "./reading-place.ts";

type Open = { entry: string | undefined; place: ReadingPlace } | undefined;
type Batch = Awaited<ReturnType<typeof replies>>;
type Item = Batch["items"][number] & { place: ReadingPlace };
export type Archive = { items: Item[]; hasMore: boolean };

// A live head can overlap several pages already in memory. Keep their bookmarks
// and older tail only if the pages meet; don't silently skip an unseen gap.
function merge(old: Archive, batch: Batch, selected: Open, before?: number): Archive {
  const known = new Map(old.items.map((item) => [item.entry, item]));
  const fresh = batch.items.map(
    (item) =>
      known.get(item.entry) ?? { ...item, place: item.entry === selected?.entry ? selected.place : readingPlace() },
  );
  if (before) return { items: [...old.items, ...fresh], hasMore: batch.hasMore };
  const tail = fresh.at(-1);
  const overlap = old.items.findIndex((item) => item.entry === tail?.entry);
  return overlap < 0
    ? { items: fresh, hasMore: batch.hasMore }
    : { items: [...fresh, ...old.items.slice(overlap + 1)], hasMore: old.hasMore };
}
export function useReplies(id: string | undefined, latest: string | undefined, selected: Open, archive: Archive) {
  const [data, set] = useState(archive);
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const index = data.items.findIndex((item) => item.entry === selected?.entry);
  const head = data.items[0]?.entry;
  const nearEnd = index < 0 || index >= data.items.length - 2;
  const before = head === latest && data.hasMore && nearEnd ? data.items.at(-1)?.seq : undefined;
  useEffect(() => {
    if (!id || !latest || (head === latest && !before)) return;
    let active = true;
    replies(id, before).then(
      (batch) => {
        if (!active) return;
        fail(false);
        set((old) => merge(old, batch, selected, before));
      },
      () => {
        if (active) fail(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, latest, head, before, attempt, selected]);
  return { data, index, error, retry: () => retry((n) => n + 1) };
}
