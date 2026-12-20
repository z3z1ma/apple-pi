import { useMemo, useRef, useState } from "react";
import type { NetworkPeer } from "../core/network.ts";
import type { NetworkOrbit } from "../core/network-orbit.ts";
import { Icon, Tool } from "./nucleus/controls.tsx";
import type { Agent, Scene } from "./nucleus/model.ts";
import { Stage } from "./nucleus/stage.tsx";
import { sharedScene } from "./remote-orbit-model.ts";
import { go, paths } from "./route.ts";
import { useTheme } from "./views/host.tsx";

function SharedAgents({ scene, choose }: { scene: Scene; choose: (id: string) => void }) {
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
            if (e.key === "Enter" && !e.nativeEvent.isComposing && matches[0]) choose(matches[0].id);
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
          <button
            type="button"
            className="nu-event"
            key={a.id}
            aria-label={`Inspect ${a.name}`}
            onClick={() => choose(a.id)}
          >
            <i className="nu-dot" data-status={a.status} />
            <span>{a.name}</span>
            <small>{scene.ties?.get(a.id)?.reason ?? "Center"}</small>
          </button>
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
  return scene.all.length > 1 ? "Select a satellite to inspect it" : "No active satellites in this orbit";
}

export function RemoteOrbit({ host, system }: { host: NetworkPeer; system: NetworkOrbit }) {
  const mode = useTheme();
  const picker = useRef<HTMLDialogElement>(null);
  const [paused, pause] = useState(false);
  const [labels, label] = useState(true);
  const [hover, preview] = useState<string | null>(null);
  const [pin, select] = useState<string | null>(null);
  const scene = useMemo(() => sharedScene(host, system, pin), [host, system, pin]);
  const selected = scene.all.find((a) => a.id === pin);
  const agent = selected ?? scene.agents.find((a) => a.name === hover);
  const find = (name: string | null) => scene.all.find((a) => a.name === name);
  function visit(target: Agent | undefined, orbit: boolean) {
    if (!target || !scene.openable.has(target.id)) return;
    go(paths.remote(`${host.id}/${target.id}`) + (orbit ? "?lens=orbit" : ""));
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
            choose={(id) => {
              picker.current?.close();
              select(id);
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
            onSelect={(name) => select(find(name)?.id ?? null)}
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
        {selected && <Navigation scene={scene} selected={selected} visit={visit} clear={() => select(null)} />}
      </footer>
    </section>
  );
}

function Navigation({
  scene,
  selected,
  visit,
  clear,
}: {
  scene: ReturnType<typeof sharedScene>;
  selected: Agent;
  visit: (target: Agent, orbit: boolean) => void;
  clear: () => void;
}) {
  return (
    <div className="nu-tools">
      {scene.openable.has(selected.id) ? (
        <>
          {selected !== scene.focus && (
            <button type="button" aria-label={`Center ${selected.name}`} onClick={() => visit(selected, true)}>
              <Icon name="orbit" />
              Center
            </button>
          )}
          <button type="button" aria-label={`Open chat with ${selected.name}`} onClick={() => visit(selected, false)}>
            <Icon name="inspect" />
            Chat
          </button>
        </>
      ) : (
        <span>Map only</span>
      )}
      <Tool icon="close" label="Clear selection" action={clear} />
    </div>
  );
}
