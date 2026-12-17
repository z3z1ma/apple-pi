import { useContext, useState } from "react";
import type * as api from "./api.ts";
import { type Need, useDeferredNeeds } from "./attention.ts";
import { humanAuthor } from "./identity.ts";
import { agentStyle, Mark, viewTitle } from "./marks.tsx";
import { summary } from "./reply-summary.ts";
import { NeedResponse } from "./sheet.tsx";
import { When } from "./time.tsx";
import { Workspace } from "./views/host.tsx";
import "./feed-needs.css";

// Keep an unfinished answer when the reader opens the chat for context and returns.
const drafts = new Map<string, string>();

function author(need: Need) {
  if (need.who) return need.who;
  if ("request" in need) return humanAuthor(need.request);
  if ("choice" in need) return viewTitle(need.choice.path);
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

function FeedNeed({ state, need, later, initial }: Item & { initial: boolean }) {
  const { answer, open } = useContext(Workspace);
  const [expanded, setExpanded] = useState(initial);
  const remote = need.peerDeferred !== undefined;
  const localAgent = !remote && need.who;
  const [receipt, setReceipt] = useState("");
  if (receipt)
    return (
      <p className="feed-need-note" role="status">
        {receipt}
      </p>
    );
  return (
    <article className="feed-need" style={localAgent ? agentStyle(state, localAgent) : undefined}>
      <button
        className="feed-need-toggle"
        aria-expanded={remote ? undefined : expanded}
        onClick={remote ? need.act : () => setExpanded(!expanded)}
      >
        <NeedByline state={state} need={need} later={later} expanded={expanded} />
      </button>
      {expanded && !remote && (
        <div className="feed-need-body sheet">
          <NeedResponse
            feed
            state={state}
            need={need}
            drafts={drafts}
            onDone={setReceipt}
            onCompose={answer ?? need.act}
          />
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

export function FeedNeeds({ needs, state }: { needs: Need[]; state: api.HostState }) {
  const deferred = useDeferredNeeds(needs);
  const [all, setAll] = useState(false);
  if (!needs.length) return null;
  const visible = all ? needs : needs.slice(0, 4);
  const first = visible.find((need) => need.peerDeferred === undefined && !deferred.has(need.key));
  return (
    <section className="feed-needs" aria-label="Pending requests">
      <h2 className="label">
        <i className="attn-sq" />
        Needs you <span className="count">{needs.length}</span>
      </h2>
      {visible.map((need) => (
        <FeedNeed key={need.key} state={state} need={need} later={deferred.has(need.key)} initial={need === first} />
      ))}
      {needs.length > 4 && (
        <button className="link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${needs.length - 4} more`}
        </button>
      )}
    </section>
  );
}
