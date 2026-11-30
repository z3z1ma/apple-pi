import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { McpOAuthServerStore, McpOAuthSettings, McpOAuthState } from "@earendil-works/pi-mcp/oauth";
import type { McpInspect } from "./mcp-connector.js";
import { loadNativePiMcp, type NativeBackend, type NativePiMcp } from "./pi-mcp.js";

const SERVER = "microsoft365";
const REFRESH_FAILED =
	"Microsoft 365 sign-in refresh failed; the stored grant was preserved. Run pi mcp login microsoft365 if this persists.";

function snapshot(native: NativePiMcp, current: string | undefined, url: string): McpOAuthState | undefined {
	const backend: NativeBackend = { withLock: (fn) => fn(current).result };
	return new native.McpOAuthCredentialStore(backend).forServer(SERVER, url).load() as McpOAuthState | undefined;
}

function preservationStore(native: NativePiMcp, url: string, agentDir: string) {
	const original = new native.McpOAuthCredentialStore();
	if (!original.backend || typeof original.backend.withLock !== "function")
		throw new Error("Unsupported Pi version: native MCP backend does not support guarded updates.");
	let expected: McpOAuthState | undefined;
	let committing = false;
	const guarded: NativeBackend = {
		withLock(fn) {
			return original.backend.withLock((current) => {
				const result = fn(current);
				if (committing && JSON.stringify(snapshot(native, current, url)) !== JSON.stringify(expected))
					return { result: result.result };
				return result;
			});
		},
	};
	const persistent = new native.McpOAuthCredentialStore(guarded, agentDir).forServer(SERVER, url);
	let staged: McpOAuthState | undefined;
	let inRefresh = false;
	let dirty = false;
	let failure = false;
	let persistenceFailure = false;
	const store: McpOAuthServerStore = {
		load: () => (inRefresh ? structuredClone(staged) : persistent.load()),
		save(state) {
			if (!inRefresh) throw new Error("Microsoft 365 refresh attempted an unlocked write.");
			staged = structuredClone(state);
			dirty = true;
		},
		withRefreshLock: (fn) =>
			persistent
				.withRefreshLock(async () => {
					expected = await persistent.load();
					staged = structuredClone(expected);
					dirty = false;
					inRefresh = true;
					try {
						const result = await fn();
						if (dirty) {
							if (!staged?.tokens?.access_token || staged.tokens.access_token === expected?.tokens?.access_token)
								throw new Error(REFRESH_FAILED);
							const deadline = Date.now() + 5_000;
							committing = true;
							for (;;) {
								try {
									await persistent.save(staged);
									break;
								} catch (error) {
									if (
										!(error instanceof Error && "code" in error && error.code === "ELOCKED") ||
										Date.now() >= deadline
									)
										throw error;
									await sleep(50);
								}
							}
						}
						return result;
					} catch {
						failure = true;
						persistenceFailure = committing;
						throw new Error(REFRESH_FAILED);
					} finally {
						committing = false;
						inRefresh = false;
						staged = undefined;
					}
				})
				.catch((error) => {
					failure = true;
					throw error;
				}),
	};
	return { store, failed: () => failure, persistenceFailed: () => persistenceFailure };
}

export async function nativeAccount() {
	const native = await loadNativePiMcp();
	const agentDir = getAgentDir();
	const loaded = native.loadMcpConfig({ agentDir, cwd: agentDir, projectTrusted: false });
	if (loaded.errors.length) throw new Error("Microsoft 365 global MCP configuration could not be read.");
	const entry = loaded.servers.find((entry) => entry.name === SERVER);
	const config = entry?.config;
	const url = config?.enabled !== false && typeof config?.url === "string" ? config.url : "";
	if (url && new URL(url).protocol !== "https:") throw new Error("Microsoft 365 requires an HTTPS MCP server.");
	if (config?.auth || Object.keys(config?.headers ?? {}).some((key) => key.toLowerCase() === "authorization"))
		throw new Error("Unsupported Pi configuration: Microsoft 365 requires the built-in OAuth sign-in.");
	const settings = (): McpOAuthSettings => {
		const oauth = config?.oauth ?? {};
		if (
			typeof oauth.clientSecret === "string" &&
			(oauth.clientSecret.startsWith("!") || oauth.clientSecret.includes("${"))
		)
			throw new Error("Unsupported Pi configuration: dynamic OAuth secrets require native Pi resolution.");
		return {
			...oauth,
			...(typeof oauth.authServerMetadataUrl === "string"
				? { authServerMetadataUrl: new URL(oauth.authServerMetadataUrl) }
				: {}),
		} as McpOAuthSettings;
	};
	const inspect = (): McpInspect => {
		if (!url || !existsSync(join(agentDir, "mcp-auth.json"))) return { status: "absent" };
		try {
			const original = new native.McpOAuthCredentialStore();
			const state = original.backend.withLock((current) => ({ result: snapshot(native, current, url) }));
			if (!state?.tokens?.access_token) return { status: "absent" };
			return {
				status: "present",
				accessToken: state.tokens.access_token,
				expiresAt: state.tokensExpireAt === undefined ? undefined : state.tokensExpireAt / 1000,
			};
		} catch {
			return { status: "unavailable", message: "Microsoft 365 sign-in could not be checked." };
		}
	};
	return {
		url,
		inspect,
		async tokens() {
			if (!url || !existsSync(join(agentDir, "mcp-auth.json"))) return undefined;
			const preservation = preservationStore(native, url, agentDir);
			const auth = native.createMcpAuthProvider({
				serverUrl: url,
				store: preservation.store,
				settings,
				onChallenge() {},
			});
			let state: McpOAuthState | undefined;
			try {
				await auth.token();
				await auth.settled();
				state = await preservation.store.load();
			} catch {
				throw new Error("Microsoft 365 sign-in could not be checked or refreshed.");
			}
			if (preservation.persistenceFailed())
				throw new Error(
					"Microsoft 365 refreshed its sign-in but could not persist it. No second token exchange was attempted; sign-in recovery may be needed.",
				);
			if (preservation.failed()) throw new Error(REFRESH_FAILED);
			if (state?.tokensExpireAt !== undefined && state.tokensExpireAt <= Date.now()) throw new Error(REFRESH_FAILED);
			return state?.tokens?.access_token ? { accessToken: state.tokens.access_token } : undefined;
		},
	};
}
