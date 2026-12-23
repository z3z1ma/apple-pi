import { useMemo, useState } from "react";
import { personalKey } from "./identity.ts";
import { booleanMap, decodePreference, savePreference } from "./preferences.ts";

type Store = "apple-pi-folds" | "apple-pi-directory-folds" | "apple-pi-machine-folds";
type Saved = Record<string, boolean>;
export type IsOpen = (id: string, reveal: boolean, fallback?: boolean) => boolean;

// A jump can reveal an otherwise folded path, but never locks it open. A
// manual fold wins until the next navigation or change of the search text.
// Reload respects the persisted choice, even when a child is still selected.
export function useRailFolds(store: Store, filter: string) {
  const key = personalKey(store);
  const read = (): Saved => decodePreference(localStorage.getItem(key), booleanMap, {});
  const [saved, update] = useState(read);
  const path = location.pathname;
  const [visit, change] = useState({ path, filter, initial: true, touched: new Set<string>() });
  if (visit.path !== path || visit.filter !== filter) change({ path, filter, initial: false, touched: new Set() });
  return useMemo(() => {
    // The existing machine preference records *closed* rather than open.
    const invert = store === "apple-pi-machine-folds";
    const open: IsOpen = (id, reveal, fallback = true) => {
      const value = saved[id];
      if (reveal && !visit.touched.has(id) && (!visit.initial || value === undefined)) return true;
      return value === undefined ? fallback : invert ? !value : value;
    };
    function setMany(ids: string[], expanded: boolean) {
      if (!ids.length) return;
      const next = { ...read() };
      const touched = new Set(visit.touched);
      for (const id of ids) {
        next[id] = invert ? !expanded : expanded;
        touched.add(id);
      }
      if (store === "apple-pi-folds") savePreference(store, next);
      else localStorage.setItem(key, JSON.stringify(next));
      change({ ...visit, touched });
      update(next);
    }
    const setOpen = (id: string, expanded: boolean) => setMany([id], expanded);
    return { saved, open, setOpen, setMany };
  }, [key, store, visit, saved]);
}
