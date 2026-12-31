import { useDirectory } from "../remote-directory.tsx";
import { centerPath, networkNodes } from "./constellation.ts";
import { localOwner } from "../identity.ts";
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
import { useFollowSend } from "../reading-composer.ts";
import { startAgentIn } from "../composer.tsx";
import { summary } from "../reply-summary.ts";
import { go, paths, openSplit } from "../route.ts";
import { When } from "../time.tsx";
import { outside, Icon, Lenses, Tool, initialLabels, type Navigate } from "./controls.tsx";
import { Peek } from "./peek.tsx";
import { useScene, type Agent, type Lens, type Scene } from "./model.ts";
import { Navigation, Expanded } from "./navigation.tsx";
import { useAmbient, useRemember, useView } from "./view.ts";
import { useNucleusSound } from "./sound.ts";
import { Replay } from "./replay.tsx";
import { usePublishOrbit } from "../orbit-room.tsx";
import { MapKey } from "./map-key.tsx";
import { between } from "./connections.ts";
import { sharedTime } from "./bond.tsx";
import { changeDepth } from "./depth.ts";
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
          <button type="button" className="btn" onClick={() => go(paths.nucleus())}>
            Show available agents
          </button>
        </>
      ) : (
        <>
          <p>Choose a folder and give your first agent a task.</p>
          <button type="button" className="btn primary" onClick={() => startAgentIn({})}>
            New Agent
          </button>
          {!error && networkNodes(data).length > 0 && (
            <button type="button" className="btn" onClick={browse}>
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
    const compass = footer.querySelector(".nu-compass")!;
    const left = footer.querySelector(".nu-live")!;
    const right = footer.querySelector(".nu-corner")!;
    const observer = new ResizeObserver(() => {
      const edge = right.getBoundingClientRect().left;
      // Keep the hint measurable when hidden: both the text and the space
      // beside Chat change independently of the window (aim, roster, type).
      right.toggleAttribute("data-tight", edge < compass.getBoundingClientRect().right + 8);
      if (!dock) return;
      const draft = dock.getBoundingClientRect();
      left.toggleAttribute("data-bottom", left.getBoundingClientRect().right + 8 <= draft.left);
      right.toggleAttribute("data-bottom", edge >= draft.right + 8);
      chart.style.setProperty("--draft-height", `${draft.height}px`);
    });
    for (const node of [dock, chart, compass, left, right, chart.querySelector(".nu-stage")]) {
      if (node) observer.observe(node, { box: "border-box" });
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
function SupervisorShortcut({ state }: { state: HostState }) {
  if (!localOwner()) return null;
  const resume = state.supervisorPaused;
  const title = resume ? "Resume Supervisor" : "Review workspace";
  async function request() {
    if (!(await ask(`${title}?`, "Supervisor can run commands, wake agents and start billable work.", title))) return;
    try {
      await reviewWork();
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
  const [labels, label] = useState(initialLabels);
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
function Signals({ scene, chat }: { scene: Scene; chat: Navigate["chat"] }) {
  const live = useContext(Live);
  const log = useRef<HTMLDialogElement>(null);
  const available = scene.all.filter((a) => !a.onLeave || a === scene.focus).length;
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
        <span>{scene.agents.length} on map</span>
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
            Showing {scene.agents.length} of {available} agents.{" "}
            {scene.all.length > available && `${scene.all.length - available} on leave, still searchable. `}Messages and
            tools are collected while this view is open.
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
                    chat(subject!.name);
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
function openChat(agent: Agent, beside = false) {
  const path = agent.network ? paths.remote(agent.network.address) : paths.trajectory(agent.id);
  if (beside) openSplit(path);
  else if (agent.network) go(path);
  else changeDepth(path);
}
function bearingText(agent: Agent, state: HostState) {
  const project = agent.t.cwd.split("/").filter(Boolean).at(-1);
  const caption = agent.network?.label ?? [state.host.hostname, project].filter(Boolean).join(" / ");
  const note = agent.task?.title || summary(agent.t.last_text ?? "") || caption;
  return { caption, note, project };
}
function firstMessageHint(agent: Agent, state: HostState, project: string | undefined) {
  if (agent.network || agent.t.last_seq !== null || state.trajectories.length !== 1) return {};
  const model = agent.t.model || state.model;
  return {
    heading: (
      <span className="nu-first">
        Ready<span className="nu-first-tail"> for your first message</span>
      </span>
    ),
    detail: (
      <span className="nu-bearing-line nu-first" title={`${agent.t.cwd} · ${model}`}>
        {project || agent.t.cwd}
        <span className="nu-first-model"> · {model}</span>
      </span>
    ),
  };
}
function Compass({
  agent,
  state,
  aiming,
  center,
  relation,
  last,
}: {
  agent: Agent;
  state: HostState;
  aiming: boolean;
  center: Agent;
  relation: string | undefined;
  last: number | undefined;
}) {
  const { caption, note, project } = bearingText(agent, state);
  const { heading, detail } = firstMessageHint(agent, state, project);
  const pair = !center.network && center.id !== agent.id ? center : null;
  const names = pair ? `${pair.name},${agent.name}` : agent.name;
  return (
    <div className="nu-compass" data-aim={aiming || undefined}>
      <button
        type="button"
        className="nu-bearing"
        onClick={(e) => openChat(agent, e.shiftKey)}
        title={`${caption} · ${agent.t.cwd}\n${note}`}
        aria-label={`Chat with ${agent.name}`}
      >
        <span className="nu-bearing-head">
          <i className="nu-dot" data-status={agent.status} />
          <strong>{agent.name}</strong>
          {heading}
          <span className="nu-status">
            {agent.activity.replace(/ · run \d+/i, "")}
            {pair && relation ? ` · ${relation}` : ""}
          </span>
        </span>
        {detail}
        <span className="nu-bearing-line nu-status">{note}</span>
      </button>
      {!agent.network && (
        <button
          type="button"
          className="nu-time"
          onClick={() => sharedTime(agent, pair, last)}
          aria-label={`Show ${names.replace(",", " and ")} in Time`}
          title={`Show ${names.replace(",", " and ")} in Time`}
        >
          <svg width="16" height="16" stroke="currentColor" strokeWidth="1.3" fill="none" viewBox="0 0 16 16">
            <path d="M2 4h9M6 8h5M3 12h8M13 2v12" />
          </svg>
          <span>{pair ? "Shared time" : "Time"}</span>
        </button>
      )}
      <button
        type="button"
        className="nu-chat"
        aria-label={`Open ${agent.name} conversation`}
        title="Open conversation · Enter or O · Shift-click to split"
        onClick={(e) => openChat(agent, e.shiftKey)}
      >
        <Icon name="chat" />
        Chat <span>↵</span>
      </button>
    </div>
  );
}
function navigationTip(scene: Scene, aiming: boolean) {
  if (scene.ties && scene.agents.length === 1 && !scene.groups?.length) return "No current collaborators";
  return aiming ? "C Center · Enter Chat · Esc Clear" : "Arrows Explore · [ ] Connections";
}
function Caption({
  state,
  scene,
  agent,
  chat,
  aiming,
  needs,
  reports,
}: {
  state: HostState;
  scene: Scene;
  agent: Agent;
  aiming: boolean;
  needs: Need[];
  reports: () => void;
  chat: Navigate["chat"];
}) {
  const need = needs.find((n) => scene.agents.some((a) => a.name === n.who));
  const caption = useDock();
  return (
    <footer className="nu-caption" ref={caption}>
      <Signals scene={scene} chat={chat} />
      <Compass
        last={scene.contacts?.find((c) => between(c, scene.focus.name, agent.name))?.delivery?.at}
        relation={scene.ties?.get(agent.id)?.reason}
        center={scene.focus}
        state={state}
        agent={agent}
        aiming={aiming}
      />
      <div className="nu-corner">
        {need ? (
          <button type="button" className="nu-needs" title={need.what} onClick={need.act}>
            Needs you
          </button>
        ) : (
          <span className="nu-tip">{navigationTip(scene, aiming)}</span>
        )}
        {localOwner() && <ReadingOrb state={state} resume={reports} />}
      </div>
    </footer>
  );
}
function useSelection(scene: Scene, onRecipient: Props["onRecipient"], scope: string) {
  const [reportScope, read] = useState(() => returning(scope)?.scope);
  const [hover, onHover] = useState<string | null>(null);
  const reading = reportScope === scope && localOwner();
  const target = scene.focus;
  useFollowSend(target.network ? undefined : target.id, reading, () => openChat(target));
  useLayoutEffect(() => {
    onRecipient(target.network ? null : target.name);
  }, [target.name, target.id, onRecipient]);
  useEffect(() => {
    read(returning(scope)?.scope);
    onHover(null);
  }, [scope]);
  function close() {
    forgetReading();
    read(undefined);
    onHover(null);
  }
  function center(name: string) {
    const agent = scene.all.find((a) => a.name === name);
    if (!agent) return;
    close();
    go(centerPath(agent));
  }
  function chat(name: string | null, beside = false) {
    const agent = scene.all.find((a) => a.name === name);
    if (agent) openChat(agent, beside);
  }
  return {
    center,
    chat,
    preview: reading ? undefined : scene.agents.find((a) => a.name === hover),
    onHover,
    reports: () => read(scope),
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
    labels: labels && !ambient,
    tools,
    ambient,
  };
}
function useAim(scene: Scene, scope: string, chat: (name: string, beside: boolean) => void, enabled: boolean) {
  const [aim, setAim] = useState<string | null>(null);
  useEffect(() => setAim(null), [scope, enabled]);
  const aimed = aim && enabled ? scene.agents.find((a) => a.name === aim) : undefined;
  return {
    selected: aimed?.name ?? null,
    target: aimed ?? scene.focus,
    navigate: enabled ? { onAim: setAim, onOpen: chat } : {},
  };
}
function System({
  scene,
  change,
  expand,
  page,
  lens,
  state,
  partials,
  needs,
  onRecipient,
}: {
  scene: Scene;
  lens: Lens;
  page: (index: number) => void;
  expand: (id: string | null) => void;
  change: (lens: Lens) => void;
} & Props) {
  const mode = useTheme();
  const scope = `${scene.focus.id}:${lens}`;
  const { center, chat, preview, onHover, dismiss, reports } = useSelection(scene, onRecipient, scope);
  const { listening, replay, showReplay, paused, immersive, labels, tools, ambient } = usePlayback(
    scene,
    lens,
    dismiss,
    expand,
  );

  const { selected, target, navigate } = useAim(scene, scope, chat, !dismiss && !replay);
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
        <Navigation expand={group} scene={scene} state={state} center={center} chat={chat} />
        <Lenses
          lens={lens}
          change={(next) => {
            dismiss?.();
            change(next);
          }}
        />
        <div className="nu-tools">
          <SupervisorShortcut state={state} />
          {tools}
        </div>
      </header>
      <div className="nu-field">
        <div className="nu-stage" onPointerMove={move}>
          {labels && <MapKey scene={scene} lens={lens} />}
          <Stage
            live={!replay && !scene.focus.network}
            scene={scene}
            lens={lens}
            {...navigate}
            paused={paused || !!selected}
            listening={listening}
            labels={labels}
            ambient={ambient}
            onGroup={group}
            selected={selected}
            onFocus={center}
            onSelect={chat}
            onHover={onHover}
          />
          {!dismiss && <Expanded scene={scene} expand={group} page={page} />}
          {preview && <Peek scene={scene} key={preview.id} agent={preview} partial={partials[preview.name]} />}
        </div>
        {dismiss && <WorkspaceDeck key={scope} scope={scope} state={state} close={dismiss} />}
      </div>
      <Caption
        state={state}
        aiming={!!selected}
        scene={scene}
        agent={target}
        chat={chat}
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
  const [expanded, choose] = useState<string | null>(null);
  const [index, page] = useState(0);
  function expand(id: string | null) {
    choose(id);
    page(0);
  }
  const current = useScene(state, focus, lens, partials, props.needs, expanded, index);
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
  return <System {...props} page={page} expand={expand} scene={scene} lens={lens} change={change} />;
}
