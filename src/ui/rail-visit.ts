import type { MouseEvent } from "react";
import { changeDepth } from "./nucleus/depth.ts";
import { go, openSplit, paths } from "./route.ts";

// Keep single clicks immediate, but don't leave the first click's record in Back history.
const delays = new WeakMap<HTMLButtonElement, number>();
const opened = new WeakSet<HTMLButtonElement>();
export function visitAgent(record: string, id: string, peer?: string) {
  return (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    window.clearTimeout(delays.get(button));
    if (event.shiftKey) return openSplit(record);
    if (event.detail === 2) {
      const focus = paths.nucleus(id);
      if (peer) go(paths.remote(peer, focus), opened.has(button));
      else changeDepth(focus, opened.has(button));
      return;
    }
    const before = location.href;
    // Event history occupies the top of the navigator. Opening a record
    // removes it and would put a different target under the second click.
    if (event.detail && button.closest(".rail-scroll")?.querySelector("#time-navigation")) {
      delays.set(
        button,
        window.setTimeout(() => {
          if (location.href === before) go(record);
        }, 300),
      );
      return;
    }
    go(record);
    if (before !== location.href) opened.add(button);
    else opened.delete(button);
  };
}
