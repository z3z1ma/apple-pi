import { useEffect, useRef } from "react";
import { openNeeds, useDeferredNeeds, type Need } from "./attention.ts";
import { useOwners } from "./owner-snapshots.tsx";
import { networkFrame } from "./pane.ts";
import { go, paths } from "./route.ts";

// Remote needs can navigate to the owning sheet, never enter the local sheet's
// mutation handlers. Even two pending forms numbered 1 must remain distinct.
export function useAllNeeds(local: Need[]) {
  const owners = useOwners();
  const all = [...local];
  for (const [peer, { state, needs, live, deferred }] of owners) {
    if (!live) continue;
    for (const need of needs) {
      const agent = state.trajectories.find((t) => t.name === need.who);
      const address = agent ? `${peer}/${agent.id}` : peer;
      const route = agent ? paths.trajectory(agent.id) : paths.floor;
      const act = () =>
        go(paths.remote(address, `${route}?${new URLSearchParams({ need: need.key, show: crypto.randomUUID() })}`));
      all.push({
        ...need,
        peerDeferred: deferred.has(need.key),
        key: `peer:${peer}:${need.key}`,
        who: need.who ? `${need.who} · ${peer}` : peer,
        act,
      });
    }
  }
  const deferred = useDeferredNeeds(all);
  return all.sort((a, b) => Number(deferred.has(a.key)) - Number(deferred.has(b.key)) || a.at.localeCompare(b.at));
}
export function useNeedRouting(all: Need[], local: Need[]) {
  const opened = useRef("");
  useEffect(() => {
    const first = all[0];
    if (!first || local.includes(first)) return;
    function redirect(event: Event) {
      if ((event as CustomEvent).detail != null) return;
      event.stopImmediatePropagation();
      first!.act();
    }
    addEventListener("needs", redirect, true);
    return () => removeEventListener("needs", redirect, true);
  }, [all, local]);
  useEffect(() => {
    if (!networkFrame || opened.current === location.href) return;
    const key = new URLSearchParams(location.search).get("need");
    if (!key || !local.some((need) => need.key === key)) return;
    opened.current = location.href;
    openNeeds(key);
  }, [local]);
}
