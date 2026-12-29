// Only the component kit in a sandboxed app has applePi. A split or a remote
// workspace can itself be an iframe, but it owns its own interactive surfaces.
const page = window as unknown as {
  applePi?: unknown;
  applePiKit?: { ask: (message: object) => Promise<string | undefined> };
};
export const framed = !!page.applePi;
export type PanelKind = "git" | "terminal" | "patch" | "attachment" | "agent";
export function requestPanel(kind: "git" | "terminal", request: unknown) {
  return page.applePiKit!.ask({ type: "apple-pi:panel", kind, request });
}
