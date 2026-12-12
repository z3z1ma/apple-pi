import { useEffect, useState } from "react";
import type { TeamAction, TeamRequest, TeamResult, TeamSnapshot } from "../core/team.ts";
import { request } from "./api.ts";
import { personalKey } from "./identity.ts";
import { pane } from "./pane.ts";

async function teamApi<T>(init: RequestInit, query = "") {
  const response = await request(`/api/team${query}`, init);
  if (!response.ok) throw new Error((await response.json()).error ?? `Team answered ${response.status}.`);
  return (await response.json()) as T;
}

// Do not let a poll that predates a write overwrite a newer snapshot, or turn a
// failed refresh into a directory that appears to be live.
export function useTeam(taskId: string | undefined) {
  const [data, setData] = useState<TeamSnapshot>();
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll() {
      try {
        const snapshot = await teamApi<TeamSnapshot>({ signal }, taskId ? `?task=${encodeURIComponent(taskId)}` : "");
        if (signal.aborted) return;
        setData(snapshot);
        setError("");
      } catch (reason) {
        if (signal.aborted) return;
        setError(String(reason));
      }
      timer = window.setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [revision, taskId]);
  return { data, error, refresh: () => refresh((n) => n + 1) };
}

export type Submit = (action: TeamAction, id?: string) => Promise<TeamResult | undefined>;

export function useTeamSubmit(refresh: () => void) {
  const [receipt, setReceipt] = useState("");
  const [failure, setFailure] = useState("");
  const [sending, setSending] = useState(false);
  const submit: Submit = async (action, id = crypto.randomUUID()) => {
    setSending(true);
    setReceipt("");
    setFailure("");
    try {
      const result = await teamApi<TeamResult>({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...action, id } satisfies TeamRequest),
      });
      setReceipt(result.text);
      return result;
    } catch (reason) {
      setFailure(String(reason));
      return undefined;
    } finally {
      setSending(false);
      refresh();
    }
  };
  return { submit, receipt, failure, sending };
}

// Each tab, viewer, destination and operation has its own draft. The request ID
// travels with its exact fields through a lost response, navigation or reload.
type Fields = Record<string, string>;
type Draft = { id: string; fields: Fields };
const memory = new Map<string, Draft>();
function load(key: string): Draft | undefined {
  return memory.get(key) ?? JSON.parse(sessionStorage.getItem(key) ?? "null");
}
function save(key: string, draft: Draft | undefined) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
    memory.delete(key);
  } catch {
    if (draft) memory.set(key, draft);
  }
}
const fresh = (): Draft => ({ id: crypto.randomUUID(), fields: {} });
export function useTeamDraft(scope: string, submit: Submit) {
  const key = personalKey(`apple-pi:team:${pane ? "split" : "main"}:${scope}`);
  const [draft, setDraft] = useState(() => load(key) ?? fresh());
  function set(name: string, value: string) {
    const next = { id: crypto.randomUUID(), fields: { ...draft.fields, [name]: value } };
    save(key, next);
    setDraft(next);
  }
  const field = (name: string) => ({
    value: draft.fields[name] ?? "",
    onChange: (event: { currentTarget: { value: string } }) => set(name, event.currentTarget.value),
  });
  async function send(action: TeamAction) {
    const result = await submit(action, draft.id);
    if (result && load(key)?.id === draft.id) {
      save(key, undefined);
      setDraft(fresh());
    }
    return result;
  }
  return { field, fields: draft.fields, set, send };
}
