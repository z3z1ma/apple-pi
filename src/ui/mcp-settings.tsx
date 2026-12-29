import { useState, useEffect, useLayoutEffect, useRef } from "react";
import type { McpConnection, McpChange, McpSettings as Settings } from "../core/mcp.ts";
import { inspectMcp, mcpSettings } from "./api.ts";
import { networkPeer, remoteSignInNotice } from "./network-scope.ts";
import { ask } from "./controls.tsx";
import { McpEditor } from "./mcp-editor.tsx";
import "./mcp-settings.css";

const catalogs = { tools: "Tools", resources: "Resources", templates: "Resource templates", prompts: "Prompts" };
type Catalog = keyof typeof catalogs;

function CatalogList({ server, category }: { server: McpConnection; category: Catalog }) {
  const [items, setItems] = useState<Record<string, unknown>[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    inspectMcp(server, category, controller.signal).then(setItems, (reason) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not inspect server.");
    });
    return () => controller.abort();
  }, [server, category]);
  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p role="status">Loading {catalogs[category].toLowerCase()}…</p>;
  if (!items.length) return <p role="status">No {catalogs[category].toLowerCase()} advertised.</p>;
  return (
    <div className="mcp-catalog" tabIndex={0}>
      {items.map((item, i) => (
        <details key={i}>
          <summary>
            <code>{typeof item.name === "string" ? item.name : `Item ${i + 1}`}</code>
            {typeof item.description === "string" && <span>{item.description}</span>}
          </summary>
          <pre>{JSON.stringify(item, null, 2)}</pre>
        </details>
      ))}
    </div>
  );
}

