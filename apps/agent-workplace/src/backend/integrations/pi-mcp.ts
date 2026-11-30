import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import type { McpAuthProvider, McpOAuthServerStore, McpOAuthSettings } from "@earendil-works/pi-mcp/oauth";

export interface NativeBackend {
	withLock<T>(fn: (current: string | undefined) => { result: T; next?: string }): T;
}
export interface NativeStore {
	backend: NativeBackend;
	forServer(name: string, url: string): McpOAuthServerStore;
}
export interface NativePiMcp {
	McpOAuthCredentialStore: new (backend?: NativeBackend, lockDir?: string) => NativeStore;
	createMcpAuthProvider(options: {
		serverUrl: string;
		store: McpOAuthServerStore;
		settings(): McpOAuthSettings;
		onChallenge(challenge: unknown): void;
	}): McpAuthProvider;
	loadMcpConfig(options: { agentDir: string; cwd: string; projectTrusted: boolean }): {
		servers: {
			name: string;
			config: {
				url?: string;
				enabled?: boolean;
				oauth?: Record<string, unknown>;
				headers?: Record<string, string>;
				auth?: unknown;
			};
		}[];
		errors: string[];
	};
}

function piPackageUrl(): URL {
	return pathToFileURL(join(process.env.PI_HOST_PACKAGE_DIR ?? getPackageDir(), "/"));
}

export async function loadNativePiMcp(): Promise<NativePiMcp> {
	try {
		const oauth = await import(new URL("dist/extensions/mcp/oauth.js", piPackageUrl()).href);
		const config = await import(new URL("dist/extensions/mcp/config.js", piPackageUrl()).href);
		if (
			typeof oauth.McpOAuthCredentialStore !== "function" ||
			typeof oauth.createMcpAuthProvider !== "function" ||
			typeof config.loadMcpConfig !== "function"
		)
			throw new Error("Missing native MCP exports");
		const store = new oauth.McpOAuthCredentialStore();
		const server = store.forServer("microsoft365", "https://native-contract.invalid/mcp");
		if (typeof server.withRefreshLock !== "function" || typeof store.backend?.withLock !== "function")
			throw new Error("Missing native MCP locking contract");
		return { ...oauth, loadMcpConfig: config.loadMcpConfig } as NativePiMcp;
	} catch {
		throw new Error(
			"Unsupported Pi version: Workplace needs Pi's native MCP credential store and configuration loader (1.6.1).",
		);
	}
}
