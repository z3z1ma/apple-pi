import { go, paths } from "./route.ts";

// The header's back affordance and system Back should reach the same visit.
// A deep link (or a jump from elsewhere) has no such history entry.
export function openAgentBrowser() {
  document.querySelector<HTMLElement>("#drawer:popover-open")?.hidePopover();
  if (history.state?.fromAgents && location.pathname !== paths.agents) history.back();
  else go(paths.agents);
}
