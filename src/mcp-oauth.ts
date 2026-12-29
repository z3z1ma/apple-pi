import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { lstatSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  registerClient,
  startAuthorization,
  UnauthorizedError,
} from "@modelcontextprotocol/sdk/client/auth.js";
import {
  InvalidClientError,
  InvalidGrantError,
  UnauthorizedClientError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import {
  type AuthorizationServerMetadata,
  type OAuthClientInformation,
  type OAuthTokens,
  OAuthTokensSchema,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { checkResourceAllowed } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import type { McpConfig } from "./core/mcp.ts";
import { ensurePrivateDir, savePrivate } from "./network-files.ts";
import { refuse } from "./server-http.ts";

export type McpOAuthSettings = { clientId?: string; callbackUrl: string; port: number };
type Target = McpConfig & { transport: "http" };
type Grant = {
  issuer: string;
  metadata?: AuthorizationServerMetadata;
  resource?: string;
  clientInformation: OAuthClientInformation;
};
type Session = Grant & { tokens: OAuthTokens; saved: number };
type Challenge = ReturnType<typeof extractWWWAuthenticateParams>;
export type McpOAuth = ReturnType<typeof createMcpOAuth>;

// Bind registration and tokens to the exact owner-selected server and visibility.
function credentials(stateDir: string, { name, project, url }: Target, settings?: McpOAuthSettings) {
  // Keep the original key for servers using automatic registration and callback.
  const identity = [name, project, url];
  if (settings) identity.push(settings.clientId ?? null, settings.callbackUrl, String(settings.port));
  const key = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  const dir = join(stateDir, "mcp-oauth");
  const file = join(dir, key + ".json");
  ensurePrivateDir(dir);
  return {
    load(): Session | undefined {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) return;
      if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid?.())
        throw new Error("Expected private MCP credentials.");
      try {
        const value: Session = JSON.parse(readFileSync(file, "utf8"));
        if (Number.isFinite(value.saved) && OAuthTokensSchema.safeParse(value.tokens).success) return value;
        return;
      } catch {
        return;
      }
    },
    save: (session: Session) => savePrivate(file, session, true),
    clear: () => rmSync(file, { force: true }),
  };
}

function endpoint(server: URL, url: URL) {
  const local = ["127.0.0.1", "localhost", "[::1]"];
  const loopback = local.includes(url.hostname);
  if (loopback && !local.includes(server.hostname)) throw new Error("Unexpected local endpoint.");
  if (
    url.username ||
    url.password ||
    url.hash ||
    !(url.protocol === "https:" || (loopback && url.protocol === "http:"))
  )
    throw new Error("Invalid OAuth endpoint.");
  return url;
}

