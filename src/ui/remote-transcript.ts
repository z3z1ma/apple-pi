import { useEffect, useRef, useState } from "react";
import type { NetworkDecision } from "../core/network.ts";
import type { NetworkOrbit } from "../core/network-orbit.ts";
import { decisions, orbit, transcript, type Destination, type RemoteEntry } from "./network-api.ts";

function cursor(before: number | undefined, after: number | undefined) {
  if (before !== undefined) return { before };
  return after === undefined ? {} : { after };
}

// The parent is keyed by viewer and destination. Never carry a cursor across agents.
// Only the remote host appends entries; even a successful send is not a transcript row.
export function useSharedRecord({ peer, id }: Destination, isOrbit: boolean) {
  const [system, setSystem] = useState<NetworkOrbit>();
  const [authorized, allow] = useState(false);
  const [entries, setEntries] = useState<RemoteEntry[]>();
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [before, setBefore] = useState<number>();
  const [revision, refresh] = useState(0);
  const latest = useRef<number>(undefined);
  // Never fetch a transcript for an Orbit link. Recheck the selected surface
  // on return without dropping an established live room during the switch.
  useEffect(() => {
    latest.current = undefined;
    setEntries(undefined);
    setSystem(undefined);
    setBefore(undefined);
    setMore(false);
    setError("");
  }, [isOrbit]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function readChat() {
      const after = latest.current;
      const batch = await transcript({ peer, id }, signal, cursor(before, after));
      if (signal.aborted) return;
      if (after === undefined || before !== undefined) setMore(Boolean(batch[0]?.seq));
      if (before !== undefined) {
        setEntries((rows) => batch.concat(rows ?? []));
        setBefore(undefined);
        return;
      }
      if (batch.length) latest.current = batch.at(-1)!.seq;
      setEntries((rows) => (rows && batch.length ? rows.concat(batch) : (rows ?? batch)));
      timer = window.setTimeout(poll, batch.length === 50 ? 100 : 2500);
    }
    async function readOrbit() {
      const result = await orbit({ peer, id }, signal);
      if (signal.aborted) return;
      setSystem(result);
      timer = window.setTimeout(poll, 3000);
    }
    async function poll() {
      try {
        if (isOrbit) await readOrbit();
        else await readChat();
        if (signal.aborted) return;
        allow(true);
        setError("");
      } catch (reason) {
        if (signal.aborted) return;
        // A refusal may be revocation. Remove the projection and disable writes, even if the directory lags.
        // A dropped fetch shouldn't discard a prompt in the independently
        // authorized live room. HTTP refusals and malformed replies do.
        if (!(reason instanceof TypeError || (reason instanceof DOMException && reason.name === "TimeoutError")))
          allow(false);
        setSystem(undefined);
        latest.current = undefined;
        setEntries(undefined);
        setMore(false);
        setBefore(undefined);
        setError(String(reason));
        timer = window.setTimeout(poll, 5000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [peer, id, before, revision, isOrbit]);
  return {
    entries,
    empty: !error && !entries?.length,
    ready: !!(isOrbit ? system : entries),
    canCompose: !isOrbit || system?.center.visibility === "write",
    system,
    authorized,
    revision,
    error,
    more,
    loading: before !== undefined,
    earlier: () => setBefore(entries?.[0]?.seq),
    refresh: () => refresh((n) => n + 1),
  };
}

export function useDecisions({ peer, id }: Destination, revision: number) {
  const [pending, setPending] = useState<NetworkDecision[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll() {
      try {
        const result = await decisions({ peer, id }, signal);
        if (signal.aborted) return;
        setPending(result);
        setFailed(false);
      } catch {
        if (signal.aborted) return;
        setPending([]);
        setFailed(true);
      }
      timer = window.setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [peer, id, revision]);
  return { pending, failed };
}
