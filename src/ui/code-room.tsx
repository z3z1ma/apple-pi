import { lazy, Suspense, useEffect, useReducer, useRef } from "react";
import type { CodebaseFile } from "../core/codebase.ts";
import type { RoomAction, RoomEntry, RoomView } from "../core/code-room.ts";
import { codeLimit } from "../core/shared-edit.ts";
import { dirty, type Buffers } from "./codebase-buffers.ts";
import { type RoomClient, postRoom, scope } from "./code-room-client.ts";
import { RoomChat, RoomChatToggle } from "./code-room-chat.tsx";
import { useRoomSeat, useRoomChanges } from "./workspace-rooms.ts";
import { CodeIcon } from "./codebase-tools.tsx";
import { KEYS, Kbd } from "./keys.tsx";
import { RoomControls } from "./code-room-controls.tsx";
import { ask } from "./controls.tsx";
import { useDirectory } from "./remote-directory.tsx";
import "./code-room.css";

const Editor = lazy(async () => ({ default: (await import("./code-room-editor.tsx")).CodeRoomEditor }));
function focus(m: RoomView["members"][number]) {
  const area = m.viewport;
  if (area && (m.line < area.first || m.line > area.last)) return `${area.first}–${area.last}`;
  return m.line || "–";
}
function Presence({ client, view }: { client: RoomClient; view: RoomView }) {
  return (
    <div className="code-room-people" aria-label="Participants">
      {view.members.map((m) => {
        const self = m.key === view.key,
          following = m.key === client.follow;
        const position = m.path ? `${m.path}:${focus(m)}` : "Browsing";
        const label = `${m.name} · ${position}`;
        return (
          <button
            key={m.key}
            disabled={self || client.blocked || !m.path}
            aria-pressed={following}
            aria-label={`${self ? "You" : following ? "Stop following" : "Follow"} ${label}`}
            title={`${label} · ${m.peer}`}
            onClick={() => client.select(m.path, following ? null : m.key)}
          >
            <i style={{ backgroundColor: m.color }} />
            {self ? "You" : following ? "Following " : ""}
            {!self && <bdi>{m.name}</bdi>}
            {m.agent ? " (agent)" : ""}
            <span>
              <bdi>{position}</bdi>
            </span>
          </button>
        );
      })}
    </div>
  );
}
type Explore = (path: string) => void;
function Document({ client, explore }: { client: RoomClient; explore: Explore }) {
  const { buffer, view } = client.doc!;
  const files = useRef<HTMLDivElement>(null);
  useEffect(() => {
    files.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view.path]);
  if (!view.path)
    return (
      <>
        <div className="codebase-empty room-ready">
          <section aria-label="Open a shared file">
            <span className="label">Session connected</span>
            <h2>
              <bdi>{client.entry.title}</bdi>
            </h2>
            <button onClick={() => explore("")}>
              Find shared file <Kbd of={KEYS.codebase.quickFile} />
            </button>
            <p>Choose a file in the tree or follow someone above to see what they’re working on.</p>
          </section>
        </div>
      </>
    );
  const peers = view.members.flatMap((m) => {
    const s = view.draft.selections[m.key];
    return m.key !== view.key && s ? [{ ...m, ...m.viewport, ...buffer.project(s) }] : [];
  });
  return (
    <>
      <div className="room-tabs">
        <button
          className="codebase-tree-refresh"
          title="Reveal in shared files"
          aria-label="Reveal in shared files"
          onClick={() => explore(view.path)}
        >
          <CodeIcon name="file" />
        </button>
        <div className="code-room-files" ref={files}>
          {view.files.map((f) => (
            <button
              key={f.path}
              title={f.path}
              aria-pressed={view.path === f.path}
              disabled={client.blocked}
              onClick={() => client.select(f.path)}
            >
              <bdi>{f.path}</bdi>
              {!f.saved && " •"}
            </button>
          ))}
        </div>
      </div>
      <Suspense fallback={<p className="empty">Loading editor…</p>}>
        <Editor
          path={view.path}
          text={buffer.text}
          selection={client.selection}
          focusRequest={client.focusRequest - client.focused}
          onFocus={() => {
            client.focused = client.focusRequest;
          }}
          firstLine={client.viewport?.first ?? 1}
          follow={client.follow}
          peers={peers}
          readOnly={client.switching}
          compare={client.comparison}
          onViewport={(first, last) => {
            client.viewport = { first, last };
          }}
          onLimit={() => client.limit()}
          onInput={(text, a, h) => client.input(a, h, text)}
          onSelection={(a, h) => client.input(a, h)}
          onSave={() => void client.save(view)}
          onComposition={(active) => {
            client.composing = active;
            if (!active) client.wake();
          }}
          onUnfollow={() => client.select(view.path)}
        />
      </Suspense>
      <RoomFooter client={client} />
    </>
  );
}
function RoomFooter({ client }: { client: RoomClient }) {
  const { buffer, view } = client.doc!;
  const saved = view.files.find((f) => f.path === view.path)?.saved && !buffer.dirty;
  return (
    <footer className="code-room-row">
      <span>
        {buffer.dirty ? "Sync pending" : saved ? "Saved on host" : "Shared draft · not saved"} · r{buffer.revision}
      </span>
      <Compare client={client} />{" "}
      {client.entry.root ? (
        <button
          className="btn small primary"
          disabled={saved || client.blocked || !!client.error || client.switching}
          onClick={() => void client.save(view)}
        >
          {client.saving ? "Saving…" : "Save to disk"}
        </button>
      ) : (
        <span>Host saves to disk</span>
      )}
    </footer>
  );
}
function Room({ client, leave, explore }: { client: RoomClient; leave: () => void; explore: Explore }) {
  useRoomChanges();
  async function exit() {
    const warnings = [
      client.doc?.buffer.dirty && "A copy of unsynced file edits will remain in this page until you reload.",
      client.chat.draft && "Your session chat draft will be discarded. Messages already in flight may still arrive.",
    ].filter(Boolean);
    if (warnings.length && !(await ask("Leave session?", warnings.join(" "), "Leave session"))) return;
    leave();
  }
  if (client.ended) return <LastCopy client={client} exit={exit} />;
  return <LiveRoom client={client} exit={exit} explore={explore} />;
}
type RoomProps = { client: RoomClient; exit: () => Promise<void> };
function LastCopy({ client, exit }: RoomProps) {
  return (
    <section className="code-room" aria-label="Ended code session">
      <header className="code-room-row">
        <strong role="alert">Session ended or access removed.</strong>
        <button className="btn small" onClick={exit}>
          Leave session
        </button>
      </header>
      {client.chat.draft && (
        <div className="room-last-copy">
          <p>Copy your session chat draft before leaving. Delivery was not confirmed.</p>
          <textarea readOnly aria-label="Session chat draft" value={client.chat.draft} />
        </div>
      )}
      {client.doc?.view.path && (
        <div className="room-last-copy">
          <p>Copy any edits you want to keep before leaving. This copy no longer syncs.</p>
          <bdi>{client.doc.view.path}</bdi>
          <textarea readOnly aria-label="Last local copy" value={client.doc.buffer.text} />
        </div>
      )}
    </section>
  );
}
function SessionTitle({ client }: { client: RoomClient }) {
  const { title, host, open } = client.entry;
  return (
    <div className="room-heading" title={`${title} · ${host.owner} · ${host.id}`}>
      <strong>
        <bdi>{title}</bdi>
      </strong>
      <span>
        {open ? "Open to network" : "Invite only"} · <bdi>{host.owner}</bdi>
      </span>
    </div>
  );
}
function LiveRoom({ client, exit, explore }: RoomProps & { explore: Explore }) {
  return (
    <section className="code-room" aria-label="Live code session">
      <header className="code-room-row">
        {client.doc ? <Presence client={client} view={client.doc.view} /> : <span />}
        <RoomChatToggle client={client} />
        <button className="btn small" onClick={exit}>
          Leave session
        </button>
      </header>
      {(client.error || client.notice) && (
        <div className="codebase-error" role="alert">
          <span>
            {client.error || client.notice} {client.error && "Retrying. Copy any edits before leaving."}
          </span>
        </div>
      )}
      <div className="code-room-work">
        <div className="code-room-document">
          {client.doc ? <Document client={client} explore={explore} /> : <p className="empty">Connecting…</p>}
        </div>
        <RoomChat client={client} />
      </div>
    </section>
  );
}
function Recovery({ recovery }: { recovery: ReturnType<typeof useRoomSeat>["room"]["recovery"] }) {
  const [, render] = useReducer((n) => n + 1, 0);
  return (
    <>
      {Array.from(recovery, ([id, { path, text }]) => (
        <details key={id} className="code-room-recovery">
          <summary>Unsynced copy · {path} · lost on reload</summary>
          <textarea readOnly value={text} aria-label="Unsynced edits" />
          <button
            className="btn small"
            onClick={() => {
              recovery.delete(id);
              render();
            }}
          >
            Discard copy
          </button>
        </details>
      ))}
    </>
  );
}
// The saved revision is immutable across edits to this or other tabs. Only
// borderline files need a scan: each CRLF can shrink by at most one unit.
const fitsRoom = new WeakMap<CodebaseFile, boolean>();
function withinRoomLimit(file: CodebaseFile) {
  if (file.text.length <= codeLimit) return true;
  if (file.text.length > 2 * codeLimit) return false;
  const cached = fitsRoom.get(file);
  if (cached !== undefined) return cached;
  const fits = file.text.replace(/\r\n/g, "\n").length <= codeLimit;
  fitsRoom.set(file, fits);
  return fits;
}
function savedFiles(root: string, snapshot: Buffers) {
  return snapshot.tabs.flatMap((tab) => {
    if (!tab.file?.identity || dirty(tab) || tab.error || tab.saving || !withinRoomLimit(tab.file)) return [];
    return [{ path: tab.path, identity: tab.file.identity, revision: tab.file.revision, root }];
  });
}
function directoryFiles(current: RoomEntry | undefined, root: string, snapshot: Buffers) {
  return current?.root && root !== current.root ? [] : savedFiles(root, snapshot);
}
function reviewSelection(client: RoomClient | undefined) {
  if (!client?.doc || client.blocked || client.switching || client.ended || client.error) return;
  const { anchor, head } = client.selection;
  if (anchor === head) return;
  const { buffer } = client.doc;
  const line = (end: number) => buffer.text.slice(0, end).split("\n").length;
  const start = line(Math.min(anchor, head));
  const end = line(Math.max(anchor, head) - 1);
  return {
    label: `${start === end ? `line ${start}` : `lines ${start}–${end}`} at revision ${buffer.revision}`,
    text: buffer.text.slice(Math.min(anchor, head), Math.max(anchor, head)),
  };
}
function controlsFor(client: RoomClient | undefined) {
  const view = client?.doc?.view;
  return {
    seatKey: client?.scope.tab,
    selection: () => reviewSelection(client),
    sessionPath: view?.path,
    sessionPeers: Array.from(new Set(view?.members.map((m) => m.peer))),
    agents: client?.agents ?? [],
    files: view?.files.map((f) => f.path) ?? [],
  };
}
function sharedFile(action: Extract<RoomAction, { type: "add" }>, files: ReturnType<typeof savedFiles>) {
  return action.file ?? files.find((f) => f.path === action.path);
}
async function manage(
  action: RoomAction,
  client: RoomClient | undefined,
  files: ReturnType<typeof savedFiles>,
  root: string,
  active: string | null,
  set: (entry?: RoomEntry) => void,
) {
  const { type } = action;
  if (type === "create") {
    const { peers, open, repository } = action;
    const file = files.find((f) => f.path === (repository ? active : action.path));
    if (!repository && !file) throw new Error("Refresh the file before sharing.");
    const { failed, ...entry } = await postRoom<RoomEntry & { failed?: string[] }>({
      type,
      peers,
      open,
      repository,
      root,
      file,
    });
    set(entry);
    return failed;
  } else if (type === "add") {
    const file = sharedFile(action, files);
    if (!file) throw new Error("Refresh the file before sharing.");
    if (!client) throw new Error("Leave and rejoin before adding a file.");
    await postRoom({ type, file, id: client.entry.id });
  } else if (type === "dismiss") await postRoom({ type, ...scope(action.room) });
  else if (type === "end") {
    await postRoom({ type, id: action.room.id });
    set(undefined);
  } else if (client) return changeAccess(client, action);
  return undefined;
}
async function changeAccess(client: RoomClient, action: RoomAction) {
  if ("agent" in action) client.agents = await postRoom({ ...action, ...client.scope });
  else {
    const { failed, ...entry } = await postRoom<RoomEntry & { failed?: string[] }>({ ...action, id: client.entry.id });
    client.entry = entry;
    return failed;
  }
  return undefined;
}
function roomTools(
  active: RoomClient | undefined,
  client: RoomClient | undefined,
  move: () => void,
  controls: React.ReactNode,
) {
  if (active && !client)
    return (
      <button className="btn small" onClick={move} title="Move the live session from the other pane">
        Session here
      </button>
    );
  return client?.ended ? null : controls;
}
export function useCodeRoom(root: string, snapshot: Buffers) {
  const { data, refresh } = useDirectory();
  const { room, client, active, move, join } = useRoomSeat();
  const [, render] = useReducer((n) => n + 1, 0);
  const current = client?.entry;
  function set(entry?: RoomEntry) {
    if (entry) join(entry);
    else if (client) room.leave(client);
  }
  const files = directoryFiles(current, root, snapshot);
  async function act(action: RoomAction) {
    const failed = await manage(action, client, files, root, snapshot.active, set);
    client?.wake();
    render();
    refresh();
    if (failed?.length)
      throw new Error(`Session active. Could not invite: ${failed.join(", ")}. Check connectivity and try again.`);
  }
  useEffect(() => {
    if (!client) return;
    const entry = data?.codeRooms?.find(
      (r) => r.id === client.entry.id && r.host.id === client.entry.host.id && r.access === client.entry.access,
    );
    if (entry && entry !== client.entry) {
      client.entry = entry;
      render();
    }
  }, [data, client]);
  const info = controlsFor(client);
  const controls = data && (
    <RoomControls
      directory={data}
      root={root}
      active={snapshot.active}
      available={files.map((f) => f.path)}
      rooms={data.codeRooms ?? []}
      current={current}
      {...info}
      join={join}
      act={act}
    />
  );
  const pane = (explore: Explore) =>
    client ? <Room key={client.scope.tab} client={client} leave={() => room.leave(client)} explore={explore} /> : null;
  return {
    seatKey: info.seatKey,
    access: data && current && !client?.ended ? { root, directory: data, current, ...info, act } : undefined,
    controls: roomTools(active, client, move, controls),
    client,
    pane,
    heading: client && <SessionTitle client={client} />,
    recovery: !client && <Recovery recovery={room.recovery} />,
  };
}

function Compare({ client }: { client: RoomClient }) {
  return (
    <button className="link" aria-pressed={client.comparison !== undefined} onClick={() => void client.compare()}>
      {client.comparison !== undefined
        ? "Hide changes"
        : client.entry.root
          ? "Compare with saved"
          : "Changes since opening"}
    </button>
  );
}
