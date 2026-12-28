import { z } from "zod";
import type { TaskFile } from "./api.ts";
import { personalKey, session } from "./identity.ts";

// A local reading aid, never a host record or an input to a view. Bound both the
// number of sources and the size of each. Keep the revision even for large files.
export const sourceLimit = 512 * 1024;
const baseline = z.object({
  revision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  at: z.number().int().positive(),
  text: z.string().max(sourceLimit).nullable(),
});
export type Baseline = z.infer<typeof baseline>;
export const baselineScope = () => personalKey(`apple-pi-view-baselines:${session()?.cwd ?? ""}`);

function database(scope: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(scope, 2);
    open.onupgradeneeded = ({ oldVersion }) => {
      if (!oldVersion) {
        open.result.createObjectStore("views").createIndex("time", "at");
        return;
      }
      const views = open.transaction!.objectStore("views");
      // Move comparison baselines atomically. Never replace a newer app baseline.
      const keys = views.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result) {
          if (typeof key !== "string") continue;
          const app = key.replace(/\/instruments\/(?=[^/]+$)/, "/apps/");
          if (keys.result.includes(app)) continue;
          const prior = views.get(key);
          prior.onsuccess = () => views.add(prior.result, app);
          views.delete(key);
        }
      };
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

// The read and first capture are atomic across tabs. Only an explicit press can
// advance a baseline, and only if it still matches what that tab compared.
export async function remember(scope: string, path: string, file: TaskFile, replace?: string) {
  const db = await database(scope);
  try {
    return await new Promise<Baseline>((resolve, reject) => {
      const transaction = db.transaction("views", "readwrite");
      const views = transaction.objectStore("views");
      const read = views.get(path);
      let result: Baseline;
      read.onsuccess = () => {
        const prior = baseline.safeParse(read.result).data;
        if (prior && prior.revision !== replace) {
          result = prior;
          return;
        }
        result = { revision: file.revision, at: Date.now(), text: file.text.length <= sourceLimit ? file.text : null };
        views.put(result, path);
        const keys = views.index("time").getAllKeys();
        keys.onsuccess = () => keys.result.slice(0, -32).forEach((key) => views.delete(key));
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}