function oauthFetch(server: URL, signal: AbortSignal) {
  return (input: URL | string, init?: RequestInit) =>
    fetch(endpoint(server, new URL(input)), {
      ...init,
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
}

// GET asks for the challenge, never sends a tool call or a previous token. Some
// Streamable HTTP servers don't implement GET; SDK well-known discovery still works.
async function challengeFor(server: URL, signal: AbortSignal): Promise<Challenge> {
  try {
    const response = await oauthFetch(server, AbortSignal.any([signal, AbortSignal.timeout(3000)]))(server, {
      headers: { Accept: "text/event-stream" },
    });
    await response.body?.cancel();
    return extractWWWAuthenticateParams(response);
  } catch {
    return {};
  }
}

function validate(server: URL, issuer: string, metadata?: AuthorizationServerMetadata, resource?: string) {
  if (resource && !checkResourceAllowed({ requestedResource: server, configuredResource: resource }))
    throw new Error("Wrong resource.");
  const trusted = endpoint(server, new URL(issuer));
  if (metadata && new URL(metadata.issuer).href !== trusted.href) throw new Error("Wrong issuer.");
  if (metadata) {
    endpoint(server, new URL(metadata.token_endpoint));
    endpoint(server, new URL(metadata.authorization_endpoint));
  }
}

async function discover(server: URL, signal: AbortSignal, challenge?: Challenge) {
  const fetchFn = oauthFetch(server, signal);
  const hints = challenge ?? (await challengeFor(server, signal));
  const info = await discoverOAuthServerInfo(server, { ...hints, fetchFn });
  const issuer = info.authorizationServerUrl;
  const metadata = info.authorizationServerMetadata;
  const resource = info.resourceMetadata?.resource;
  const scope = hints.scope || info.resourceMetadata?.scopes_supported?.join(" ");
  validate(server, issuer, metadata, resource);
  const options = { ...(metadata && { metadata }), ...(scope && { scope }) };
  return { issuer, options, ...(resource && { resource }), fetchFn };
}

async function begin(
  server: URL,
  signal: AbortSignal,
  redirectUrl: string,
  state: string,
  clientId?: string,
  challenge?: Challenge,
) {
  const { issuer, options, resource, fetchFn } = await discover(server, signal, challenge);
  const clientInformation = clientId
    ? { client_id: clientId }
    : await registerClient(issuer, {
        ...options,
        fetchFn,
        clientMetadata: {
          client_name: "Apple Pi",
          redirect_uris: [redirectUrl],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
      });
  const grant: Grant = {
    issuer,
    clientInformation,
    ...(options.metadata && { metadata: options.metadata }),
    ...(resource && { resource }),
  };
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    ...grant,
    ...options,
    redirectUrl,
    state,
  });
  return {
    url: endpoint(server, authorizationUrl).href,
    async exchange(authorizationCode: string, responseIssuer: string | null) {
      if (responseIssuer !== null && new URL(responseIssuer).href !== new URL(issuer).href)
        throw new Error("Wrong issuer.");
      const tokens = await exchangeAuthorization(issuer, {
        ...grant,
        authorizationCode,
        codeVerifier,
        redirectUri: redirectUrl,
        fetchFn,
      });
      return { ...grant, tokens, saved: Date.now() };
    },
  };
}

function matchesState(params: URLSearchParams, state: string) {
  return params.getAll("state").length === 1 && params.get("state") === state;
}

function callback(request: IncomingMessage, redirect: URL, state: string) {
  if (
    request.method !== "GET" ||
    request.headers.host !== redirect.host ||
    !request.url?.startsWith(redirect.pathname + "?")
  )
    return;
  const params = new URLSearchParams(request.url.slice(redirect.pathname.length + 1));
  if (!matchesState(params, state)) return;
  return params;
}

// One short-lived listener per explicit owner action. Only a state-matched
// response consumes it. Never put the code or verifier on disk or in the page.
export async function listen(
  signal: AbortSignal,
  state: string,
  settings: McpOAuthSettings | undefined,
  complete: (params: URLSearchParams) => Promise<boolean>,
) {
  signal.throwIfAborted();
  const listener = createServer();
  const redirect = new URL(settings?.callbackUrl ?? "http://127.0.0.1/callback");
  // Never resolve a configured name or listen on a wildcard interface.
  const host = redirect.hostname === "[::1]" ? "::1" : "127.0.0.1";
  listener.listen({ host, port: settings?.port ?? 0, signal });
  signal.addEventListener("abort", () => listener.closeAllConnections(), { once: true });
  await once(listener, "listening", { signal });
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Cannot listen for sign-in.");
  redirect.port = String(address.port);
  let consumed = false;
  listener.on("request", async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Connection", "close");
    const params = callback(request, redirect, state);
    if (!params || consumed || signal.aborted) {
      response.writeHead(400).end("Invalid sign-in request.");
      return;
    }
    consumed = true;
    listener.close();
    const ok = await complete(params).catch(() => false);
    response
      .writeHead(ok ? 200 : 400)
      .end(ok ? "Signed in. Return to Apple Pi." : "Sign-in failed. Try again in Apple Pi.");
  });
  return settings?.port ? settings.callbackUrl : redirect.href;
}

export type OAuthListen = (...args: [...Parameters<typeof listen>, cancel: () => void]) => Promise<string>;

// The listener may choose an ephemeral port, never a different callback target.
function checkRedirect(redirect: string, settings?: McpOAuthSettings) {
  const expected = new URL(settings?.callbackUrl ?? "http://127.0.0.1/callback");
  if (settings?.port) {
    if (redirect !== settings.callbackUrl) throw new Error();
  } else {
    const { port } = new URL(redirect);
    expected.port = port;
    if (!port || port === "0" || redirect !== expected.href) throw new Error();
  }
}

function startFailure(error: unknown, settings?: McpOAuthSettings): never {
  if (error instanceof Error && "code" in error && error.code === "EADDRINUSE")
    return refuse(409, "The OAuth callback port is in use. Finish any other sign-in and retry.");
  if (settings?.clientId) return refuse(502, "Could not start sign-in. Check OAuth discovery and callback settings.");
  return refuse(502, "Could not start sign-in. Check OAuth discovery and dynamic client registration.");
}

