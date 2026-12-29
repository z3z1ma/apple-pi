import { useLayoutEffect, useRef, useState } from "react";
import {
  mcpName,
  mcpUrl,
  mcpEnv,
  type McpConnection,
  type McpSettings,
  type McpConfig,
  type McpTarget,
} from "../core/mcp.ts";
import { launchRoot } from "./view-root.ts";
import { networkPeer } from "./network-scope.ts";
import { ask } from "./controls.tsx";
import { mcpSettings } from "./api.ts";

function argumentsList(value: string): string[] {
  if (!value.trim()) return [];
  try {
    const args: unknown = JSON.parse(value);
    if (Array.isArray(args) && args.every((item) => typeof item === "string")) return args;
  } catch {
    /* Use the same hint for syntax and shape errors. */
  }
  throw new Error('Use a JSON array of strings for arguments, for example ["--port", "8080"].');
}

function variable(name: string) {
  if (!mcpEnv.test(name))
    throw new Error("Enter host variable names only, without values or the reserved APPLE_PI_ prefix.");
  return name;
}

function readTarget(field: (key: string) => string): McpTarget {
  if (field("transport") === "stdio")
    return {
      transport: "stdio",
      command: field("command"),
      args: argumentsList(field("args")),
      env: field("env")
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(variable),
    };
  const auth = field("auth");
  if (auth !== "none" && auth !== "oauth" && auth !== "bearer") throw new Error("Choose an authentication method.");
  const url = field("url").trim();
  if (!mcpUrl(url))
    throw new Error(
      "Use an HTTPS server URL without credentials, query parameters or a fragment. HTTP is allowed only for loopback.",
    );
  return { transport: "http", url, auth, ...(auth === "bearer" && { tokenEnv: variable(field("tokenEnv")) }) };
}

function configuration(form: FormData): McpConfig {
  const field = (key: string) => String(form.get(key) ?? "");
  const name = field("name").trim();
  if (!mcpName.test(name)) throw new Error("Use only letters, numbers, hyphens and underscores in the server name.");
  return {
    name,
    description: field("description"),
    enabled: form.has("enabled"),
    project: field("scope") === "all" ? null : field("project"),
    ...readTarget(field),
  };
}

function HttpFields({ server }: { server: McpConnection | null }) {
  const http = server?.transport === "http" ? server : undefined;
  const [bearer, setBearer] = useState(http?.auth === "bearer");
  return (
    <>
      <label>
        Server URL
        <input
          type="text"
          name="url"
          inputMode="url"
          required
          maxLength={2048}
          placeholder="https://example.com/mcp"
          defaultValue={http?.url}
        />
      </label>
      <div className="mcp-fields">
        <label>
          Authentication
          <select
            name="auth"
            defaultValue={http?.auth}
            onChange={(event) => setBearer(event.target.value === "bearer")}
          >
            <option value="none">None</option>
            <option value="oauth">OAuth</option>
            <option value="bearer">Bearer token</option>
          </select>
        </label>
        {bearer && (
          <label>
            Host variable name
            <input type="text" name="tokenEnv" placeholder="SERVICE_TOKEN" defaultValue={http?.tokenEnv} required />
          </label>
        )}
      </div>
      <p>Use HTTPS except on loopback. Don’t include secrets or query parameters.</p>
    </>
  );
}

function StdioFields({ server }: { server: McpConnection | null }) {
  const local = server?.transport === "stdio" ? server : undefined;
  return (
    <>
      <label>
        Executable
        <input type="text" name="command" required defaultValue={local?.command} placeholder="/usr/local/bin/server" />
      </label>
      <label>
        Arguments · JSON array
        <textarea
          name="args"
          rows={2}
          defaultValue={JSON.stringify(local?.args)}
          placeholder={'["--format", "text"]'}
        />
      </label>
      <label>
        Host variable names · comma separated
        <input type="text" name="env" defaultValue={local?.env.join(", ")} placeholder="SERVICE_TOKEN, REGION" />
      </label>
      <p>
        Commands run on the host without a sandbox. Use only trusted executables. Never put secrets in arguments or
        paste variable values.
      </p>
    </>
  );
}

