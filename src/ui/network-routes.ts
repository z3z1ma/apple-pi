import { isAgentId, paths, place } from "./route.ts";

// The outer URL addresses a machine (and optionally an immutable agent).
// The inner route is a separate namespace: its panel, tabs, root, entry, etc.
// must never be interpreted by the local shell, or vice versa.
function accepts(pathname: string, id?: string) {
  if (id) return isAgentId(id) && pathname === paths.trajectory(id);
  const route = place(pathname);
  if (route.view === "nucleus" && !route.name)
    return pathname === paths.home || pathname === paths.nucleus() || pathname === "/floor";
  return route.view !== "network" && route.view !== "trajectory";
}

export function networkTarget(address: string, params: URLSearchParams): string | null {
  const parts = address.split("/");
  const id = parts[1];
  if (parts.length > 2 || id === "") return null;
  if (params.has("new")) {
    const [fresh, extra] = params.getAll("new");
    if (id || !fresh || extra !== undefined || !isAgentId(fresh.replace(/^folder-/, ""))) return null;
    return `/?networkNew=${fresh}`;
  }
  const path = params.get("remote") ?? (id ? paths.trajectory(id) : paths.home);
  return checkedPath(path, id);
}

function checkedPath(path: string, id?: string) {
  // Only an application route, never a URL to load into the frame. Reject
  // malformed copied links rather than silently opening a different record.
  try {
    const url = new URL(path, location.origin);
    if (!path.startsWith("/") || url.origin !== location.origin || !accepts(url.pathname, id)) return null;
    url.searchParams.delete("network");
    url.searchParams.delete("networkNew");
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

export function networkAddress(peer: string, path: string) {
  const url = new URL(path, location.origin);
  url.searchParams.delete("network");
  const route = place(url.pathname);
  const id = route.view === "trajectory" ? route.name : undefined;
  if (!accepts(url.pathname, id)) return null;
  const address = id ? `${peer}/${id}` : peer;
  const target = url.pathname + url.search;
  const base = id ? paths.trajectory(id) : paths.home;
  return { path: paths.remote(address, target === base ? undefined : target), target };
}

// A delayed write (e.g. a preview finishing) cannot take the user back to
// the previous machine or overwrite a newly selected tab before React commits.
export function stillSelected(peer: string, expected: string, split: boolean) {
  let url = new URL(location.href);
  if (split) {
    const panel = url.searchParams.get("panel");
    if (!panel?.startsWith("route:/network/")) return false;
    url = new URL(panel.slice(6), location.origin);
  }
  const route = place(url.pathname);
  return (
    route.view === "network" &&
    route.address.split("/")[0] === peer &&
    networkTarget(route.address, url.searchParams) === expected
  );
}
