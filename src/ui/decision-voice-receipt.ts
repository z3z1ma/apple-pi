import { useContext, useSyncExternalStore } from "react";
import type { DecisionContribution, DecisionInvitation } from "../core/decision-room.ts";
import type { Elicitation } from "../core/elicitation.ts";
import { operationPath } from "../core/operation-names.ts";
import { decisionDetail, postReceipt } from "./api.ts";
import { Live } from "./facts.ts";
import { personAddress, session } from "./identity.ts";

type Entry = DecisionContribution | DecisionInvitation;
function entries(record: Elicitation, invite: boolean): Entry[] {
  return invite ? record.room!.invitations : record.room!.contributions;
}
function sameContent(entry: Entry, invite: boolean, params: Record<string, unknown>) {
  if (invite) {
    if (!("to" in entry)) return false;
    const { kind, id } = entry.to;
    return kind === "person" ? personAddress(id) === params.to : kind === "agent" && id === params.to;
  }
  return (
    "refs" in entry &&
    entry.replyTo === params.replyTo &&
    JSON.stringify(entry.refs) === JSON.stringify(params.refs) &&
    JSON.stringify(entry.answer) === JSON.stringify(params.answer)
  );
}
// There is no client nonce. Never treat a pre-existing copy as a receipt, or
// claim a later matching entry in the room came from this particular click.
function attempt(record: Elicitation, invite: boolean, params: Record<string, unknown>) {
  const after = entries(record, invite).at(-1)?.id ?? 0;
  const me = session()?.person.id;
  function matches(entry: Entry) {
    return (
      Number.isSafeInteger(entry.id) &&
      entry.id > after &&
      entry.author.kind === "person" &&
      entry.author.id === me &&
      entry.revision === params.revision &&
      entry.body === params.body &&
      sameContent(entry, invite, params)
    );
  }
  async function check() {
    const detail = await decisionDetail("elicitation", record.id, AbortSignal.timeout(30000));
    if (detail.type !== "elicitation" || detail.record.id !== record.id || detail.record.createdAt !== record.createdAt)
      throw new Error("Unexpected decision");
    return entries(detail.record, invite).find(matches)?.id;
  }
  return { matches, check };
}

type Check = () => Promise<number | undefined>;
type Recovery =
  | { check: Check; phase: "unknown" | "checking" | "failed" | "missing" }
  | { check: Check; phase: "found"; id: number };
type Status = { busy?: boolean; error?: string; recovery?: Recovery };
// As with the in-memory draft, a lock belongs to every view of this editor,
// including a newly opened view while a write or its read-back is in flight.
const states = new Map<string, Status>();
const changes = new EventTarget();
function subscribe(notify: () => void) {
  changes.addEventListener("change", notify);
  return () => changes.removeEventListener("change", notify);
}
function set(key: string, next?: Status) {
  if (next) states.set(key, next);
  else states.delete(key);
  changes.dispatchEvent(new Event("change"));
}
async function readBack(key: string, check: Check) {
  set(key, { recovery: { phase: "checking", check } });
  try {
    const id = await check();
    set(key, { recovery: id ? { phase: "found", check, id } : { phase: "missing", check } });
  } catch {
    set(key, { recovery: { phase: "failed", check } });
  }
}
export function useVoicePublish(key: string, record: Elicitation, invite: boolean) {
  const status = useSyncExternalStore(subscribe, () => states.get(key));
  const live = useContext(Live);
  async function publish(params: Record<string, unknown>, done: () => void) {
    if (states.has(key) || !live) return;
    const { matches, check } = attempt(record, invite, params);
    set(key, { busy: true });
    try {
      const path = operationPath(invite ? "decision_invite" : "decision_contribute");
      const result = await postReceipt(path, params, AbortSignal.timeout(30000));
      // Even a host error can follow an already committed invitation.
      if (result.error !== undefined) return set(key, { error: result.error, recovery: { phase: "unknown", check } });
      const entry = invite ? result.invitation : result.contribution;
      if (!result.text.endsWith(`decision:${record.id}.`) || !matches(entry as Entry))
        throw new Error("Unexpected receipt");
    } catch {
      return set(key, { recovery: { phase: "unknown", check } });
    }
    set(key);
    done();
  }
  function recover(clear: () => void) {
    const recovery = status?.recovery;
    if (!recovery || recovery !== states.get(key)?.recovery) return;
    if (recovery.phase === "found") clear();
    else if (recovery.phase !== "missing") return;
    set(key);
  }
  function check() {
    const recovery = status?.recovery;
    if (recovery && recovery.phase !== "checking" && recovery === states.get(key)?.recovery)
      void readBack(key, recovery.check);
  }
  return { ...status, live, publish, check, recover };
}
