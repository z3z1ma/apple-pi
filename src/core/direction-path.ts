import { parseStateRef } from "./state-ref.ts";

export const directionSlug = /^[a-z0-9][a-z0-9-]{0,63}$/;
type DirectionRef = { lane: "live" | "proposal" | "inquiry"; slug: string; revision?: number };

export function parseDirectionRef(address: string): DirectionRef | null {
  const ref = parseStateRef(address);
  if (ref?.scope !== "workspace") return null;
  const [, lane, slug] = /^direction\/([^/]+)\/([^/]+)$/.exec(ref.key) ?? [];
  if (!slug || !directionSlug.test(slug)) return null;
  if (lane !== "live" && lane !== "proposal" && lane !== "inquiry") return null;
  return { lane, slug, ...(ref.revision && { revision: ref.revision }) };
}

export function directionPath(address?: string) {
  if (address === undefined) return "/direction";
  const entry = parseDirectionRef(address);
  if (!entry) throw new Error("Invalid direction link.");
  return `/direction/${entry.lane}/${entry.slug}${entry.revision ? `/${entry.revision}` : ""}`;
}

// A malformed historical link must never open a current record instead.
export function parseDirectionPath(path: string): { view: "direction"; address?: string } | null {
  if (path === "/direction") return { view: "direction" };
  const [, key, revision] = /^\/direction\/([^/@]+\/[^/@]+)(?:\/([1-9]\d*))?$/.exec(path) ?? [];
  if (!key) return null;
  const address = `state:workspace/direction/${key}${revision ? `@${revision}` : ""}`;
  return parseDirectionRef(address) ? { view: "direction", address } : null;
}
