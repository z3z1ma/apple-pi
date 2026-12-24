import { useCallback, useContext, useLayoutEffect, useMemo, useState } from "react";
import { AgentPicker } from "./agent-picker.tsx";
import { showRefusal, stream, type TrajectoryInfo } from "./api.ts";
import { Workspace } from "./views/host.tsx";

import { bridge, controls, path, send, type Bridge } from "./desktop-driver.ts";
import { desktopAdapter } from "./desktop-browser.tsx";
export const nativeControls = Boolean(controls || desktopAdapter);
type Command = { key: string; command: object };

// Only the selected tab receives commands. This channel never connects for
// ordinary browsing. Neither a reconnect nor a remount restores permission.
function share(browser: Bridge, agent: TrajectoryInfo, update: (status: string) => void, ended: () => void) {
  const controller = new AbortController();
  const { signal } = controller;
  let id: string | undefined;
  const stop = () => {
    if (signal.aborted) return;
    controller.abort();
    if (id) {
      void browser.postMessage({ id, revoke: true }).catch(() => {});
      void send(`${id}/revoke`, {}).catch(() => {});
    }
    ended();
  };
  const fail = () => {
    if (!signal.aborted) showRefusal("Browser sharing stopped. Check the desktop connection and share again.");
    stop();
  };
  window.addEventListener("pagehide", stop, { signal });
  window.addEventListener(
    "apple-pi-browser-ended",
    (e) => {
      if (id && (e as CustomEvent).detail === id) stop();
    },
    { signal },
  );
  async function execute({ key, command }: Command) {
    if (signal.aborted) return;
    const result = await browser.postMessage({ id, command });
    if (!signal.aborted) await send(`${id}/reply`, { key, result });
  }
  async function start() {
    const grant = await browser.postMessage({ share: agent.name });
    if (typeof grant !== "string") return stop();
    if (signal.aborted) {
      await browser.postMessage({ id: grant, revoke: true });
      return;
    }
    id = grant;
    await send("grant", { id, agent: agent.id });
    if (signal.aborted) return;
    update(`${agent.name} controls this tab`);
    await stream<Command>(`${path}/${id}/commands`, (event) => void execute(event).catch(fail), signal);
    stop();
  }
  void start().catch(fail);
  return stop;
}

function Sharing({ browser, agent, done }: { browser: Bridge; agent: TrajectoryInfo; done: () => void }) {
  const [status, update] = useState("");
  // Hold the chosen identity across workspace state refreshes, not the live
  // trajectory object (which is replaced on every host event).
  const [selected] = useState(agent);
  useLayoutEffect(() => share(browser, selected, update, done), [browser, selected, done]);
  if (nativeControls) return null;
  return (
    <>
      <span className="browser-notice" role="status">
        {status || `Confirm control for ${selected.name} on this device…`}
      </span>
      <button type="button" className="btn stop" onClick={done}>
        {status ? "Take back control" : "Cancel"}
      </button>
    </>
  );
}

function useNativeControls(agents: TrajectoryInfo[], choose: (id: string) => void, hide: () => void) {
  // Keep an open native menu intact as unrelated host events arrive.
  const roster = useMemo(
    () => (controls ? JSON.stringify(agents.map(({ id, name }) => ({ id, name }))) : ""),
    [agents],
  );
  useLayoutEffect(() => {
    if (controls)
      void controls.postMessage(JSON.parse(roster)).catch(() => showRefusal("Could not update browser controls."));
  }, [roster]);
  useLayoutEffect(() => {
    if (!nativeControls) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener("apple-pi-browser-share", (event) => choose((event as CustomEvent<string>).detail), {
      signal,
    });
    window.addEventListener("apple-pi-browser-hide", hide, { signal });
    return () => controller.abort();
  }, [choose, hide]);
}

export function LocalAccess({ hide }: { hide: () => void }) {
  const { state } = useContext(Workspace);
  const agents = useMemo(() => state?.trajectories.filter((a) => !a.held) ?? [], [state?.trajectories]);
  const [chosen, choose] = useState("");
  const done = useCallback(() => choose(""), []);
  useNativeControls(agents, choose, hide);
  const agent = chosen && agents.find((a) => a.id === chosen);
  if (bridge && agent) return <Sharing browser={bridge} agent={agent} done={done} />;
  if (nativeControls) return null;
  return (
    <>
      <span className="browser-notice">You control this tab</span>
      {bridge && (
        <div className="browser-share">
          <AgentPicker
            state={state}
            agents={agents}
            label="Give control of this tab to an agent"
            placeholder={agents.length ? "Give control…" : "No agents available"}
            selected=""
            disabled={!agents.length}
            onSelect={choose}
          />
        </div>
      )}
    </>
  );
}
