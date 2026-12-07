// The view is the URL: / is the floor, /agent/<name> an agent's record (/t/<name> before it), /task/<id> a task, /terminal/<id> a
// terminal. The query holds the side panel (panel=stack:<inference> or panel=file:<reference>) and the entry or
// instrument to show; line=[stdout:|stderr:]<n> names an output line in that entry.
import { useEffect, useState } from "react";

export type Place = { view: "floor" } | { view: "trajectory"; name: string } | { view: "task"; id: number } | { view: "terminal"; id: string } | { view: "timeline" };

const enc = encodeURIComponent;

export const paths = {
  floor: "/",
  timeline: () => "/timeline",
  trajectory: (name: string, entry?: string, line?: string) => `/agent/${enc(name)}${entry ? `?entry=${enc(entry)}${line ? `&line=${enc(line)}` : ""}` : ""}`,
  task: (id: number, instrument?: string) => `/task/${id}${instrument ? `?instrument=${enc(instrument)}` : ""}`,
  terminal: (id: string) => `/terminal/${enc(id)}`,
};

function place(): Place {
  const [, kind, value] = /^\/(agent|t|task|terminal)\/([^/]+)$/.exec(location.pathname) ?? [];
  if (kind === "agent" || kind === "t") return { view: "trajectory", name: decodeURIComponent(value) };
  if (kind === "task") return { view: "task", id: Number(value) };
  if (kind === "terminal") return { view: "terminal", id: decodeURIComponent(value) };
  if (location.pathname === "/timeline") return { view: "timeline" };
  return { view: "floor" };
}

const changed = () => dispatchEvent(new Event("route"));

// Opens another view; the side panel stays open across views.
export function go(path: string) {
  const url = new URL(path, location.origin);
  const panel = new URLSearchParams(location.search).get("panel");
  if (panel && !url.searchParams.has("panel")) url.searchParams.set("panel", panel);
  if (url.pathname + url.search === location.pathname + location.search) return;
  history.pushState(null, "", url.pathname + url.search);
  changed();
}

export function setParam(name: string, value: string | null) {
  const url = new URL(location.href);
  if (value === null) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  history.pushState(null, "", url.pathname + url.search);
  changed();
}

export function useRoute() {
  const [, render] = useState(0);
  useEffect(() => {
    const update = () => render((n) => n + 1);
    addEventListener("popstate", update);
    addEventListener("route", update);
    return () => {
      removeEventListener("popstate", update);
      removeEventListener("route", update);
    };
  }, []);
  const params = new URLSearchParams(location.search);
  return { place: place(), panel: params.get("panel"), entry: params.get("entry"), line: params.get("line"), instrument: params.get("instrument") };
}
