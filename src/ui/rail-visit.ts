import type { MouseEvent } from "react";
import { go, openSplit, paths } from "./route.ts";

// Keep single clicks immediate, but don't leave the first click's record in Back history.
const opened = new WeakSet<HTMLButtonElement>();
export function visitAgent(record: string, id: string, peer?: string) {
  return (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    if (event.shiftKey) return openSplit(record);
    if (event.detail === 2) {
      const focus = paths.nucleus(id);
      go(peer ? paths.remote(peer, focus) : focus, opened.has(button));
      return;
    }
    const before = location.href;
    go(record);
    if (before !== location.href) opened.add(button);
    else opened.delete(button);
  };
}
