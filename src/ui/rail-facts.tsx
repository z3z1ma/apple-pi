// Identity, status accents and branch counts are identical on every machine.
import type { TrajectoryInfo } from "./api.ts";
import type { activity } from "./facts.ts";
import { PinGlyph } from "./marks.tsx";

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

export function rowStatus(doing: ReturnType<typeof activity>, t: TrajectoryInfo) {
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
