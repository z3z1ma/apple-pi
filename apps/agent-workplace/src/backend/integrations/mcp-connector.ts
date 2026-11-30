import { McpAuthRequiredError, McpClient, McpHttpError, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import type { CliStatus, Outcome, Refusal } from "../../integrations.js";
import { nativeAccount } from "./mcp-auth.js";
import { callLifetime, type McpCallOptions, redact, safeReason, waitFor } from "./mcp-call.js";

export const MICROSOFT365_SERVER = "microsoft365" as const;
export type McpConnectorServer = typeof MICROSOFT365_SERVER;
export type McpToolResult = Outcome<{ text: string }>;

export interface McpToolClient {
	call(name: string, args: Record<string, unknown>, options?: McpCallOptions): Promise<McpToolResult>;
	close(): void;
}
export interface McpInspect {
	status: "present" | "absent" | "unavailable";
	accessToken?: string;
	expiresAt?: number;
	message?: string;
}
export interface McpToolResponse {
	isError?: boolean;
	content?: { type?: string; text?: string }[];
}
export interface McpSession {
	callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResponse>;
	close(): Promise<void>;
}
export interface McpConnectorDeps {
	serverUrl(server: McpConnectorServer): string;
	inspect(server: string, url: string): McpInspect | Promise<McpInspect>;
	tokens(server: string, url: string): Promise<{ accessToken: string } | undefined>;
	connect(url: string, accessToken: string, signal?: AbortSignal): Promise<McpSession>;
}

const SIGNED_OUT =
	"Microsoft 365 is not signed in. Add microsoft365 to global mcp.json and run pi mcp login microsoft365.";
function refused(error: unknown, secret?: string): Refusal {
	const reason = safeReason(error, secret);
	const auth =
		error instanceof McpAuthRequiredError ||
		(error instanceof McpHttpError && error.status === 401) ||
		/unauthorized|invalid_grant|invalid_token|sign.in|signed in|authentication|401/i.test(reason);
	return { ok: false, reason, ...(auth ? { signIn: "microsoft365" as const } : {}) };
}
function toolText(result: McpToolResponse): string {
	return (result.content ?? [])
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("\n");
}

async function withSession<T>(
	deps: McpConnectorDeps,
	url: string,
	access: string,
	signal: AbortSignal,
	work: (session: McpSession) => Promise<T>,
): Promise<T> {
	let session: McpSession | undefined;
	let abandoned = false;
	try {
		signal.throwIfAborted();
		const pending = deps.connect(url, access, signal).then(async (acquired) => {
			if (abandoned || signal.aborted) {
				await acquired.close();
				throw signal.reason ?? new Error("Microsoft 365 connector closed.");
			}
			session = acquired;
			return acquired;
		});
		const connected = await waitFor(pending, signal);
		signal.throwIfAborted();
		return await waitFor(work(connected), signal);
	} finally {
		abandoned = true;
		if (session) await session.close();
	}
}

export function openMcpToolClient(server: McpConnectorServer, injected?: McpConnectorDeps): McpToolClient {
	const lifetime = new AbortController();
	return {
		async call(name, args, options = {}) {
			const call = callLifetime(options, lifetime.signal);
			let access: string | undefined;
			try {
				call.signal.throwIfAborted();
				if (server !== MICROSOFT365_SERVER) throw new Error(SIGNED_OUT);
				const deps = injected ?? (await waitFor(productionDeps(), call.signal));
				const url = deps.serverUrl(server);
				const tokens = await waitFor(deps.tokens(server, url), call.signal);
				call.signal.throwIfAborted();
				if (!tokens?.accessToken) throw new Error(SIGNED_OUT);
				access = tokens.accessToken;
				const result = await withSession(deps, url, access, call.signal, (session) =>
					session.callTool(name, args, call.signal),
				);
				const text = redact(toolText(result), access);
				if (result.isError) throw new Error(text || "Microsoft 365 request failed.");
				return { ok: true, text };
			} catch (error) {
				return refused(error, access);
			} finally {
				call.dispose();
			}
		},
		close() {
			lifetime.abort(new Error("Microsoft 365 connector closed."));
		},
	};
}

export async function microsoft365Status(injected?: McpConnectorDeps): Promise<CliStatus> {
	const call = callLifetime({});
	let access: string | undefined;
	try {
		const deps = injected ?? (await waitFor(productionDeps(), call.signal));
		const url = deps.serverUrl(MICROSOFT365_SERVER);
		const inspected = await waitFor(Promise.resolve(deps.inspect(MICROSOFT365_SERVER, url)), call.signal);
		if (inspected.status === "unavailable") throw new Error("Microsoft 365 sign-in could not be checked.");
		if (inspected.status !== "present" || !inspected.accessToken) return { ok: true, account: null };
		access = inspected.accessToken;
		if (inspected.expiresAt !== undefined && inspected.expiresAt <= Date.now() / 1000)
			throw new Error("Microsoft 365 access token has expired. The next desk read will try to refresh it.");
		const result = await withSession(deps, url, access, call.signal, (session) =>
			session.callTool("get_me", {}, call.signal),
		);
		if (result.isError) throw new Error(toolText(result));
		const profile = JSON.parse(redact(toolText(result), access)) as {
			displayName?: unknown;
			mail?: unknown;
			userPrincipalName?: unknown;
		};
		const name = typeof profile.displayName === "string" ? profile.displayName.trim() : "";
		const mail =
			typeof profile.mail === "string"
				? profile.mail.trim()
				: typeof profile.userPrincipalName === "string"
					? profile.userPrincipalName.trim()
					: "";
		return { ok: true, account: name && mail ? `${name} <${mail}>` : mail || name || null };
	} catch (error) {
		return refused(error, access);
	} finally {
		call.dispose();
	}
}

async function productionDeps(): Promise<McpConnectorDeps> {
	const account = await nativeAccount();
	return {
		serverUrl: () => account.url,
		inspect: () => account.inspect(),
		tokens: () => account.tokens(),
		async connect(url, accessToken, signal) {
			const client = new McpClient({ name: "agent-workplace", version: "0" });
			const transport = new StreamableHttpTransport({
				url,
				authProvider: { token: async () => accessToken },
				openGetStream: false,
			});
			const close = async () => {
				signal?.removeEventListener("abort", abort);
				await transport.close();
				await client.close();
			};
			const abort = () => {
				void close().catch(() => undefined);
			};
			signal?.addEventListener("abort", abort, { once: true });
			try {
				signal?.throwIfAborted();
				await client.connect(transport);
				signal?.throwIfAborted();
				return { callTool: (name, args, signal) => client.callTool(name, args, { signal }), close };
			} catch (error) {
				await close();
				throw error;
			}
		},
	};
}
