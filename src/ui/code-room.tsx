import { lazy, Suspense, useEffect, useReducer, useRef, useState } from "react";
import type { RoomAction, RoomEntry, RoomView } from "../core/code-room.ts";
import { codeLimit } from "../core/shared-edit.ts";
import type { HostState } from "./api.ts";
import { dirty, type Buffers } from "./codebase-buffers.ts";
import { RoomClient, postRoom, scope } from "./code-room-client.ts";
import { RepositoryBrowser } from "./code-room-browser.tsx";
import { RoomControls } from "./code-room-controls.tsx";
import { ask } from "./controls.tsx";
import { networkPeer } from "./network-scope.ts";
import { useDirectory } from "./remote-directory.tsx";
import "./code-room.css";

const Editor = lazy(async () => ({ default: (await import("./code-room-editor.tsx")).CodeRoomEditor }));
// Keep unsent work in this page, never in persistent storage or a local file.
const recovery = new Map<string, { path: string; text: string }>();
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
function Document({ client }: { client: RoomClient }) {
  const { buffer, view } = client.doc!;
  const files = useRef<HTMLDivElement>(null);
  useEffect(() => {
    files.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view.path]);
  if (!view.path)
    return (
      <>
        <Presence client={client} view={view} />
        <RepositoryBrowser client={client} />
      </>
    );
  const peers = view.members.flatMap((m) => {
    const s = view.draft.selections[m.key];
    return m.key !== view.key && s ? [{ ...m, ...m.viewport, ...buffer.project(s) }] : [];
  });
  return (
    <>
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
      <Presence client={client} view={view} />
      <Suspense fallback={<p className="empty">Loading editor…</p>}>
        <Editor
          path={view.path}
          text={buffer.text}
          selection={client.selection}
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
function Room({ client, leave, refresh }: { client: RoomClient; leave: () => void; refresh: () => void }) {
  const [, render] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    let previous = "";
    const stop = client.start(() => {
      render();
      const meta = JSON.stringify([client.ended, client.agents, client.doc?.view.files.map((f) => f.path)]);
      if (meta !== previous) {
        previous = meta;
        refresh();
      }
    });
    return () => {
      stop();
      if (client.doc?.buffer.dirty)
        recovery.set(client.scope.tab, { path: client.doc.view.path, text: client.doc.buffer.text });
    };
  }, [client, refresh]);
  async function exit() {
    if (
      client.doc?.buffer.dirty &&
      !(await ask(
        "Leave before syncing?",
        "A copy will remain in this browser page until you reload.",
        "Leave session",
      ))
    )
      return;
    leave();
  }
  if (client.ended) return <LastCopy client={client} exit={exit} />;
  return <LiveRoom client={client} exit={exit} />;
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
function LiveRoom({ client, exit }: RoomProps) {
  return (
    <section className="code-room" aria-label="Live code session">
      <header className="code-room-row">
        <strong>
          {client.entry.open ? "Open to network" : "Invite only"} · <bdi>{client.entry.host.owner}</bdi> /{" "}
          <bdi>{client.entry.title}</bdi>
        </strong>
        {client.entry.repository && client.doc?.view.path && <RepositoryBrowser client={client} />}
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
      {client.doc ? <Document client={client} /> : <p className="empty">Connecting…</p>}
    </section>
  );
}
function Recovery() {
  const [, render] = useReducer((n) => n + 1, 0);
  // Room cleanup runs after render and before the new pane's effects.
  useEffect(() => {
    if (recovery.size) render();
  }, []);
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
function savedFiles(root: string, snapshot: Buffers) {
  return snapshot.tabs.flatMap((tab) => {
    if (
      !tab.file?.identity ||
      dirty(tab) ||
      tab.error ||
      tab.saving ||
      tab.text.replace(/\r\n/g, "\n").length > codeLimit
    )
      return [];
    return [{ path: tab.path, identity: tab.file.identity, revision: tab.file.revision, root }];
  });
}
function directoryFiles(current: RoomEntry | undefined, root: string, snapshot: Buffers) {
  return current?.root && root !== current.root ? [] : savedFiles(root, snapshot);
}
function controlsEnabled(client: RoomClient | undefined) {
  return !networkPeer && !client?.ended;
}
function controlsFor(client: RoomClient | undefined) {
  return { agents: client?.agents ?? [], files: client?.doc?.view.files.map((f) => f.path) ?? [] };
}
async function manage(
  action: RoomAction,
  client: RoomClient | undefined,
  files: ReturnType<typeof savedFiles>,
  root: string,
  active: string | null,
  set: (client?: RoomClient) => void,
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
    set(new RoomClient(entry));
    return failed;
  } else if (type === "add") {
    const file = files.find((f) => f.path === action.path);
    if (!file) throw new Error("Refresh the file before sharing.");
    await postRoom({ type, file, id: client?.entry.id });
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
export function useCodeRoom(state: HostState, root: string, snapshot: Buffers, chat: (id: string) => void) {
  const { data, refresh } = useDirectory();
  const [client, set] = useState<RoomClient>();
  const [, render] = useReducer((n) => n + 1, 0);
  const rooms = data?.codeRooms ?? [];
  const current = client?.entry;
  const join = (entry: RoomEntry) => set(new RoomClient(entry));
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
  const controls = data && controlsEnabled(client) && (
    <RoomControls
      state={state}
      directory={data}
      root={root}
      active={snapshot.active}
      available={files.map((f) => f.path)}
      rooms={rooms}
      current={current}
      {...controlsFor(client)}
      join={join}
      chat={chat}
      act={act}
    />
  );
  const pane = client ? <Room client={client} leave={() => set(undefined)} refresh={render} /> : null;
  return { filesLabel: pane ? "Local files" : "Files", controls, pane, recovery: !client && <Recovery /> };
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
