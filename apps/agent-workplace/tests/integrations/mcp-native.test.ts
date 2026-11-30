import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { microsoft365Status, openMcpToolClient } from "../../src/backend/integrations/mcp-connector.js";
import { loadNativePiMcp } from "../../src/backend/integrations/pi-mcp.js";

const URL = "https://m365.example.test/mcp";
const KEY = `mcp__microsoft365|${URL}`;
let dir = "";
let tokenPosts = 0;
let refreshResponse: Record<string, unknown>;
let toolText = "{}";
let onToken: (() => void | Promise<void>) | undefined;
let requestClient: string | null;
const originalEnv = { agent: process.env.PI_CODING_AGENT_DIR, host: process.env.PI_HOST_PACKAGE_DIR };
const originalFetch = globalThis.fetch;

function grant() {
	return {
		serverUrl: URL,
		clientInformation: { client_id: "stored-client", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] },
		tokens: { access_token: "old-private-token", refresh_token: "old-private-refresh", token_type: "Bearer" },
		tokensExpireAt: Date.now() - 1000,
		discovery: {
			authorizationServerUrl: "https://idp.example.test",
			authorizationServerMetadata: {
				issuer: "https://idp.example.test",
				authorization_endpoint: "https://idp.example.test/auth",
				token_endpoint: "https://idp.example.test/token",
				response_types_supported: ["code"],
				token_endpoint_auth_methods_supported: ["none", "client_secret_basic"],
				client_id_metadata_document_supported: true,
			},
		},
	};
}
function auth() {
	return JSON.parse(readFileSync(join(dir, "mcp-auth.json"), "utf8"));
}
function seed(value = grant()) {
	writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { microsoft365: { url: URL } } }));
	writeFileSync(
		join(dir, "mcp-auth.json"),
		JSON.stringify({ [KEY]: value, sibling: { keep: "private-other-account" } }),
	);
}
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "mcp-native-"));
	process.env.PI_CODING_AGENT_DIR = dir;
	process.env.PI_HOST_PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.resolve("pi-mcp-test-host"))));
	tokenPosts = 0;
	onToken = undefined;
	requestClient = null;
	toolText = "{}";
	refreshResponse = {
		access_token: "new-private-token",
		refresh_token: "new-private-refresh",
		token_type: "Bearer",
		expires_in: 3600,
	};
	globalThis.fetch = vi.fn(async (input, init) => {
		const uri = String(input);
		if (uri === "https://idp.example.test/token") {
			tokenPosts++;
			requestClient = new URLSearchParams(String(init?.body)).get("client_id");
			await onToken?.();
			return Response.json(refreshResponse, { status: refreshResponse.error ? 400 : 200 });
		}
		if (uri !== URL) throw new Error(`Unexpected synthetic request: ${uri}`);
		if (init?.method === "DELETE") return new Response(null, { status: 204 });
		const body = JSON.parse(String(init?.body));
		if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
		const result =
			body.method === "initialize"
				? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } }
				: { content: [{ type: "text", text: toolText }] };
		return Response.json({ jsonrpc: "2.0", id: body.id, result });
	}) as typeof fetch;
});
afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalEnv.agent === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = originalEnv.agent;
	if (originalEnv.host === undefined) delete process.env.PI_HOST_PACKAGE_DIR;
	else process.env.PI_HOST_PACKAGE_DIR = originalEnv.host;
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

test.each(["invalid_grant", "invalid_client", "unauthorized_client"])(
	"native refresh %s preserves the shared grant and other accounts",
	async (error) => {
		seed();
		const before = readFileSync(join(dir, "mcp-auth.json"), "utf8");
		refreshResponse = { error, error_description: "secret-server-diagnostic" };
		const result = await openMcpToolClient("microsoft365").call("get_me", {});
		expect(result).toMatchObject({ ok: false, signIn: "microsoft365" });
		expect(tokenPosts).toBe(1);
		expect(auth()).toEqual(JSON.parse(before));
		expect(JSON.stringify(result)).not.toMatch(/private-token|private-refresh|secret-server-diagnostic/);
	},
);

test("native successful refresh preserves sibling and coexisting URL-only account", async () => {
	seed();
	const states = auth();
	states[URL] = { ...grant(), tokens: { access_token: "legacy-account", token_type: "Bearer" } };
	writeFileSync(join(dir, "mcp-auth.json"), JSON.stringify(states));
	expect(await openMcpToolClient("microsoft365").call("get_me", {})).toMatchObject({ ok: true });
	expect(tokenPosts).toBe(1);
	expect(auth()[KEY].tokens.access_token).toBe("new-private-token");
	expect(auth()[URL].tokens.access_token).toBe("legacy-account");
	expect(auth().sibling).toEqual(states.sibling);
});

