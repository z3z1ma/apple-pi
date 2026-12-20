import { lazy, Suspense, useEffect, useReducer, useState } from "react";
import type { RoomAction, RoomEntry, RoomView } from "../core/code-room.ts";
import { codeLimit } from "../core/shared-edit.ts";
import type { HostState } from "./api.ts";
import { dirty, type Buffers } from "./codebase-buffers.ts";
import { RoomClient, postRoom, scope } from "./code-room-client.ts";
import { RoomControls } from "./code-room-controls.tsx";
import { ask } from "./controls.tsx";
import { networkPeer } from "./network-scope.ts";
import { useDirectory } from "./remote-directory.tsx";
import "./code-room.css";

const Editor = lazy(async () => ({ default: (await import("./code-room-editor.tsx")).CodeRoomEditor }));
// Keep unsent work in this page, never in persistent storage or a local file.
const recovery = new Map<string, { path: string; text: string }>();
function Presence({ client, view }: { client: RoomClient; view: RoomView }) {
  return (
    <div className="code-room-people" aria-label="Participants">
      {view.members.map((m) => {
        const self = m.key === view.key,
          following = m.key === client.follow;
        const label = `${m.name} · ${m.path}:${m.line || "–"}`;
        return (
          <button
            key={m.key}
            disabled={self || client.blocked}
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
              <bdi>{m.path}</bdi>:{m.line || "–"}
            </span>
          </button>
        );
      })}
    </div>
  );
}
function Document({ client }: { client: RoomClient }) {
  const { buffer, view } = client.doc!;
  const peers = view.members.flatMap((m) => {
    const s = view.draft.selections[m.key];
    return m.key !== view.key && s ? [{ ...m, ...buffer.project(s) }] : [];
  });
  const saved = view.files.find((f) => f.path === view.path)?.saved && !buffer.dirty;
  return (
    <>
      <div className="code-room-files">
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
          onInput={(text, a, h) => client.input(a, h, text)}
          onSelection={(a, h) => client.input(a, h)}
          onSave={() => void client.save()}
          onComposition={(active) => {
            client.composing = active;
            if (!active) client.wake();
          }}
          onUnfollow={() => client.select(view.path)}
        />
      </Suspense>
      <footer className="code-room-row">
        <span>
          {buffer.dirty ? "Sync pending" : saved ? "Saved on host" : "Shared draft · not saved"} · r{buffer.revision}
        </span>
        {client.entry.root ? (
          <button
            className="btn small primary"
            disabled={saved || client.blocked || !!client.error || client.switching}
            onClick={() => void client.save()}
          >
            {client.saving ? "Saving…" : "Save to disk"}
          </button>
        ) : (
          <span>Host saves to disk</span>
        )}
      </footer>
    </>
  );
}
function Room({ client, leave, refresh }: { client: RoomClient; leave: () => void; refresh: () => void }) {
  const [, render] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    let previous = "";
    const stop = client.start(() => {
      render();
      const meta = JSON.stringify([client.agents, client.doc?.view.files.map((f) => f.path)]);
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
  return (
    <section className="code-room" aria-label="Live code session">
      <header className="code-room-row">
        <strong>
          Live · <bdi>{client.entry.host.owner}</bdi> / <bdi>{client.entry.title}</bdi>
        </strong>
        <button className="btn small" onClick={exit}>
          Leave session
        </button>
      </header>
      {(client.error || client.notice) && (
        <div className="codebase-error" role="alert">
          {client.error || client.notice} {client.error && "Retrying. Copy any edits before leaving."}
        </div>
      )}
      {client.doc ? <Document client={client} /> : <p className="empty">Connecting…</p>}
    </section>
  );
}
function Recovery() {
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
function controlsFor(client: RoomClient | undefined) {
  return { agents: client?.agents ?? [], files: client?.doc?.view.files.map((f) => f.path) ?? [] };
}
async function manage(
  action: RoomAction,
  client: RoomClient | undefined,
  files: ReturnType<typeof savedFiles>,
  set: (client?: RoomClient) => void,
) {
  const { type } = action;
  if (type === "create" || type === "add") {
    const file = files.find((f) => f.path === action.path);
    if (!file) throw new Error("Refresh the file before sharing.");
    if (type === "create") set(new RoomClient(await postRoom({ type, file, peer: action.peer })));
    else await postRoom({ type, file, id: client?.entry.id });
  } else if (type === "dismiss") await postRoom({ type, ...scope(action.room) });
  else if (type === "end") {
    await postRoom({ type, id: action.room.id });
    set(undefined);
  } else if (client) await changeAccess(client, action);
}
async function changeAccess(client: RoomClient, action: RoomAction) {
  if ("agent" in action) client.agents = await postRoom({ ...action, ...client.scope });
  else client.entry = await postRoom({ ...action, id: client.entry.id });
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
    await manage(action, client, files, set);
    client?.wake();
    render();
    refresh();
  }
  const controls = data && !networkPeer && (
    <RoomControls
      state={state}
      directory={data}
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
