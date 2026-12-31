import { useMemo, useSyncExternalStore } from "react";
import { request, showRefusal } from "./api.ts";
import { personalKey } from "./identity.ts";
import { decodePreference, desktopStorage, favoriteFolderKey, preferenceChanged, stringList } from "./preferences.ts";
import { useRailSort } from "./rail-layout.tsx";

const read = () => localStorage.getItem(personalKey(favoriteFolderKey));
function subscribe(update: () => void) {
  const changed = (event: StorageEvent) => {
    if (preferenceChanged(event, favoriteFolderKey)) update();
  };
  addEventListener(favoriteFolderKey, update);
  addEventListener("storage", changed);
  return () => {
    removeEventListener(favoriteFolderKey, update);
    removeEventListener("storage", changed);
  };
}
function folders(raw: string | null) {
  return new Set(decodePreference(raw, stringList, []).filter((path) => path.startsWith("/")));
}
export function useFavoriteFolders() {
  const raw = useSyncExternalStore(subscribe, read);
  const sort = useRailSort(favoriteFolderKey);
  return useMemo(() => sort([...folders(raw)], (path) => path), [raw, sort]);
}

let writing = Promise.resolve();
export function setFavoriteFolder(path: string, favorite: boolean) {
  const paths = folders(read());
  if (favorite) paths.add(path);
  else paths.delete(path);
  const body = JSON.stringify({ folders: [...paths] });
  localStorage.setItem(personalKey(favoriteFolderKey), JSON.stringify([...paths]));
  dispatchEvent(new Event(favoriteFolderKey));
  if (!desktopStorage()) return;
  writing = writing
    .then(async () => {
      const response = await request("/api/desktop-favorite-folders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: body.length < 16384,
      });
      if (!response.ok) throw new Error(`The host answered ${response.status}.`);
    })
    .catch(() => showRefusal("Favorite folders changed in this window, but could not be saved for the next launch."));
}
