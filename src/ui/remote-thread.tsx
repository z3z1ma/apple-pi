import { DiscussionEntries } from "./discussion-context.tsx";
import { type ReactNode, memo, useContext, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { InertProse } from "./inert-prose.tsx";
import type { NetworkAgent, NetworkDirectory, NetworkPeer } from "../core/network.ts";
import type { RemoteEntry } from "./network-api.ts";
import { TranscriptControls } from "./remote-transcript-controls.tsx";
import { Copy } from "./controls.tsx";
import { agentStyle, HumanMark, Mark } from "./marks.tsx";
import { wordsOf } from "./record-facts.ts";
import { RemoteOrbit } from "./remote-orbit.tsx";
import { setParam } from "./route.ts";
import { Icon } from "./nucleus/controls.tsx";
import { LiveChat } from "./live-chat.tsx";
import { SharedCopies } from "./network-evidence.tsx";
import { RemoteCompose } from "./remote-compose.tsx";
import { machineName, useDirectory } from "./remote-directory.tsx";
import { RemoteDecision } from "./remote-decision.tsx";
import { useDecisions, useSharedRecord } from "./remote-transcript.ts";
import { Afterglow } from "./nucleus/afterglow.tsx";
import { Live, When } from "./time.tsx";
import { MobileRecordTitle, useMobileHeader } from "./mobile-switcher-header.tsx";
import "./remote-thread.css";

type Target = { address: string; agent: NetworkAgent; host: NetworkPeer };
function Heading({ address, agent, host, refresh, orbit }: Target & { refresh: () => void; orbit?: boolean }) {
  const mobile = useMobileHeader();
  const mark = <Mark id={address} name={agent.name} size="lg" ring={agent.state === "running" ? "waiting" : null} />;
  return (
    <header className="viewhead record-head">
      {mobile ? (
        <MobileRecordTitle name={agent.name} subtitle={agent.state} mark={mark} />
      ) : (
        <>
          {orbit === undefined ? (
            mark
          ) : (
            <button
              type="button"
              className="record-nucleus"
              title={orbit ? "Return to chat" : "View in Nucleus"}
              aria-label={orbit ? "Return to chat" : "View in Nucleus"}
              onClick={() => setParam("lens", orbit ? null : "orbit")}
            >
              {mark}
            </button>
          )}
          <div className="titles">
            <h1 title={address}>{agent.name}</h1>
            <span className="head-state">{agent.state}</span>
          </div>
        </>
      )}
      <div className="actions">
        {orbit !== undefined && (
          <div className="remote-views" role="group" aria-label="Shared agent view">
            <button type="button" aria-pressed={!orbit} onClick={() => orbit && setParam("lens", null)}>
              Chat
            </button>
            <button type="button" aria-pressed={orbit} onClick={() => !orbit && setParam("lens", "orbit")}>
              <Icon name="orbit" />
              Orbit
            </button>
          </div>
        )}
        <button className="btn small" onClick={refresh}>
          Refresh
        </button>
      </div>
      <div className="fact-line remote-facts">
        <b>{host.owner}</b>
        <span title={address}>
          {machineName(host)} <Copy value={address} label="Copy agent address" />
        </span>
        <span>
          {agent.visibility === "write"
            ? "Read & write"
            : agent.visibility === "contact"
              ? "Message only"
              : "Read only"}
        </span>
      </div>
    </header>
  );
}

function Tool({ label, text }: { label: string; text: string }) {
  return (
    <details className="remote-tool">
      <summary>{label}</summary>
      <Copy value={text} label="Copy tool text" />
      <pre>{text}</pre>
    </details>
  );
}

function Participant({ sender, owner }: { sender: string; owner: string | undefined }) {
  return (
    <>
      <HumanMark size="xs" />
      <b title={sender}>
        <bdi>{owner ?? sender}</bdi> · Collaborator
      </b>
    </>
  );
}

function Author({ stored, address, name }: { stored: RemoteEntry; address: string; name: string }) {
  if (stored.entry.type === "message")
    return (
      <>
        <Mark id={address} name={name} size="sm" />
        <b>{name}</b>
      </>
    );
  if (stored.source === "note") return <b>Host</b>;
  const details = stored.entry.details;
  if (stored.source === "peer") {
    if (details?.sender?.endsWith("/human"))
      return <Participant sender={details.sender} owner={details.networkOwner} />;
    return (
      <b>
        Peer · <bdi>{details?.sender ?? "Message"}</bdi>
      </b>
    );
  }
  return (
    <>
      <HumanMark size="xs" />
      <b>Owner</b>
    </>
  );
}

function Delivery({ text }: { text: string }) {
  const split = text.startsWith("From: ") ? text.indexOf("\n\n") : -1;
  if (split < 0) return <p className="remote-text">{text}</p>;
  return (
    <>
      <details className="network-attribution">
        <summary>Message details</summary>
        {text.slice(0, split)}
      </details>
      <p className="remote-text">{text.slice(split + 2)}</p>
    </>
  );
}

function DeliveryCopies({ stored, address }: { stored: RemoteEntry; address: string }) {
  if (stored.entry.type !== "custom_message") return null;
  const details = stored.entry.details;
  const [peer, id] = address.split("/");
  return (
    <>
      {details?.advisor && (
        <p className="fact-line">
          With <bdi>{details.advisor}</bdi>
        </p>
      )}
      <SharedCopies files={details?.sharedAttachments} to={{ peer: peer!, id: id! }} seq={stored.seq} />
    </>
  );
}
function Content({ stored, address, name }: { stored: RemoteEntry; address: string; name: string }) {
  const { entry } = stored;
  const message = entry.type === "message" ? entry.message : null;
  const text = wordsOf(entry.type === "custom_message" ? entry : message);
  if (message?.role === "toolResult")
    return <Tool label={`${message.toolName} · ${message.isError ? "Error" : "Result"}`} text={text} />;
  const assistant = message?.role === "assistant";
  return (
    <>
      {text && (
        <>
          <div className="author">
            <span className="by">
              <Author stored={stored} address={address} name={name} />
            </span>
            <Copy value={text} label="Copy message" />
          </div>
          <div className="said">{assistant ? <InertProse text={text} /> : <Delivery text={text} />}</div>
        </>
      )}
      <DeliveryCopies address={address} stored={stored} />
      {assistant &&
        message.content.map(
          (block, index) =>
            block.type === "toolCall" && <Tool key={index} label={`${block.name} · Call`} text={block.arguments} />,
        )}
    </>
  );
}

const Entry = memo(function Entry(props: { stored: RemoteEntry; address: string; name: string; children?: ReactNode }) {
  const { seq, entry } = props.stored;
  return (
    <article
      className="entry"
      tabIndex={-1}
      data-seq={seq}
      data-turn={entry.type === "custom_message" ? true : undefined}
    >
      <div className="mg">
        <span>#{seq}</span>
        <When at={entry.timestamp} />
      </div>
      <div className="bd">
        <Content {...props} />
        {props.children}
      </div>
    </article>
  );
});

// Preserve the old first row's on-screen position across a prepend, even in
// browsers without scroll anchoring. The reader may keep moving while it loads.
function useReading(log: ReturnType<typeof useSharedRecord>) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ row: HTMLElement; top: number }>(undefined);
  const [away, setAway] = useState<number>();
  const following = away === undefined;
  const pause = () => setAway((seen) => seen ?? log.entries?.at(-1)?.seq ?? -1);
  const resume = () => setAway(undefined);
  // Measure relative to the content, not the screen: include fractional line
  // heights, but not scrolling or toolbar movement during the request.
  const position = (row: HTMLElement) => row.getBoundingClientRect().top - content.current!.getBoundingClientRect().top;
  const earlier = useEffectEvent(() => {
    if (!log.more || log.loading) return;
    // Anchor inside the first row; a new preceding turn can add a separator.
    const row = content.current?.querySelector<HTMLElement>(".entry > .bd");
    if (!row) return;
    anchor.current = { row, top: position(row) };
    log.earlier();
  });
  useLayoutEffect(() => {
    if (log.loading || !anchor.current) return;
    const { row, top } = anchor.current;
    anchor.current = undefined;
    if (!row.isConnected) return;
    const el = viewport.current!;
    if (following) el.scrollTop = el.scrollHeight;
    else el.scrollTop = Math.round(el.scrollTop + position(row) - top);
  }, [log.loading, following, log.entries?.[0]?.seq]);
  useLayoutEffect(() => {
    const target = edge.current;
    if (!log.more || !target || log.loading) return;
    let active = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!active || !entry?.isIntersecting) return;
        observer.disconnect();
        earlier();
      },
      { root: viewport.current, rootMargin: "500px 0px 0px" },
    );
    observer.observe(target);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [log.more, log.loading, log.entries?.[0]?.seq]);
  useLayoutEffect(() => {
    if (!following) return;
    const el = viewport.current!;
    const bottom = () => {
      el.scrollTop = el.scrollHeight;
    };
    bottom();
    const observer = new ResizeObserver(bottom);
    observer.observe(el);
    observer.observe(content.current!);
    return () => observer.disconnect();
  }, [following]);
  const count = away === undefined ? 0 : log.entries?.filter(({ seq }) => seq > away).length;
  const arrivals = !following && (
    <button
      className="arrivals"
      onClick={() => {
        viewport.current?.focus({ preventScroll: true });
        resume();
      }}
    >
      {count ? `${count} new` : "Latest"} ↓
    </button>
  );
  return { viewport, content, following, pause, resume, edge, arrivals };
}