function signIn(
  server: URL,
  settings: McpOAuthSettings | undefined,
  save: (value: Session) => void,
  changed: (error?: string) => void,
) {
  let current: AbortController | undefined;
  function stop() {
    const previous = current;
    current = undefined;
    previous?.abort();
  }
  async function authorize(challenge?: Challenge, startListener: OAuthListen = listen) {
    stop();
    const controller = (current = new AbortController());
    const { signal } = controller;
    function cancel(problem: string) {
      if (controller !== current) return;
      stop();
      changed(problem);
    }
    const timer = setTimeout(() => cancel("Sign-in timed out."), 300_000).unref();
    const stopped = Promise.withResolvers<void>();
    const state = randomBytes(32).toString("base64url");
    let flow: Awaited<ReturnType<typeof begin>> | undefined;
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        flow = undefined;
        stopped.resolve();
      },
      { once: true },
    );
    async function complete(params: URLSearchParams) {
      if (!flow || !matchesState(params, state)) return false;
      const active = flow;
      flow = undefined;
      let ok = false;
      try {
        const code = params.get("code");
        if (!code || params.has("error") || params.getAll("code").length !== 1 || params.getAll("iss").length > 1)
          throw new Error();
        const session = await active.exchange(code, params.get("iss"));
        signal.throwIfAborted();
        save(session);
        ok = true;
      } catch {
        /* Never reflect OAuth errors or response bodies. */
      }
      if (!signal.aborted) {
        clearTimeout(timer);
        current = undefined;
        changed(ok ? undefined : "Sign-in failed. Try again.");
      }
      return ok;
    }
    try {
      const listening = startListener(signal, state, settings, complete, () => cancel("Sign-in cancelled."));
      const redirect = await Promise.race([listening, stopped.promise]);
      if (!redirect || signal.aborted) throw new Error();
      checkRedirect(redirect, settings);
      const started = await begin(server, signal, redirect, state, settings?.clientId, challenge);
      signal.throwIfAborted();
      flow = started;
      return flow.url;
    } catch (error) {
      if (signal.aborted) return refuse(409, "Sign-in interrupted. Try again.");
      stop();
      return startFailure(error, settings);
    }
  }
  return { stop, authorize, pending: () => !!current };
}

export function createMcpOAuth(
  stateDir: string,
  config: Target,
  changed: (error?: string) => void,
  settings?: McpOAuthSettings,
) {
  const server = new URL(config.url);
  const disk = credentials(stateDir, config, settings);
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let session = disk.load();
  let challenge: Challenge | undefined;
  let refreshing: Promise<void> | undefined;
  function save(value: Session) {
    signal.throwIfAborted();
    if (!value.tokens.access_token || value.tokens.token_type.toLowerCase() !== "bearer")
      throw new Error("Expected OAuth bearer token.");
    disk.save(value);
    session = value;
    challenge = undefined;
  }
  const interactive = signIn(server, settings, save, changed);
  function forget(): never {
    session = undefined;
    disk.clear();
    throw new UnauthorizedError();
  }
  function close() {
    lifetime.abort();
    interactive.stop();
    session = undefined;
  }
  // Refresh the pinned grant only. Neither metadata changes nor a challenge
  // from a tool can initiate registration, open a browser or choose a token URL.
  async function renew(previous: Session, refreshToken: string) {
    try {
      const tokens = await refreshAuthorization(previous.issuer, {
        ...previous,
        refreshToken,
        fetchFn: oauthFetch(server, signal),
      });
      if (previous === session) save({ ...previous, tokens, saved: Date.now() });
    } catch (error) {
      if (previous !== session) return;
      if (
        error instanceof InvalidGrantError ||
        error instanceof InvalidClientError ||
        error instanceof UnauthorizedClientError
      ) {
        forget();
      }
      throw new Error("Could not refresh MCP authorization.");
    }
  }
  async function refresh(response?: Response, previous?: string) {
    signal.throwIfAborted();
    if (previous && session?.tokens.access_token !== previous) return;
    if (response) challenge = extractWWWAuthenticateParams(response);
    if (response?.status === 403) throw new UnauthorizedError();
    if (!session?.tokens.refresh_token) return forget();
    refreshing ??= renew(session, session.tokens.refresh_token).finally(() => {
      refreshing = undefined;
    });
    await refreshing;
    signal.throwIfAborted();
  }
  return {
    authorize(listener?: OAuthListen) {
      signal.throwIfAborted();
      return interactive.authorize(challenge, listener);
    },
    challenge(response: Response) {
      challenge = extractWWWAuthenticateParams(response);
    },
    hasTokens: () => !!session?.tokens.access_token,
    async tokens() {
      signal.throwIfAborted();
      if (interactive.pending()) throw new UnauthorizedError();
      if (
        session &&
        session.tokens.expires_in !== undefined &&
        Date.now() >= session.saved + session.tokens.expires_in * 1000
      )
        await refresh();
      return session?.tokens;
    },
    refresh,
    close,
    clear() {
      close();
      disk.clear();
    },
  };
}