function Inspector({ server, close }: { server: McpConnection; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => dialog.current!.showModal(), []);
  const [category, setCategory] = useState<Catalog>("tools");
  return (
    <dialog className="mcp-inspector" ref={dialog} aria-labelledby="mcp-inspector-title" onClose={close}>
      <div className="form">
        <div className="mcp-head">
          <h2 id="mcp-inspector-title">Inspect {server.name}</h2>
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Done
          </button>
        </div>
        <label>
          Advertised by the server
          <select value={category} onChange={(e) => setCategory(e.target.value as Catalog)}>
            {Object.entries(catalogs).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <CatalogList key={category} server={server} category={category} />
      </div>
    </dialog>
  );
}

const status = {
  disabled: "Disabled",
  ready: "On demand",
  connecting: "Connecting…",
  connected: "Connected",
  error: "Connection failed",
  "sign-in": "Sign-in required",
};
type SessionChange = Exclude<McpChange, { action: "save" }>;
type Action = Exclude<SessionChange["action"], "remove">;
function canSignIn(server: McpConnection) {
  return server.transport === "http" && (server.auth === "oauth" || server.status === "sign-in" || server.signedIn);
}
function SessionActions({ server, run }: { server: McpConnection; run: (action: Action) => void }) {
  if (!server.enabled) return null;
  if (server.status === "connected" || server.status === "connecting")
    return (
      <button
        className="btn"
        type="button"
        title="Close this session. Agents can reconnect on demand."
        onClick={() => run("disconnect")}
      >
        Disconnect
      </button>
    );
  const oauth = canSignIn(server);
  return (
    <>
      {(!oauth || server.signedIn) && (
        <button className="btn" type="button" onClick={() => run("connect")}>
          Connect
        </button>
      )}
      {oauth && (
        <button className="btn" type="button" onClick={() => run("authorize")}>
          {server.signedIn ? "Sign in again" : "Sign in"}
        </button>
      )}
    </>
  );
}

function Authorization({ url }: { url: string }) {
  const link = URL.parse(url);
  if (
    !link ||
    (link.protocol !== "https:" &&
      !(link.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(link.hostname)))
  )
    return <p role="alert">Sign-in link unavailable.</p>;
  return (
    <p role="status">
      {networkPeer ? "On this computer," : "On the host computer,"}{" "}
      <a className="link" href={link.href} target="_blank" rel="noopener noreferrer">
        open {link.host}
      </a>{" "}
      within five minutes, then check sign-in here.
    </p>
  );
}

function Source({ server }: { server: McpConnection }) {
  if (!server.source) return <bdi>{server.transport === "http" ? server.url : server.command}</bdi>;
  return (
    <>
      {server.transport === "http" ? "HTTP" : "Host command"} · Pi file <bdi className="mcp-path">{server.source}</bdi>
    </>
  );
}

function Target({ server }: { server: McpConnection }) {
  return (
    <>
      {server.serverDescription && (
        <p>
          From server: <bdi>{server.serverDescription}</bdi>
        </p>
      )}
      <div className="mcp-target">
        <Source server={server} />
        <br />
        {server.project ? (
          <>
            Only in <bdi>{server.project}</bdi>
          </>
        ) : (
          "All projects"
        )}
        {server.approved && " · Approved"}
        {server.signedIn && " · OAuth saved"}
      </div>
      {server.requiresApproval && (
        <p>Review the file before approving. Changes to this configuration require new approval.</p>
      )}
    </>
  );
}

function approve(server: McpConnection) {
  if (!server.source) return false;
  const warning =
    server.transport === "stdio"
      ? "The command runs on this host without a sandbox."
      : "The server may receive project data and configured credentials.";
  return ask(
    `Approve ${server.name} for this project?`,
    [
      { heading: "Review this server in the source file first", items: [{ name: "Pi file", detail: server.source }] },
      warning,
      "Agents in this project, including background agents, can start and use the enabled server. Changes to the configuration require fresh approval.",
    ],
    "Approve",
  );
}

type ActionProps = {
  server: McpConnection;
  run: (action: Action) => void;
  edit: () => void;
  inspect: () => void;
  checkSignIn: (() => void) | undefined;
};
function ConnectionActions({ server, run, edit, inspect, checkSignIn }: ActionProps) {
  if (server.requiresApproval)
    return (
      <button className="btn" type="button" aria-haspopup="dialog" onClick={() => run("approve")}>
        Approve
      </button>
    );
  return (
    <>
      {checkSignIn ? (
        <button type="button" className="btn" onClick={checkSignIn}>
          Check sign-in
        </button>
      ) : (
        <SessionActions server={server} run={run} />
      )}
      {server.status === "connected" && (
        <button type="button" className="btn" onClick={inspect} aria-haspopup="dialog">
          Inspect
        </button>
      )}
      {!server.source && (
        <button type="button" className="btn" onClick={edit} aria-haspopup="dialog">
          Edit
        </button>
      )}
      {server.signedIn && (
        <button type="button" className="btn" onClick={() => run("sign-out")}>
          Sign out
        </button>
      )}
      {server.approved && (
        <button type="button" className="btn" onClick={() => run("revoke")}>
          Revoke
        </button>
      )}
    </>
  );
}

type Outcome = { name?: string; error?: string; url?: string };
function Connection({
  server,
  busy,
  change,
  edit,
  inspect,
  result,
}: {
  server: McpConnection;
  busy: boolean;
  change: (action?: SessionChange, focusName?: string) => void;
  edit: () => void;
  inspect: () => void;
  result: Outcome | undefined;
}) {
  const { name, revision } = server;
  async function run(action: Action) {
    if (action === "approve" && !(await approve(server))) return;
    if (
      action === "sign-out" &&
      !(await ask(
        `Sign out of ${name}?`,
        "This disconnects all agents and removes the saved sign-in on this host.",
        "Sign out",
      ))
    )
      return;
    change({ action, name, revision });
  }
  const problem = result?.error ?? server.error;
  return (
    <li aria-label={name} id={`mcp-connection-${name}`} tabIndex={-1}>
      <div className="mcp-head">
        <strong>{name}</strong>
        <span role="status" data-status={server.requiresApproval ? "pending" : server.status}>
          {server.requiresApproval ? "Needs approval" : status[server.status]}
        </span>
      </div>
      <Target server={server} />
      {problem && <p role="alert">{problem}</p>}
      {result?.url && <Authorization url={result.url} />}
      <fieldset className="mcp-actions" disabled={busy}>
        <ConnectionActions
          server={server}
          run={run}
          edit={edit}
          inspect={inspect}
          checkSignIn={result?.url ? () => change(undefined, name) : undefined}
        />
      </fieldset>
    </li>
  );
}

function SignInNotice() {
  return remoteSignInNotice && <p>{remoteSignInNotice}</p>;
}

function Overview({ list, result }: { list: McpConnection[] | undefined; result: Outcome }) {
  if (!result.name && result.error)
    return (
      <p role="alert">
        {result.error} {networkPeer && `Check the connection and make sure ${networkPeer} is up to date. `}Refresh
        before trying again.
      </p>
    );
  if (!list) return <p role="status">Loading connections…</p>;
  if (!list.length) return <p>Add an MCP server to give agents access to its tools, resources and prompts.</p>;
  return (
    <p>
      Agents share MCP sessions and can reconnect after you disconnect.
      {list.some((server) => server.source) && " Edit Pi servers in their source files."}
    </p>
  );
}

export function McpSettings() {
  const [settings, setSettings] = useState<Settings>();
  const list = settings?.connections;
  const [editing, edit] = useState<McpConnection | null>();
  const [inspecting, inspect] = useState<McpConnection>();
  const [busy, setBusy] = useState(true);
  const [result, setResult] = useState<Outcome>({});
  const [focus, setFocus] = useState("");
  async function change(action?: SessionChange, focusName = action?.name) {
    setBusy(true);
    setResult({});
    const target = action ? { name: action.name } : {};
    try {
      const next = await mcpSettings(action);
      setSettings(next);
      if (next.authorizationUrl) setResult({ ...target, url: next.authorizationUrl });
    } catch (reason) {
      setResult({ ...target, error: reason instanceof Error ? reason.message : "Could not load connections." });
    } finally {
      setBusy(false);
      // Disabling the initiating control drops focus. Don't steal it back if the owner moved on.
      if (focusName && document.activeElement === document.body) setFocus(`mcp-connection-${focusName}`);
    }
  }
  useEffect(() => {
    void change();
  }, []);
  useLayoutEffect(() => {
    if (!focus || editing !== undefined) return;
    const row = document.getElementById(focus);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    setFocus("");
  }, [editing, focus]);
  const servers = list ?? [];
  return (
    <section id="mcp-settings" aria-labelledby="mcp-heading">
      <div className="mcp-head">
        <h3 id="mcp-heading">MCP servers</h3>
        <div className="mcp-actions">
          <button type="button" className="btn small" disabled={busy} onClick={() => change()}>
            {busy ? "Loading…" : "Refresh"}
          </button>
          <button
            type="button"
            className="btn small"
            id="mcp-add"
            disabled={busy || !list}
            onClick={() => edit(null)}
            aria-haspopup="dialog"
          >
            Add server
          </button>
        </div>
      </div>
      <SignInNotice />
      <Overview list={list} result={result} />
      {settings?.problems?.map((problem, index) => (
        <p key={index} role="alert">
          {problem}
        </p>
      ))}
      {servers.length > 0 && (
        <ul>
          {servers.map((server) => (
            <Connection
              key={server.name}
              server={server}
              edit={() => edit(server)}
              inspect={() => inspect(server)}
              busy={busy}
              change={change}
              result={result.name === server.name ? result : undefined}
            />
          ))}
        </ul>
      )}
      {editing !== undefined && (
        <McpEditor
          server={editing}
          close={() => edit(undefined)}
          saved={(next, name) => {
            setFocus(name ? `mcp-connection-${name}` : "mcp-add");
            setSettings(next);
            setResult({});
          }}
        />
      )}
      {inspecting && <Inspector server={inspecting} close={() => inspect(undefined)} />}
    </section>
  );
}