function useInlineDecisions({
  log,
  target,
  self,
}: {
  log: ReturnType<typeof useSharedRecord>;
  target: Target;
  self: string;
}) {
  const { agent, host } = target;
  const to = { peer: host.id, id: agent.id };
  const { cards, failed } = useDecisions(to, log.revision);
  const groups = new Map<number | undefined, ReactNode[]>();
  if (!log.entries) return { groups, failed, cards: [] };
  const rows = new Set(log.entries.map((row) => row.seq));
  for (const item of cards) {
    const anchor = item.seq !== undefined && rows.has(item.seq) ? item.seq : undefined;
    const group = groups.get(anchor) ?? [];
    group.push(
      <RemoteDecision
        key={`${item.type}:${item.id}`}
        item={item}
        scope={self}
        to={to}
        writable={agent.visibility === "write"}
        refresh={log.refresh}
      />,
    );
    groups.set(anchor, group);
  }
  return { groups, failed, cards };
}

function Log({ log, target, self }: { log: ReturnType<typeof useSharedRecord>; target: Target; self: string }) {
  const { agent, address } = target;
  const mood = agent.state === "running" ? "running" : "idle";
  const { groups, failed, cards } = useInlineDecisions({ log, target, self });
  const { viewport, content, following, pause, resume, edge, arrivals } = useReading(log);
  return (
    <>
      <TranscriptControls
        viewport={viewport}
        entries={log.entries}
        decisions={cards}
        failed={failed}
        pause={pause}
        resume={resume}
        more={log.more}
        loading={log.loading}
      />
      <div className="log-frame">
        <Afterglow id={address} mood={mood} />
        <div
          className={`doc log${following ? " following" : ""}`}
          ref={viewport}
          tabIndex={-1}
          role="region"
          aria-label="Shared transcript"
          aria-busy={log.loading}
          onScroll={({ currentTarget: el }) =>
            el.scrollHeight - el.scrollTop - el.clientHeight < 8 ? resume() : pause()
          }
          onFocusCapture={(event) => {
            if ((event.target as HTMLElement).closest(".collaborative-decision")) pause();
          }}
          onClickCapture={(event) => {
            if ((event.target as HTMLElement).closest("summary, .collaborative-decision, .sent-attachments")) pause();
          }}
          onKeyDown={(event) => {
            if (event.key === "End" && event.target === event.currentTarget) resume();
            if (event.key === "Escape" && (event.target as HTMLElement).matches(".entry")) {
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
        >
          <div className="log-in" ref={content}>
            {!!log.entries?.length && (
              <div ref={edge} className="remote-page-edge" role="status">
                {log.loading && "Loading earlier entries…"}
              </div>
            )}
            {log.empty && !cards.length && (
              <p className="empty" role="status">
                {log.entries ? "No shared entries yet." : "Loading transcript…"}
              </p>
            )}
            {log.entries?.map((stored) => (
              <Entry key={stored.seq} stored={stored} name={agent.name} address={address}>
                {groups.get(stored.seq)}
              </Entry>
            ))}
            {groups.get(undefined)}
          </div>
        </div>
        {arrivals}
      </div>
    </>
  );
}

function OrbitBody({ log, host }: { log: ReturnType<typeof useSharedRecord>; host: NetworkPeer }) {
  if (log.system) return <RemoteOrbit system={log.system} host={host} />;
  return log.error ? null : (
    <p className="empty" role="status">
      Loading Orbit…
    </p>
  );
}

function ConversationError({ error, isOrbit, reload }: { error: string; isOrbit: boolean; reload: () => void }) {
  return (
    <p className="remote-unavailable" role="alert">
      {isOrbit ? "Orbit" : "Transcript"} unavailable. {error}{" "}
      <button className="link" onClick={reload}>
        Retry {isOrbit ? "Orbit" : "transcript"}
      </button>
    </p>
  );
}

function Conversation({ target, self, refresh }: { target: Target; self: string; refresh: () => void }) {
  const { address, agent, host } = target;
  const to = { peer: host.id, id: agent.id };
  const isOrbit = new URLSearchParams(location.search).get("lens") === "orbit";
  const log = useSharedRecord(to, isOrbit);
  function reload() {
    log.refresh();
    refresh();
  }
  return (
    <DiscussionEntries.Provider value={log.entries}>
      <section className="remote-thread record-view conversation" style={agentStyle(undefined, agent.name, address)}>
        <Heading {...target} refresh={reload} orbit={isOrbit} />
        {log.error && <ConversationError error={log.error} isOrbit={isOrbit} reload={reload} />}
        {isOrbit ? (
          <OrbitBody log={log} host={host} />
        ) : (
          (log.authorized || !log.error) && <Log log={log} target={target} self={self} />
        )}
        {log.authorized && (
          <LiveChat
            orbit={isOrbit}
            key={agent.visibility}
            peer={host}
            name={agent.name}
            id={agent.id}
            refresh={reload}
          />
        )}
        {log.ready && (
          <RemoteCompose
            to={to}
            name={agent.name}
            self={self}
            writable={log.canCompose && agent.visibility === "write"}
            refresh={reload}
          />
        )}
      </section>
    </DiscussionEntries.Provider>
  );
}

function sharedTarget(address: string, data: NetworkDirectory): Target | undefined {
  const host = data.peers.find((peer) => peer.id === address.split("/")[0]);
  if (!host?.online || host.owner === data.self.owner) return;
  const agent = host.agents.find((item) => `${host.id}/${item.id}` === address);
  if (agent && agent.visibility !== "private") return { address, host, agent };
  return;
}

function unavailable(live: boolean, error: string, data: NetworkDirectory | undefined, address: string) {
  if (!live) return "Disconnected from this workspace.";
  if (error) return error;
  if (!data?.online) return "The network relay is unavailable.";
  const peer = data.peers.find((item) => item.id === address.split("/")[0]);
  if (peer?.online === false) return "The remote machine is offline.";
  if (peer?.available === false) return "Could not check sharing on the remote machine.";
  return "This agent is unavailable or no longer shared with you.";
}

export function RemoteThread({ address }: { address: string }) {
  const { data, error, refresh } = useDirectory();
  const live = useContext(Live);
  if (!data && !error) return <p className="empty">Connecting…</p>;
  const target = data?.online && sharedTarget(address, data);
  if (!live || error || !target)
    return (
      <div className="empty remote-unavailable" role="alert">
        {unavailable(live, error, data, address)}{" "}
        <button className="btn small" onClick={refresh}>
          Retry directory
        </button>
      </div>
    );
  const { owner, user, host } = target.host;
  const scope = JSON.stringify([data.self.id, data.self.owner, owner, user, host, address]);
  if (target.agent.visibility === "contact")
    return (
      <section
        key={scope}
        className="remote-thread record-view"
        style={agentStyle(undefined, target.agent.name, address)}
      >
        <Heading {...target} refresh={refresh} />
        <p className="empty">You can send messages. Transcript and pending decisions are private.</p>
        <RemoteCompose
          to={{ peer: target.host.id, id: target.agent.id }}
          name={target.agent.name}
          self={scope}
          contact
          writable
          refresh={refresh}
        />
      </section>
    );
  return <Conversation key={scope} target={target} self={scope} refresh={refresh} />;
}
