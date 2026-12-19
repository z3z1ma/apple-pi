import { useTheme } from "../views/host.tsx";
import type { Need } from "../attention.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HostState } from "../api.ts";
import { Live } from "../facts.ts";
import { startAgent } from "../composer.tsx";
import { typing } from "../keys.tsx";
import { go, paths } from "../route.ts";
import { When } from "../time.tsx";
import { Icon, Lenses, Tool, type Navigate } from "./controls.tsx";
import { Inspector, Peek } from "./inspector.tsx";
import { useScene, type Agent, type Lens, type Scene } from "./model.ts";
import { Navigation, Expanded } from "./navigation.tsx";
import { useAmbient, useRemember, useView } from "./view.ts";
import { useNucleusSound } from "./sound.ts";
import { Replay } from "./replay.tsx";
import { Stage } from "./stage.tsx";

type Props = {
  needs: Need[];
  state: HostState;
  name?: string;
  partials: Record<string, AgentSessionEvent | null>;
  onRecipient: (name: string | null) => void;
};

function Empty({ state, name }: Pick<Props, "state" | "name">) {
  const mode = useTheme();
  return (
    <section className="nucleus nu-empty" data-mode={mode}>
      <Icon name="nucleus" />
      <h2>Nucleus</h2>
      {name ? (
        <>
          <p>This agent isn’t in the current roster.</p>
          <button type="button" onClick={() => go(paths.nucleus())}>
            Show available agents
          </button>
        </>
      ) : (
        <>
          <p>Start an agent to bring the system to life.</p>
          <button type="button" onClick={() => startAgent(state)}>
            Start an agent
          </button>
        </>
      )}
    </section>
  );
}
function useListening() {
  const [listening, set] = useState(false);
  useEffect(() => {
    const sync = () => set(!!document.activeElement?.matches(".composer textarea"));
    sync();
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", sync);
    return () => {
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", sync);
    };
  }, []);
  return listening;
}
function outside(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.repeat ||
    typing(event.target) ||
    document.querySelector("dialog[open], :popover-open")
  );
}
function useControls(dismiss: (() => void) | undefined, replay: () => void, sound: ReturnType<typeof useNucleusSound>) {
  const [paused, pause] = useState(false);
  const [immersive, expand] = useState(false);
  const [labels, label] = useState(true);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (outside(e)) return;
      if (e.key === " " && (e.target as Element).closest('button,a,summary,[role="button"]')) return;
      const actions: Record<string, (() => void) | undefined> = {
        " ": () => pause((p) => !p),
        i: () => expand((p) => !p),
        l: () => label((p) => !p),
        Escape: dismiss ?? (immersive ? () => expand(false) : undefined),
      };
      const act = actions[e.key];
      if (act) {
        e.preventDefault();
        act();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [dismiss, immersive]);
  const tools = (
    <div className="nu-tools">
      {sound.available && (
        <Tool
          icon={sound.enabled ? "sound" : "muted"}
          active={sound.enabled}
          label={sound.enabled ? "Mute Nucleus" : "Enable Nucleus sound"}
          action={sound.toggle}
        />
      )}
      <Tool icon="replay" label="Replay activity" hint="Replay this group’s recent activity" action={replay} />
      <Tool
        icon="labels"
        label={labels ? "Hide labels" : "Show labels"}
        active={labels}
        action={() => label(!labels)}
      />
      <Tool
        icon={paused ? "play" : "pause"}
        label={paused ? "Resume motion" : "Pause motion"}
        active={paused}
        action={() => pause(!paused)}
      />
      <Tool
        icon={immersive ? "exit" : "full"}
        label={immersive ? "Exit immersive mode" : "Immersive mode"}
        hint={immersive ? "Exit immersive mode" : "Immersive mode · Controls fade when idle"}
        action={() => expand(!immersive)}
      />
    </div>
  );
  return { paused, immersive, labels, tools };
}
function Signals({ scene, inspect }: { scene: Scene; inspect: Navigate["inspect"] }) {
  const live = useContext(Live);
  const log = useRef<HTMLDialogElement>(null);
  const [visible, display] = useState(false);
  return (
    <>
      <button
        className="nu-live"
        type="button"
        title="Recent signals"
        onClick={() => {
          display(true);
          log.current?.showModal();
        }}
      >
        <Icon name="signal" />
        {live ? "Live" : "Offline"}
        <span>
          {scene.agents.length} / {scene.all.length} agents
        </span>
      </button>
      <dialog
        className="nu-picker"
        ref={log}
        onClose={() => display(false)}
        aria-label="Recent signals"
        onClick={(e) => {
          if (e.target === e.currentTarget) log.current?.close();
        }}
      >
        <header className="nu-query">
          <h2>Recent signals</h2>
          <Tool icon="close" label="Close signals" action={() => log.current?.close()} />
        </header>
        <div className="nu-results">
          <p>
            Showing {scene.agents.length} of {scene.all.length} agents. Messages and tools are collected while this view
            is open.
          </p>
          {visible &&
            scene.events.map((event) => {
              const subject =
                scene.all.find((a) => a.name === event.from) ?? scene.all.find((a) => a.name === event.to);
              return (
                <button
                  className="nu-event"
                  type="button"
                  key={event.id}
                  disabled={!subject}
                  onClick={() => {
                    log.current?.close();
                    inspect(subject!.name);
                  }}
                >
                  <span>
                    {event.from}
                    {event.to !== event.from && ` → ${event.to}`}
                  </span>
                  <small>{event.label}</small>
                  <When at={new Date(event.at).toISOString()} />
                </button>
              );
            })}
        </div>
      </dialog>
    </>
  );
}
function Caption({ scene, agent, inspect }: { scene: Scene; agent: Agent; inspect: Navigate["inspect"] }) {
  const need = scene.agents.find((a) => a.needs);
  return (
    <footer className="nu-caption">
      <Signals scene={scene} inspect={inspect} />
      <button
        className="nu-current"
        aria-label={`Inspect ${agent.name}`}
        type="button"
        title={`${agent.name} · ${agent.activity}`}
        onClick={() => inspect(agent.name)}
      >
        <i className="nu-dot" data-status={agent.status} />
        <strong>{agent.name}</strong>
        <span>{agent.activity}</span>
        <Icon name="inspect" />
      </button>
      {need ? (
        <button type="button" className="nu-needs" onClick={() => inspect(need.name)}>
          Needs you
        </button>
      ) : (
        <span className="nu-tip">
          {scene.ties && scene.agents.length === 1 && !scene.groups?.length
            ? "No current collaborators"
            : "Drag to fling · Double-click to center"}
        </span>
      )}
    </footer>
  );
}
function useSelection(scene: Scene, onRecipient: Props["onRecipient"]) {
  const [pin, setPin] = useState<{ focus: string; id: string } | null>(null);
  const [hover, onHover] = useState<string | null>(null);

  const selected = pin?.focus === scene.focus.id ? scene.all.find((a) => a.id === pin.id) : undefined;
  const target = selected ?? scene.focus;
  useLayoutEffect(() => {
    onRecipient(target.name);
  }, [target.name, target.id, onRecipient]);
  useEffect(() => {
    setPin(null);
    onHover(null);
  }, [scene.focus.id]);
  function center(name: string) {
    const agent = scene.all.find((a) => a.name === name);
    if (!agent) return;
    setPin(null);
    onHover(null);
    go(paths.nucleus(agent.id));
  }
  function inspect(name: string | null) {
    const id = scene.all.find((a) => a.name === name)?.id;
    setPin(id ? { focus: scene.focus.id, id } : null);
  }
  const preview = scene.agents.find((a) => a.name === hover);
  return { target, selected, center, inspect, preview, onHover, dismiss: selected ? () => setPin(null) : undefined };
}
function usePlayback(scene: Scene, lens: Lens, dismiss: (() => void) | undefined, expand: (id: string | null) => void) {
  const listening = useListening();
  const [replay, showReplay] = useState<Scene | null>(null);
  const sound = useNucleusSound(scene, lens, !!replay);
  const collapse = scene.expanded ? () => expand(null) : undefined;
  const { paused, immersive, labels, tools } = useControls(dismiss ?? collapse, () => showReplay(scene), sound);
  const ambient = useAmbient(immersive && !dismiss && !listening && !replay);
  return { listening, replay, showReplay, paused, immersive, labels, tools, ambient };
}
function System({
  scene,
  change,
  expand,
  lens,
  state,
  partials,
  needs,
  onRecipient,
}: { scene: Scene; lens: Lens; expand: (id: string | null) => void; change: (lens: Lens) => void } & Props) {
  const mode = useTheme();
  const { target, selected, center, inspect, preview, onHover, dismiss } = useSelection(scene, onRecipient);
  const { listening, replay, showReplay, paused, immersive, labels, tools, ambient } = usePlayback(
    scene,
    lens,
    dismiss,
    expand,
  );
  function group(id: string | null) {
    dismiss?.();
    onHover(null);
    expand(id);
  }
  return (
    <section
      className="nucleus"
      data-mode={mode}
      data-immersive={immersive}
      data-ambient={ambient}
      aria-label="Nucleus"
    >
      <header className="nu-top">
        <Navigation expand={group} scene={scene} state={state} center={center} inspect={inspect} />
        <Lenses lens={lens} change={change} />
        {tools}
      </header>
      <div className="nu-field">
        <div
          className="nu-stage"
          onPointerMove={(e) => {
            const node = e.currentTarget;
            const right = e.nativeEvent.offsetX < node.clientWidth / 2;
            if (node.classList.contains("nu-right") !== right) node.classList.toggle("nu-right", right);
          }}
        >
          <Stage
            scene={scene}
            lens={lens}
            paused={paused || !!replay}
            listening={listening}
            labels={labels && !ambient}
            ambient={ambient}
            onGroup={group}
            selected={selected?.name ?? null}
            onFocus={center}
            onSelect={inspect}
            onHover={onHover}
          />
          <Expanded scene={scene} expand={group} />
          {preview && !selected && (
            <Peek scene={scene} key={preview.id} agent={preview} partial={partials[preview.name]} />
          )}
        </div>
        {selected && (
          <Inspector
            key={selected.id}
            state={state}
            needs={needs.filter((n) => n.who === selected.name)}
            agent={selected}
            scene={scene}
            partial={partials[selected.name]}
            center={center}
            inspect={inspect}
          />
        )}
      </div>
      <Caption scene={scene} agent={preview ?? target} inspect={inspect} />
      {replay && <Replay scene={replay} lens={lens} onClose={() => showReplay(null)} />}
    </section>
  );
}
export function Nucleus(props: Props) {
  const { state, name, partials, onRecipient } = props;
  const { workspace, lens, change, focus } = useView(state, name);
  const [expanded, expand] = useState<string | null>(null);
  const current = useScene(state, focus, lens, partials, props.needs, expanded);
  const scene = name && current?.focus.name !== name ? null : current;
  const id = scene?.focus.id;
  useRemember(workspace, id, lens);
  useEffect(() => expand(null), [id, lens]);
  useLayoutEffect(() => {
    if (!id) onRecipient(null);
  }, [id, onRecipient]);
  useEffect(() => {
    // Keep the workspace home stable, including its query and split history.
    if (!name && id && location.pathname !== paths.home) go(paths.nucleus(id), true);
  }, [name, id]);
  if (!scene) return <Empty {...props} />;
  return <System {...props} expand={expand} scene={scene} lens={lens} change={change} />;
}