function AccessFields({ server }: { server: McpConnection | null }) {
  const [all, setAll] = useState(server?.project === null);
  return (
    <>
      <div className="mcp-fields">
        <label>
          Available to
          <select
            name="scope"
            defaultValue={all ? "all" : "project"}
            onChange={(e) => setAll(e.target.value === "all")}
          >
            <option value="project">One project</option>
            <option value="all">All projects</option>
          </select>
        </label>
        {!all && (
          <label>
            Exact working directory
            <input
              type="text"
              name="project"
              pattern="/.*"
              title="Enter an absolute path on the host."
              required
              defaultValue={server?.project ?? launchRoot()}
            />
          </label>
        )}
      </div>
      <label className="settings-toggle">
        <input type="checkbox" name="enabled" defaultChecked={server?.enabled ?? true} />
        Enable for agents
      </label>
      <p>
        Agents may start enabled servers to discover their descriptions. All eligible agents, including background
        agents, share the session and its permissions.
      </p>
    </>
  );
}

function ServerFields({ server }: { server: McpConnection | null }) {
  const [local, setLocal] = useState(server?.transport === "stdio");
  return (
    <>
      <div className="mcp-fields">
        <label>
          Name
          <input
            type="text"
            name="name"
            maxLength={64}
            required
            readOnly={!!server}
            defaultValue={server?.name}
            placeholder="issues"
          />
        </label>
        <label>
          Transport
          <select
            name="transport"
            defaultValue={server?.transport}
            onChange={(e) => setLocal(e.target.value === "stdio")}
          >
            <option value="http">Streamable HTTP</option>
            <option value="stdio">Host command (stdio)</option>
          </select>
        </label>
      </div>
      {local ? <StdioFields server={server} /> : <HttpFields server={server} />}
      <label>
        Additional context (optional)
        <input
          type="text"
          name="description"
          maxLength={240}
          defaultValue={server?.description}
          placeholder="Add to the server’s own description for agents"
        />
      </label>
      <AccessFields server={server} />
      {server?.signedIn && <p>Changing the server address, authentication or project signs you out.</p>}
    </>
  );
}

export function McpEditor({
  server,
  saved,
  close,
}: {
  server: McpConnection | null;
  saved: (settings: McpSettings, focus: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const revision = server?.revision ?? null;
  const [error, setError] = useState("");
  useLayoutEffect(() => dialog.current!.showModal(), []);
  async function submit(data: FormData | null) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const config = data && configuration(data);
      const result = config
        ? await mcpSettings({ action: "save", config, revision })
        : await mcpSettings({ action: "remove", name: server!.name, revision: server!.revision });
      dialog.current?.close();
      saved(result, config?.name ?? "");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not confirm the change. Refresh connections to check.",
      );
      setBusy(false);
    }
  }
  async function remove() {
    if (
      server &&
      (await ask(
        `Remove ${server.name}?`,
        "This disconnects all agents and removes the server and its saved sign-in from this host.",
        "Remove",
      ))
    )
      await submit(null);
  }
  useLayoutEffect(() => {
    if (error) dialog.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [error]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="mcp-editor-title"
      className="mcp-editor"
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <form
        className="form"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <h2 id="mcp-editor-title">
          {server ? "Edit MCP server" : "Add MCP server"}
          {networkPeer && ` on ${networkPeer}`}
        </h2>
        <fieldset disabled={busy}>
          <ServerFields server={server} />
        </fieldset>
        {error && (
          <p role="alert" tabIndex={-1}>
            {error}
          </p>
        )}
        <div className="row">
          {server && (
            <button type="button" className="btn" disabled={busy} onClick={remove}>
              Remove…
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Working…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