test("native CIMD client identity refreshes without a stored dynamic client", async () => {
	const state = grant();
	Reflect.deleteProperty(state, "clientInformation");
	seed(state);
	expect(await openMcpToolClient("microsoft365").call("get_me", {})).toMatchObject({ ok: true });
	expect(tokenPosts).toBe(1);
	expect(requestClient).toContain("https://pi.dev/oauth/");
});

test("configured confidential client retains its native OAuth identity", async () => {
	seed();
	writeFileSync(
		join(dir, "mcp.json"),
		JSON.stringify({
			mcpServers: {
				microsoft365: { url: URL, oauth: { clientId: "confidential", clientSecret: "private-client-secret" } },
			},
		}),
	);
	const result = await openMcpToolClient("microsoft365").call("get_me", {});
	expect(result.ok).toBe(true);
	const calls = vi.mocked(globalThis.fetch).mock.calls;
	const token = calls.find(([url]) => String(url) === "https://idp.example.test/token");
	expect(new Headers(token?.[1]?.headers).get("authorization")).toBe(
		`Basic ${Buffer.from("confidential:private-client-secret").toString("base64")}`,
	);
});

test("rotated credentials survive transient native file-lock contention without another exchange", async () => {
	seed();
	let exited: Promise<void> = Promise.resolve();
	onToken = () =>
		new Promise<void>((ready, reject) => {
			const lock = createRequire(import.meta.resolve("pi-mcp-test-host")).resolve("proper-lockfile");
			const child = spawn(
				process.execPath,
				[
					"-e",
					`const lock=require(${JSON.stringify(lock)}); const release=lock.lockSync(process.argv[1]); console.log('ready'); setTimeout(()=>{release();},650);`,
					join(dir, "mcp-auth.json"),
				],
				{ stdio: ["ignore", "pipe", "pipe"] },
			);
			exited = new Promise<void>((resolve, fail) => {
				child.once("exit", (code) => (code === 0 ? resolve() : fail(new Error("lock fixture failed"))));
				child.once("error", fail);
			});
			child.stdout.once("data", () => ready());
			child.once("error", reject);
		});
	try {
		expect(await openMcpToolClient("microsoft365").call("get_me", {})).toMatchObject({ ok: true });
		expect(auth()[KEY].tokens.refresh_token).toBe("new-private-refresh");
		expect(tokenPosts).toBe(1);
	} finally {
		await exited;
	}
});

test("native sign-in replacing the grant during refresh wins the atomic commit", async () => {
	seed();
	onToken = () => {
		const states = auth();
		states[KEY].tokens.access_token = "concurrent-login";
		states[KEY].tokensExpireAt = Date.now() + 3600_000;
		writeFileSync(join(dir, "mcp-auth.json"), JSON.stringify(states));
	};
	expect(await openMcpToolClient("microsoft365").call("get_me", {})).toMatchObject({ ok: true });
	expect(auth()[KEY].tokens.access_token).toBe("concurrent-login");
	const request = vi
		.mocked(globalThis.fetch)
		.mock.calls.find(
			([url, init]) => String(url) === URL && init?.body && JSON.parse(String(init.body)).method === "tools/call",
		);
	expect(new Headers(request?.[1]?.headers).get("authorization")).toBe("Bearer concurrent-login");
});

test("malformed credentials are a checking error, not signed out", async () => {
	seed();
	writeFileSync(join(dir, "mcp-auth.json"), "{broken");
	expect(await microsoft365Status()).toMatchObject({ ok: false });
	expect(readFileSync(join(dir, "mcp-auth.json"), "utf8")).toBe("{broken");
	expect(tokenPosts).toBe(0);
});

test("a failed locked native save never turns read errors into an empty writable store", async () => {
	seed();
	const before = readFileSync(join(dir, "mcp-auth.json"), "utf8");
	const native = await loadNativePiMcp();
	const prototype = Object.getPrototypeOf(new native.McpOAuthCredentialStore().backend);
	const original = prototype.withLock;
	let injected = false;
	vi.spyOn(prototype, "withLock").mockImplementation(function (this: unknown, fn: unknown) {
		if (tokenPosts && !injected) {
			injected = true;
			throw Object.assign(new Error("EIO secret credential diagnostics"), { code: "EIO" });
		}
		return original.call(this, fn);
	});
	const result = await openMcpToolClient("microsoft365").call("get_me", {});
	expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("could not persist") });
	expect(injected).toBe(true);
	expect(readFileSync(join(dir, "mcp-auth.json"), "utf8")).toBe(before);
	expect(JSON.stringify(result)).not.toContain("secret credential diagnostics");
	expect(tokenPosts).toBe(1);
});

