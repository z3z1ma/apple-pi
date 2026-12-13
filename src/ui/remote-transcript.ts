import { useEffect, useRef, useState } from "react";
import type { NetworkDecision } from "../core/network.ts";
import { decisions, transcript, type Destination, type RemoteEntry } from "./network-api.ts";

function cursor(before: number | undefined, after: number | undefined) {
  if (before !== undefined) return { before };
  return after === undefined ? {} : { after };
}

// The parent is keyed by viewer and destination. Never carry a cursor across agents.
// Only the remote host appends entries; even a successful send is not a transcript row.
export function useTranscript({ peer, id }: Destination) {
  const [entries, setEntries] = useState<RemoteEntry[]>();
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [before, setBefore] = useState<number>();
  const [revision, refresh] = useState(0);
  const latest = useRef<number>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll() {
      try {
        const after = latest.current;
        const batch = await transcript({ peer, id }, signal, cursor(before, after));
        if (signal.aborted) return;
        // A short page is not necessarily the first: a large tool result can fill a page.
        if (after === undefined || before !== undefined) setMore(Boolean(batch[0]?.seq));
        if (before !== undefined) {
          setEntries((rows) => batch.concat(rows ?? []));
          setBefore(undefined);
          return;
        }
        if (batch.length) latest.current = batch.at(-1)!.seq;
        setEntries((rows) => (rows && batch.length ? rows.concat(batch) : (rows ?? batch)));
        setError("");
        timer = window.setTimeout(poll, batch.length === 50 ? 100 : 2500);
      } catch (reason) {
        if (signal.aborted) return;
        // A refusal may be revocation. Remove the projection and disable writes, even if the directory lags.
        latest.current = undefined;
        setEntries(undefined);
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
  }, [peer, id, before, revision]);
  return {
    entries,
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
