import { type KeyboardEvent, useContext, useLayoutEffect, useRef, useState } from "react";
import type * as api from "./api.ts";
import { type Need, useDeferredNeeds } from "./attention.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { summary } from "./reply-summary.ts";
import { NeedResponse } from "./sheet.tsx";
import { When } from "./time.tsx";
import { Workspace } from "./views/host.tsx";
import "./feed-needs.css";

function author(need: Need) {
  if (need.who) return need.who;
  return "Workspace";
}

type Item = { state: api.HostState; need: Need; later: boolean };

function NeedByline({ state, need, later, expanded }: Item & { expanded: boolean }) {
  const remote = need.peerDeferred !== undefined;
  const action = remote ? "Open ↗" : expanded ? "Collapse" : need.kind === "Start" ? "Review" : need.kind;
  return (
    <>
      <span className="feed-need-origin">
        {!remote && need.who && <Mark state={state} name={need.who} size="sm" />}
        <b>{author(need)}</b>
        <When at={need.at} />
        {later && <span>Later</span>}
        <span className="feed-need-action">{action}</span>
      </span>
      {!expanded && <span className="feed-need-preview">{summary(need.what) || "View request"}</span>}
    </>
  );
}

// Only disclosure buttons own row navigation. Arrow keys inside a form belong to its fields.
function modified(event: KeyboardEvent<HTMLButtonElement>) {
  return (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  );
}

function moveRequest(event: KeyboardEvent<HTMLButtonElement>) {
  if (modified(event)) return;
  const arrow = event.key === "ArrowDown" || event.key === "ArrowUp";
  if (!arrow && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const row = event.currentTarget;
  const rows = [...row.closest(".feed-needs")!.querySelectorAll<HTMLButtonElement>(".feed-need-toggle")];
  const next = arrow
    ? rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)
    : event.key === "Home"
      ? 0
      : rows.length - 1;
  rows[next]?.focus();
}

function queueHint(need: Need, later: boolean) {
  const action = later ? "restore" : "defer";
  if ("services" in need || need.kind === "Weigh in") return `Review or ${action} in Needs you`;
  return `Review, ${action} or dismiss in Needs you`;
}

type Receipt = { line: string; record: string | null };
type Report = { report: (receipt: Receipt) => void };

function FeedNeed({
  state,
  need,
  later,
  initial,
  report,
  place,
}: Item & Report & { initial: boolean; place: RequestPlace }) {
  const { open } = useContext(Workspace);
  const [expanded, setExpanded] = useState(() => place.expanded.get(need.key) ?? initial);
  const [done, setDone] = useState(false);
  const remote = need.peerDeferred !== undefined;
  const localAgent = !remote && need.who;
  const showResponse = expanded && !remote;
  function finish(line: string) {
    setDone(true);
    report({ line, record: "services" in need ? null : need.key });
  }
  if (done) return null;
  return (
    <article className="feed-need" style={localAgent ? agentStyle(state, localAgent) : undefined}>
      <div className="feed-need-head">
        <button
          className="feed-need-toggle"
          aria-expanded={remote ? undefined : expanded}
          onKeyDown={moveRequest}
          onClick={
            remote
              ? need.act
              : () => {
                  place.expanded.set(need.key, !expanded);
                  setExpanded(!expanded);
                }
          }
        >
          <NeedByline state={state} need={need} later={later} expanded={expanded} />
        </button>
        {showResponse && (
          <button className="link" aria-haspopup="dialog" title={queueHint(need, later)} onClick={need.act}>
            Open in queue
          </button>
        )}
      </div>
      {showResponse && (
        <div className="feed-need-body sheet">
          <NeedResponse state={state} need={need} onDone={finish} />
          {localAgent && (
            <button className="link feed-need-chat" onClick={() => open(`agent:${localAgent}`)}>
              Open chat with {localAgent} ↗
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export type RequestPlace = { top: number; all: boolean; expanded: Map<string, boolean> };
type Requests = { needs: Need[]; state: api.HostState; place: RequestPlace };
const limit = 4;

function Pending({ needs, state, report, place }: Requests & Report) {
  const deferred = useDeferredNeeds(needs);
  const [all, setAll] = useState(place.all);
  const revealing = useRef(false);
  const list = useRef<HTMLElement>(null);
  // The new rows appear *before* Show fewer; otherwise Tab skips all of them.
  useLayoutEffect(() => {
    if (revealing.current) list.current?.querySelectorAll<HTMLButtonElement>(".feed-need-toggle")[limit]?.focus();
    revealing.current = false;
  }, [all]);
  const visible = all ? needs : needs.slice(0, limit);
  const first = visible.find((need) => need.peerDeferred === undefined && !deferred.has(need.key));
  return (
    <section className="feed-needs" aria-label="Pending requests" ref={list}>
      <h2 className="label">
        <i className="attn-sq" />
        Needs you <span className="count">{needs.length}</span>
      </h2>
      {visible.map((need) => (
        <FeedNeed
          key={"services" in need ? JSON.stringify([need.key, need.at, need.services]) : need.key}
          state={state}
          need={need}
          later={deferred.has(need.key)}
          initial={need === first}
          place={place}
          report={report}
        />
      ))}
      {needs.length > limit && (
        <button
          className="link"
          aria-expanded={all}
          onClick={() => {
            revealing.current = !all;
            place.all = !all;
            setAll(!all);
          }}
        >
          {all ? "Show fewer" : `Show ${needs.length - limit} more`}
        </button>
      )}
    </section>
  );
}

// A host update may remove the row (even the last row) before the submission resolves.
export function FeedNeeds({ needs, state, place }: Requests) {
  const { open } = useContext(Workspace);
  const [receipt, report] = useState<Receipt>();
  const note = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (receipt && document.activeElement === document.body) note.current?.focus();
  }, [receipt]);
  return (
    <>
      {receipt && (
        <p className="feed-need-note" ref={note} role="status" tabIndex={-1}>
          {receipt.line}
          {receipt.record && (
            <button className="link" onClick={() => open(receipt.record!)}>
              View record ↗
            </button>
          )}
          <button
            className="link"
            onClick={(event) => {
              const feed = event.currentTarget.closest<HTMLElement>(".feed-scroll");
              (feed?.querySelector<HTMLButtonElement>(".feed-need-toggle") ?? feed)?.focus();
              report(undefined);
            }}
          >
            Hide receipt
          </button>
        </p>
      )}
      {!!needs.length && <Pending place={place} needs={needs} state={state} report={report} />}
    </>
  );
}
