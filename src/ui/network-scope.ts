// Never retarget an open workspace when its nested document navigates.
function scope() {
  if (typeof window === "undefined") return null;
  const frame = window.frameElement as HTMLElement | null;
  const target = frame?.dataset?.network || new URLSearchParams(window.location.search).get("network");
  if (target !== null && !/^[a-zA-Z0-9_-]{1,64}$/.test(target)) throw new Error("Invalid network destination.");
  return target;
}
export const networkPeer = scope();
export const remoteSignInNotice =
  networkPeer &&
  `This computer and the network relay can see sign-in details. Credentials are saved on ${networkPeer}.`;
export function networkPath(path: string) {
  return networkPeer ? scopedPath(networkPeer, path) : path;
}
export function scopedPath(peer: string, path: string) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(peer)) throw new Error("Invalid network destination.");
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/"))
    throw new Error("Expected a workspace API path.");
  return `/api/network/owner/${peer}${url.pathname}${url.search}`;
}
