import { useMemo, useRef, useState } from "react";
import type { NetworkPeer } from "../core/network.ts";
import type { NetworkOrbit } from "../core/network-orbit.ts";
import { Icon, Tool, initialLabels } from "./nucleus/controls.tsx";
import type { Agent, Scene } from "./nucleus/model.ts";
import { Stage } from "./nucleus/stage.tsx";
import { sharedScene } from "./remote-orbit-model.ts";
import { go, paths } from "./route.ts";
import { useTheme } from "./views/host.tsx";

function SharedAgents({
  scene,
  choose,
}: {
  scene: ReturnType<typeof sharedScene>;
  choose: (agent: Agent, center?: boolean) => void;
}) {
  const [query, search] = useState("");
  const matches = scene.all.filter((a) => a.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <header className="nu-query">
        <Icon name="search" />
        <input
          type="search"
          autoFocus
          aria-label="Find agent in Orbit"
          placeholder="Find agent in Orbit"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && matches[0]) choose(matches[0], e.shiftKey);
          }}
        />
        <form method="dialog">
          <button type="submit" className="nu-tool" aria-label="Close finder">
            <Icon name="close" />
          </button>
        </form>
      </header>
      <div className="nu-results">
        {!matches.length && <p>No matching agents</p>}
        {matches.map((a) => (
          <div className="nu-result" key={a.id}>
            <button
              type="button"
              className="nu-event"
              aria-label={scene.openable.has(a.id) ? `Chat with ${a.name}` : `Show ${a.name} on map`}
              onClick={() => choose(a)}
            >
              <i className="nu-dot" data-status={a.status} />
              <span>{a.name}</span>
              <small>{scene.ties?.get(a.id)?.reason ?? "Center"}</small>
            </button>
            {a !== scene.focus && scene.openable.has(a.id) && (
              <Tool icon="orbit" label={`Center ${a.name}`} action={() => choose(a, true)} />
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function count(scene: Scene) {
  const n = scene.all.length - 1;
  return `${n} ${n === 1 ? "satellite" : "satellites"}`;
}

function caption(scene: Scene, agent: Agent | undefined) {
  if (agent) return scene.ties?.get(agent.id)?.reason ?? "Center";
  return scene.all.length > 1 ? "Double-click a satellite to center it" : "No active satellites in this orbit";
}

export function RemoteOrbit({ host, system }: { host: NetworkPeer; system: NetworkOrbit }) {
  const mode = useTheme();
  const picker = useRef<HTMLDialogElement>(null);
  const [paused, pause] = useState(false);
  const [labels, label] = useState(initialLabels);
  const [hover, preview] = useState<string | null>(null);
  const [pin, select] = useState<string | null>(null);
  const scene = useMemo(() => sharedScene(host, system, pin), [host, system, pin]);
  const selected = scene.all.find((a) => a.id === pin && !scene.openable.has(a.id));
  const agent = selected ?? scene.agents.find((a) => a.name === hover);
  const find = (name: string | null) => scene.all.find((a) => a.name === name);
  function visit(target: Agent | undefined, orbit: boolean) {
    if (!target || !scene.openable.has(target.id)) return;
    go(paths.remote(`${host.id}/${target.id}`) + (orbit ? "?lens=orbit" : ""));
  }
  function choose(target: Agent | undefined, center = false) {
    if (target && scene.openable.has(target.id)) visit(target, center);
    else select(target?.id ?? null);
  }
  const open = () => picker.current?.showModal();
  return (
    <section
      className="nucleus remote-orbit"
      aria-label="Shared Orbit"
      data-mode={mode}
      data-ambient="false"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !picker.current?.open) select(null);
      }}
    >
      <header className="nu-top">
        <button type="button" className="nu-find" aria-label="Find agent" onClick={open}>
          <Icon name="nucleus" />
          <span>{count(scene)}</span>
          <Icon name="down" />
        </button>
        <dialog className="nu-picker" aria-label="Orbit agents" ref={picker}>
          <SharedAgents
            scene={scene}
            choose={(target, center) => {
              picker.current?.close();
              choose(target, center);
            }}
          />
        </dialog>
        <div className="nu-tools">
          <Tool
            icon="labels"
            active={labels}
            label={labels ? "Hide labels" : "Show labels"}
            action={() => label(!labels)}
          />
          <Tool
            icon={paused ? "play" : "pause"}
            label={paused ? "Resume motion" : "Pause motion"}
            active={paused}
            action={() => pause(!paused)}
          />
        </div>
      </header>
      <div className="nu-field">
        <div className="nu-stage">
          {/* Reset the canvas instead of animating a revoked body out. */}
          <Stage
            key={scene.all
              .map((a) => a.id)
              .sort()
              .join()}
            live
            scene={scene}
            lens="orbit"
            paused={paused}
            labels={labels}
            listening={false}
            selected={selected?.name ?? null}
            onSelect={(name) => choose(find(name))}
            onFocus={(name) => visit(find(name), true)}
            onHover={preview}
            onGroup={open}
          />
        </div>
      </div>
      <footer className="nu-caption">
        {agent && (
          <>
            <i className="nu-dot" data-status={agent.status} />
            <strong>
              <bdi>{agent.name}</bdi> · {agent.activity}
            </strong>
          </>
        )}
        <span>{caption(scene, agent)}</span>
        {selected && (
          <div className="nu-tools">
            <span>Map only</span>
            <Tool icon="close" label="Clear selection" action={() => select(null)} />
          </div>
        )}
      </footer>
    </section>
  );
}
