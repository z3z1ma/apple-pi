import { useDirectory } from "../remote-directory.tsx";
import { centerPath, networkNodes } from "./constellation.ts";
import { canReadUnderstanding } from "../identity.ts";
import { WorkspaceDeck, ReadingOrb, returning, forgetReading } from "../workspace-deck.tsx";
import { SupervisorGlyph } from "../marks.tsx";
import { ask } from "../controls.tsx";
import { reviewWork } from "../api.ts";
import { useTheme } from "../views/host.tsx";
import type { Need } from "../attention.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HostState } from "../api.ts";
import { Live } from "../facts.ts";
import { useFollowSend, type SentTurn } from "../reading-composer.ts";
import { startAgent } from "../composer.tsx";
import { go, paths } from "../route.ts";
import { When } from "../time.tsx";
import { outside, Icon, Lenses, Tool, type Navigate } from "./controls.tsx";
import { Inspector, Peek } from "./inspector.tsx";
import { useScene, type Agent, type Lens, type Scene } from "./model.ts";
import { Navigation, Expanded } from "./navigation.tsx";
import { useAmbient, useRemember, useView } from "./view.ts";
import { useNucleusSound } from "./sound.ts";
import { Replay } from "./replay.tsx";
import { usePublishOrbit } from "../orbit-room.tsx";
import { MapKey } from "./map-key.tsx";
import { Stage } from "./stage.tsx";

type Props = {
  needs: Need[];
  state: HostState;
  name?: string;
  partials: Record<string, AgentSessionEvent | null>;
  onRecipient: (name: string | null) => void;
};

