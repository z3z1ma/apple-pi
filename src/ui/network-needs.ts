import { showRefusal } from "./api.ts";
import { preferenceId } from "./preferences.ts";
import { useRailSort } from "./rail-layout.tsx";
import { useEffect, useMemo, useRef } from "react";
import { openNeeds, useDeferredNeeds, type Need } from "./attention.ts";
import { indexOf } from "./facts.ts";
import { useOwners } from "./owner-snapshots.tsx";
import { networkFrame } from "./pane.ts";
import { go, paths } from "./route.ts";

// Remote needs can navigate to the owning sheet, never enter the local sheet's
// mutation handlers. Even two pending forms numbered 1 must remain distinct.
function mergedNeeds(local: Need[], owners: ReturnType<typeof useOwners>) {
  const all = [...local];
  for (const [peer, { state, needs, live, deferred }] of owners) {
    if (!live) continue;
    for (const need of needs) {
      const agent = need.who === null ? undefined : indexOf(state).byName.get(need.who);
      const address = agent ? `${peer}/${agent.id}` : peer;
      const route = agent ? paths.trajectory(agent.id) : paths.home;
      const act = () =>
        go(
          paths.remote(
            address,
            `${route}?${new URLSearchParams({ need: need.key, match: preferenceId(need.identity), show: crypto.randomUUID() })}`,
          ),
        );
      all.push({
        ...need,
        peerDeferred: deferred.has(need.key),
        key: `peer:${peer}:${need.key}`,
        who: need.who ? `${need.who} · ${peer}` : peer,
        act,
      });
    }
  }
  return all.sort((a, b) => a.at.localeCompare(b.at));
}

export function useAllNeeds(local: Need[]) {
  const owners = useOwners();
  const all = useMemo(() => mergedNeeds(local, owners), [local, owners]);
  const deferred = useDeferredNeeds(all);
  const active = useRailSort("needs");
  const later = useRailSort("deferred");
  return useMemo(
    () => [
      ...active(
        all.filter((n) => !deferred.has(n.key)),
        (n) => n.key,
      ),
      ...later(
        all.filter((n) => deferred.has(n.key)),
        (n) => n.key,
      ),
    ],
    [all, deferred, active, later],
  );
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
    const params = new URLSearchParams(location.search);
    const key = params.get("need");
    if (!key) return;
    const item = local.find((need) => need.key === key);
    const match = params.get("match");
    if (!match && !item) return;
    opened.current = location.href;
    // The owning frame may be newer than the roster that dispatched the click.
    if (!item || (match && match !== preferenceId(item.identity))) {
      showRefusal("This request changed or is no longer available. Check Needs you for current requests.");
      return;
    }
    openNeeds(key);
  }, [local, location.href]);
}