test("global account and settings ignore ambient untrusted project OAuth overrides", async () => {
	seed();
	const fs = await import("node:fs");
	fs.mkdirSync(join(dir, ".pi"));
	writeFileSync(
		join(dir, ".pi", "mcp.json"),
		JSON.stringify({
			mcpServers: { microsoft365: { url: "https://other.example.test/mcp", oauth: { clientId: "project-client" } } },
		}),
	);
	vi.spyOn(process, "cwd").mockReturnValue(dir);
	expect(await openMcpToolClient("microsoft365").call("get_me", {})).toMatchObject({ ok: true });
	expect(requestClient).toBe("stored-client");
});

test("the native normalized agent directory expands a literal tilde override", async () => {
	seed();
	const states = auth();
	states[KEY].tokensExpireAt = Date.now() + 3600_000;
	writeFileSync(join(dir, "mcp-auth.json"), JSON.stringify(states));
	vi.stubEnv("HOME", dirname(dir));
	process.env.PI_CODING_AGENT_DIR = `~/${basename(dir)}`;
	toolText = JSON.stringify({ displayName: "Normalized", mail: "ada@example.test" });
	expect(await microsoft365Status()).toEqual({ ok: true, account: "Normalized <ada@example.test>" });
	expect(tokenPosts).toBe(0);
});

test("global disabled servers are not contacted", async () => {
	seed();
	writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { microsoft365: { url: URL, enabled: false } } }));
	expect(await microsoft365Status()).toEqual({ ok: true, account: null });
	expect(globalThis.fetch).not.toHaveBeenCalled();
});

test("Settings does not refresh expired credentials", async () => {
	seed();
	const before = readFileSync(join(dir, "mcp-auth.json"), "utf8");
	expect(await microsoft365Status()).toMatchObject({ ok: false, reason: expect.stringContaining("expired") });
	expect(globalThis.fetch).not.toHaveBeenCalled();
	expect(readFileSync(join(dir, "mcp-auth.json"), "utf8")).toBe(before);
});

test("unsupported host modules fail closed without touching credentials", async () => {
	seed();
	process.env.PI_HOST_PACKAGE_DIR = dir;
	expect(await microsoft365Status()).toMatchObject({
		ok: false,
		reason: expect.stringContaining("Unsupported Pi version"),
	});
	expect(globalThis.fetch).not.toHaveBeenCalled();
});

test("a native HTTP 401 gives a fixed sign-in refusal without rewriting the grant", async () => {
	const state = grant();
	state.tokensExpireAt = Date.now() + 3600_000;
	seed(state);
	const before = readFileSync(join(dir, "mcp-auth.json"), "utf8");
	globalThis.fetch = vi.fn(async () => new Response(null, { status: 401 }));
	expect(await openMcpToolClient("microsoft365").call("get_me", {})).toMatchObject({
		ok: false,
		signIn: "microsoft365",
		reason: expect.stringContaining("pi mcp login"),
	});
	expect(readFileSync(join(dir, "mcp-auth.json"), "utf8")).toBe(before);
});

test("the actual initialized notification is bounded and its transport is aborted", async () => {
	const state = grant();
	state.tokensExpireAt = Date.now() + 3600_000;
	seed(state);
	let notificationAborted = false;
	let tools = 0;
	const normal = globalThis.fetch;
	globalThis.fetch = vi.fn(async (url, init) => {
		const body = init?.body ? JSON.parse(String(init.body)) : {};
		if (body.method === "tools/call") tools++;
		if (body.method === "notifications/initialized")
			return new Promise<Response>((_resolve, reject) => {
				const abort = () => {
					notificationAborted = true;
					reject(new Error("aborted"));
				};
				init?.signal?.addEventListener("abort", abort, { once: true });
			});
		return normal(url, init);
	}) as typeof fetch;
	expect(await openMcpToolClient("microsoft365").call("get_me", {}, { timeoutMs: 40 })).toMatchObject({
		ok: false,
		reason: expect.stringContaining("timed out"),
	});
	expect(notificationAborted).toBe(true);
	expect(tools).toBe(0);
});
