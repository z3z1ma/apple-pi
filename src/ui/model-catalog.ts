import { useEffect, useState } from "react";
import { models } from "./api.ts";

type Catalog = Awaited<ReturnType<typeof models>>;

export function useModelCatalog(active: boolean, revision: number | undefined) {
  const [result, setResult] = useState<{ revision: number | undefined; rows: Catalog }>();
  useEffect(() => {
    if (!active) return;
    let current = true;
    void models().then(
      (rows) => {
        if (current) setResult({ revision, rows });
      },
      () => {
        if (current) setResult({ revision, rows: [] });
      },
    );
    return () => {
      current = false;
    };
  }, [active, revision]);
  return result?.revision === revision ? result?.rows : undefined;
}

export function useLaunchCatalog(active: boolean, revision: number | undefined) {
  return useModelCatalog(active, revision) ?? [];
}
