// Only the macOS workspace's main frame gets a shortcut. In particular a
// sibling pane cannot register, advertise, or dismiss the global panel.
type Shortcut = { postMessage: (command: string) => Promise<unknown> };
const desktop = window as Window & { webkit?: { messageHandlers?: { applePiQuickPanel?: Shortcut } } };
export const quickKey = window === window.top ? desktop.webkit?.messageHandlers?.applePiQuickPanel : undefined;

export async function panelCommand(command: "enable" | "disable" | "status" | "return" | "stay") {
  try {
    const reply = await quickKey?.postMessage(command);
    if (reply === "enabled" || reply === "disabled" || reply === "conflict" || reply === "blocked") return reply;
  } catch {
    // Missing or rejected bridge: never pretend the system accepted the chord.
  }
  return "unavailable";
}
