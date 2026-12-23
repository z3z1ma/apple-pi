import { paneGeneration } from "./pane.ts";

// A split reuses its document even for two tabs at exactly the same URL.
// Deferred commands must not land in a sibling, or after a round trip.
export function nextPaneFrame(action: () => void) {
  const generation = paneGeneration();
  requestAnimationFrame(() => {
    if (generation === paneGeneration()) action();
  });
}
