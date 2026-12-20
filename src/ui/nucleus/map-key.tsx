import type { Lens, Scene } from "./model-data.ts";
import "./map-key.css";

const count = (n: number) => `${n} ${n === 1 ? "orbit" : "orbits"}`;
function scope(lens: Lens, hosts: Set<string>) {
  if (lens === "gravity") return "Workspace";
  if (hosts.size === 1) return hosts.has("") ? "Local only" : "1 network workspace";
  return `${hosts.size} workspaces`;
}
export function MapKey({ scene, lens }: { scene: Scene; lens: Lens }) {
  if (!scene.systems || scene.expanded) return null;
  const hosts = new Set(scene.agents.map((a) => a.network?.host ?? ""));
  const kinds = new Set(scene.edges.map((e) => e.kind));
  return (
    <div className="nu-map-key">
      <strong>
        {scope(lens, hosts)} · {count(scene.systems.length)}
      </strong>
      {(kinds.has("spawn") || kinds.has("fork")) && <span>Family</span>}
      {kinds.has("task") && <span data-line="task">Shared task</span>}
      {kinds.has("message") && <span data-line="message">Mail</span>}
      {kinds.has("wait") && <span data-line="wait">Wait →</span>}
      {lens === "constellation" && scene.systems.length > 1 && <span data-line="near">Proximity</span>}
    </div>
  );
}
