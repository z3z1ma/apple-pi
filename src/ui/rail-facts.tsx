// Identity, status accents and branch counts are identical on every machine.
import { useMemo } from "react";
import { useClock } from "./time.tsx";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { activity, age } from "./facts.ts";
import { PinGlyph } from "./marks.tsx";

type RowFacts = { doing: ReturnType<typeof activity>; ago: string };

// Only age and activity detail can change between host snapshots. Reuse the
// snapshot until a displayed label changes; don't redraw every emblem each second.
export function useRowFacts(state: HostState | undefined, t: TrajectoryInfo | undefined, showAge: boolean) {
  const select = useMemo(() => {
    if (!state || !t) return () => undefined;
    let checked: number | undefined;
    let facts: RowFacts | undefined;
    return (now: number) => {
      if (checked === now) return facts;
      const ago = showAge ? age(t.last_entry_at ?? t.created_at, now) : "";
      const doing = activity(state, t, now);
      if (facts?.ago !== ago || facts.doing.detail !== doing.detail) facts = { doing, ago };
      checked = now;
      return facts;
    };
  }, [state, t, showAge]);
  return useClock(select);
}

// An unread count: quiet text, never a block.
export const Unread = ({ count }: { count: number }) =>
  count > 0 ? <span className="unread">{count} new</span> : null;

export function AgentIdentity({
  t,
  pinned,
  under,
}: {
  t: TrajectoryInfo;
  pinned: boolean;
  under?: string | undefined;
}) {
  return (
    <span className="nm">
      <span className="who-name">{t.name}</span>
      {pinned && <PinGlyph on />}
      {t.parent_seq !== null && (
        <span className="from">
          ⑂ {under ? `${t.parent ?? "retired"} ` : ""}#{t.parent_seq}
        </span>
      )}
      {under && !t.parent && <span className="from">under {under}</span>}
    </span>
  );
}

// Keep full activity descriptions in the row title, not in the narrow status slot.
const shortStatus = new Map([
  ["awaiting events", "waiting"],
  ["no entries yet", "new"],
  ["waits for a line", "waits for line"],
]);

export function agentStatus(
  t: TrajectoryInfo,
  doing: Pick<RowFacts["doing"], "word" | "detail" | "needs" | "failed">,
  snoozed: boolean,
  archived: boolean,
) {
  if (t.directoryError) return "Folder error";
  if (archived) return "On leave";
  if (snoozed) return "Snoozed";
  if (t.pending > 0 && !doing.needs && !doing.failed) return `${t.pending} queued`;
  return (
    <>
      {shortStatus.get(doing.word) ?? doing.word}
      {doing.detail && <span className="activity-detail"> · {doing.detail}</span>}
    </>
  );
}

export function rowStatus(doing: Pick<ReturnType<typeof activity>, "needs" | "failed">, t: TrajectoryInfo) {
  return doing.needs && t.state !== "running" ? " attn-fact" : doing.failed ? " fail-fact" : "";
}

export function BranchFacts({
  count,
  unread,
  asks,
  working,
  idle,
  quiet,
}: {
  count: number;
  unread: number;
  asks: number;
  working: number;
  idle: number;
  quiet: number;
}) {
  return (
    <>
      <span className="branch-size">
        {count} {count === 1 ? "agent" : "agents"}
      </span>
      {unread > 0 && <Unread count={unread} />}
      {asks > 0 && (
        <span className="rollup-asks attn-fact" title={`${asks} asks`}>
          <i className="need-dot" />
          <span className="rail-label">{asks}</span>
        </span>
      )}
      {working > 0 && <span>{working} working</span>}
      {idle > 0 && <span className="branch-rest">{idle} idle</span>}
      {quiet > 0 && <span className="branch-rest">{quiet} quiet</span>}
    </>
  );
}

export function DirectoryLabel({ cwd, label, count }: { cwd: string; label: string; count: number }) {
  return (
    <>
      <svg className="folder-chevron" viewBox="0 0 12 12" aria-hidden="true">
        <path d="m4 3 3 3-3 3" />
      </svg>
      <svg className="directory-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M1.5 3h5l1.5 2h6.5v8h-13z" />
      </svg>
      <span className="rail-label">{label}</span>
      <span className="directory-size">{count}</span>
      {label !== cwd && (
        <span className="directory-parent" title={cwd} dir="rtl">
          <bdi>{cwd.slice(0, -label.length).replace(/^\/(Users|home)\/[^/]+\//, "~/")}</bdi>
        </span>
      )}
    </>
  );
}

export function DirectoryNew({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button className="directory-new" title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      +
    </button>
  );
}