function Empty({ state, name, browse }: Pick<Props, "state" | "name"> & { browse: () => void }) {
  const { data, error } = useDirectory();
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
          {!error && networkNodes(data).length > 0 && (
            <button type="button" onClick={browse}>
              Explore Constellation
            </button>
          )}
        </>
      )}
      <SupervisorShortcut state={state} />
    </section>
  );
}
// Only lift corners that would overlap the floating draft.
function useDock() {
  const caption = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const footer = caption.current!;
    const chart = footer.closest<HTMLElement>(".nucleus")!;
    const dock = chart.closest(".main")?.querySelector<HTMLElement>(":scope > .composer");
    if (!dock) return;
    const left = footer.querySelector(".nu-live")!;
    const right = footer.querySelector(".nu-corner")!;
    const observer = new ResizeObserver(() => {
      const draft = dock.getBoundingClientRect();
      left.toggleAttribute("data-bottom", left.getBoundingClientRect().right + 8 <= draft.left);
      right.toggleAttribute("data-bottom", right.getBoundingClientRect().left >= draft.right + 8);
      chart.style.setProperty("--draft-height", `${draft.height}px`);
    });
    for (const node of [dock, chart, left, right, chart.querySelector(".nu-stage")!]) {
      observer.observe(node, { box: "border-box" });
    }
    return () => observer.disconnect();
  }, []);
  return caption;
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
function SupervisorShortcut({ state, agent }: { state: HostState; agent?: Agent | undefined }) {
  if (!canReadUnderstanding()) return null;
  const resume = state.supervisorPaused;
  const title = resume ? "Resume Supervisor" : `Review ${agent?.name ?? "workspace"}`;
  async function request() {
    if (!(await ask(`${title}?`, "Supervisor can run commands, wake agents and start billable work.", title))) return;
    try {
      await reviewWork(resume ? undefined : agent?.id);
    } catch (error) {
      window.alert(String(error));
    }
  }
  return (
    <button type="button" className="nu-tool" onClick={request} title={title} aria-label={title}>
      <SupervisorGlyph />
    </button>
  );
}
function ReplayTool({ action }: { action: (() => void) | undefined }) {
  return action ? (
    <Tool icon="replay" label="Replay activity" hint="Replay this workspace’s recent activity" action={action} />
  ) : null;
}
function useControls(
  dismiss: (() => void) | undefined,
  replay: (() => void) | undefined,
  sound: ReturnType<typeof useNucleusSound>,
) {
  const [paused, pause] = useState(false);
  const [immersive, expand] = useState(false);
  const [labels, label] = useState(true);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.repeat || outside(e)) return;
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
    <>
      {sound.available && (
        <Tool
          icon={sound.enabled ? "sound" : "muted"}
          active={sound.enabled}
          label={sound.enabled ? "Mute Nucleus" : "Enable Nucleus sound"}
          action={sound.toggle}
        />
      )}
      <ReplayTool action={replay} />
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
    </>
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
function Caption({
  state,
  scene,
  agent,
  inspect,
  scoped,
  needs,
  reports,
}: {
  state: HostState;
  scene: Scene;
  agent: Agent;
  scoped: boolean;
  needs: Need[];
  reports: () => void;
  inspect: Navigate["inspect"];
}) {
  const need = needs.find((n) => scene.agents.some((a) => a.name === n.who));
  const caption = useDock();
  return (
    <footer className="nu-caption" ref={caption}>
      <Signals scene={scene} inspect={inspect} />
      <button
        className="nu-current"
        aria-label={`Inspect ${agent.name}`}
        type="button"
        title={`${agent.name} · ${agent.activity}`}
        onClick={() => inspect(agent.name)}
      >
        <i className="nu-dot" data-status={agent.status} />
        {scoped && <span>Writing to</span>}
        <strong>{agent.name}</strong>
        <span>{agent.activity}</span>
        <Icon name="inspect" />
      </button>
      <div className="nu-corner">
        {need ? (
          <button type="button" className="nu-needs" title={need.what} onClick={need.act}>
            Needs you
          </button>
        ) : (
          <span className="nu-tip">
            {scene.ties && scene.agents.length === 1 && !scene.groups?.length
              ? "No current collaborators"
              : "Drag to fling · Double-click to focus"}
          </span>
        )}
        {canReadUnderstanding() && <ReadingOrb state={state} resume={reports} />}
      </div>
    </footer>
  );
}
function useFilter(scope: string, focus: string) {
  const filter = new URLSearchParams(location.search).get("filter");
  function initial(): { focus: string; id: string | undefined; sent?: SentTurn } | null {
    const saved = returning(scope);
    if (saved) return { focus, id: saved.selected };
    return filter ? { focus, id: filter } : null;
  }
  const [pin, setPin] = useState(initial);
  useEffect(() => {
    setPin(initial());
  }, [focus, filter]);
  return [pin, setPin] as const;
}
function workspaceReading(subject: { id: string | undefined } | null) {
  return !!subject && !subject.id && canReadUnderstanding();
}
function useSelection(scene: Scene, onRecipient: Props["onRecipient"], scope: string) {
  const [pin, setPin] = useFilter(scope, scene.focus.id);
  const [hover, onHover] = useState<string | null>(null);
  const subject = pin?.focus === scene.focus.id ? pin : null;
  const selected = subject ? scene.all.find((a) => !a.network && a.id === subject.id) : undefined;
  const reading = !!selected || workspaceReading(subject);
  const target = selected ?? scene.focus;
  useFollowSend(target.name, subject, (sent) => setPin({ focus: scene.focus.id, id: target.id, sent }));
  useLayoutEffect(() => {
    onRecipient(target.network ? null : target.name);
  }, [target.name, target.id, onRecipient]);
  useEffect(() => {
    onHover(null);
  }, [scope]);
  function close() {
    forgetReading();
    setPin(null);
    onHover(null);
    const url = new URL(location.href);
    if (url.searchParams.has("filter")) {
      url.searchParams.delete("filter");
      go(url.pathname + url.search, true);
    }
  }
  function center(name: string) {
    const agent = scene.all.find((a) => a.name === name);
    if (!agent) return;
    close();
    go(centerPath(agent));
  }
  function inspect(name: string | null) {
    const agent = scene.all.find((a) => a.name === name);
    if (agent?.network) center(agent.name);
    else if (agent) setPin({ focus: scene.focus.id, id: agent.id });
    else close();
  }
  const preview = reading ? undefined : scene.agents.find((a) => a.name === hover);
  return {
    sent: subject?.sent,
    caption: preview ?? target,
    selected,
    center,
    inspect,
    preview,
    onHover,
    reports: () => setPin({ focus: scene.focus.id, id: undefined }),
    dismiss: reading ? close : undefined,
  };
}
function usePlayback(scene: Scene, lens: Lens, dismiss: (() => void) | undefined, expand: (id: string | null) => void) {
  const listening = useListening();
  const [replay, showReplay] = useState<Scene | null>(null);
  const sound = useNucleusSound(scene, lens, !!replay);
  const collapse = scene.expanded ? () => expand(null) : undefined;
  const { paused, immersive, labels, tools } = useControls(
    dismiss ?? collapse,
    scene.focus.network ? undefined : () => showReplay(scene),
    sound,
  );
  const ambient = useAmbient(immersive && !dismiss && !listening && !replay);
  return {
    listening,
    replay,
    showReplay,
    paused: paused || !!replay,
    immersive,
    labels: labels && !ambient && !dismiss,
    tools,
    ambient,
  };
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
  const scope = `${scene.focus.id}:${lens}`;
  const { caption, selected, center, inspect, preview, onHover, dismiss, reports, sent } = useSelection(
    scene,
    onRecipient,
    scope,
  );
  const { listening, replay, showReplay, paused, immersive, labels, tools, ambient } = usePlayback(
    scene,
    lens,
    dismiss,
    expand,
  );

  function move(e: React.PointerEvent<HTMLDivElement>) {
    const node = e.currentTarget;
    node.classList.toggle("nu-right", e.nativeEvent.offsetX < node.clientWidth / 2);
  }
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
        <Lenses
          lens={lens}
          change={(next) => {
            dismiss?.();
            change(next);
          }}
        />
        <div className="nu-tools">
          <SupervisorShortcut state={state} agent={selected} />
          {tools}
        </div>
      </header>
      <div className="nu-field">
        <div className="nu-stage" onPointerMove={move}>
          <MapKey scene={scene} lens={lens} />
          <Stage
            live={!replay && !scene.focus.network}
            scene={scene}
            lens={lens}
            paused={paused}
            listening={listening}
            labels={labels}
            ambient={ambient}
            onGroup={group}
            selected={selected?.name ?? null}
            onFocus={center}
            onSelect={inspect}
            onHover={onHover}
          />
          {!dismiss && <Expanded scene={scene} expand={group} />}
          {preview && <Peek scene={scene} key={preview.id} agent={preview} partial={partials[preview.name]} />}
        </div>
        {dismiss && (
          <WorkspaceDeck
            key={`${scope}:${selected?.id}`}
            scope={scope}
            state={state}
            sent={sent}
            agent={selected}
            close={dismiss}
            need={needs.find((n) => n.who === selected?.name)}
            inspector={
              selected && (
                <Inspector
                  state={state}
                  needs={needs.filter((n) => n.who === selected.name)}
                  agent={selected}
                  scene={scene}
                  partial={partials[selected.name]}
                  center={center}
                  inspect={inspect}
                />
              )
            }
          />
        )}
      </div>
      <Caption
        state={state}
        scoped={!!selected}
        scene={scene}
        agent={caption}
        inspect={inspect}
        needs={needs}
        reports={reports}
      />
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
  const id = scene?.focus.network ? undefined : scene?.focus.id;
  usePublishOrbit(lens === "orbit" ? (id ?? null) : null);
  useRemember(workspace, id, lens);
  useEffect(() => expand(null), [id, lens]);
  useLayoutEffect(() => {
    if (!id) onRecipient(null);
  }, [id, onRecipient]);
  useEffect(() => {
    // Keep the workspace home stable, including its query and split history.
    if (!name && id && location.pathname !== paths.home && !location.search) go(paths.nucleus(id), true);
  }, [name, id]);
  if (!scene) return <Empty {...props} browse={() => change("constellation")} />;
  return <System {...props} expand={expand} scene={scene} lens={lens} change={change} />;
}
