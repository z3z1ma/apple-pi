import { McpAuthRequiredError } from "@earendil-works/pi-mcp";
import { expect, test, vi } from "vitest";
import {
	type McpConnectorDeps,
	microsoft365Status,
	openMcpToolClient,
} from "../../src/backend/integrations/mcp-connector.js";

const TOKEN = "synthetic-token-private";
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}
function fake(overrides: Partial<McpConnectorDeps> = {}): McpConnectorDeps {
	return {
		serverUrl: () => "https://microsoft365.example.test/mcp",
		inspect: () => ({ status: "present", accessToken: TOKEN }),
		tokens: async () => ({ accessToken: TOKEN }),
		connect: async () => ({
			callTool: async () => ({ content: [{ type: "text", text: "{}" }] }),
			close: async () => {},
		}),
		...overrides,
	};
}

test("close during token acquisition prevents a later connection", async () => {
	const tokens = deferred<{ accessToken: string }>();
	const started = deferred<void>();
	const connect = vi.fn();
	const client = openMcpToolClient(
		"microsoft365",
		fake({
			tokens: () => {
				started.resolve();
				return tokens.promise;
			},
			connect,
		}),
	);
	const read = client.call("get_me", {});
	await started.promise;
	client.close();
	tokens.resolve({ accessToken: TOKEN });
	expect(await read).toMatchObject({ ok: false });
	expect(connect).not.toHaveBeenCalled();
});

test("close during connection closes the late session without dispatching a tool", async () => {
	const connected = deferred<Awaited<ReturnType<McpConnectorDeps["connect"]>>>();
	const started = deferred<void>();
	const callTool = vi.fn(async () => ({ content: [] }));
	const close = vi.fn(async () => {});
	const client = openMcpToolClient(
		"microsoft365",
		fake({
			connect: async () => {
				started.resolve();
				return connected.promise;
			},
		}),
	);
	const read = client.call("get_me", {});
	await started.promise;
	client.close();
	connected.resolve({ callTool, close });
	expect(await read).toMatchObject({ ok: false });
	await Promise.resolve();
	expect(callTool).not.toHaveBeenCalled();
	expect(close).toHaveBeenCalled();
});

test("concurrent calls close every session they acquire", async () => {
	const closed: number[] = [];
	const called: number[] = [];
	let id = 0;
	const client = openMcpToolClient(
		"microsoft365",
		fake({
			connect: async () => {
				const mine = ++id;
				return {
					callTool: async () => {
						called.push(mine);
						return { content: [] };
					},
					close: async () => {
						closed.push(mine);
					},
				};
			},
		}),
	);
	const results = await Promise.all([client.call("get_me", {}), client.call("get_me", {})]);
	expect(results).toEqual([
		{ ok: true, text: "" },
		{ ok: true, text: "" },
	]);
	client.close();
	expect(called).toHaveLength(2);
	expect([...new Set(closed)].sort()).toEqual(Array.from({ length: id }, (_, i) => i + 1));
});

test("an aborted pending call settles without waiting for its tool", async () => {
	const started = deferred<void>();
	const close = vi.fn(async () => {});
	const client = openMcpToolClient(
		"microsoft365",
		fake({
			connect: async () => ({
				callTool: async () => {
					started.resolve();
					return new Promise(() => {});
				},
				close,
			}),
		}),
	);
	const abort = new AbortController();
	const read = client.call("get_me", {}, { signal: abort.signal });
	await started.promise;
	abort.abort();
	expect(await read).toMatchObject({ ok: false });
	expect(close).toHaveBeenCalled();
});

test("the overall deadline covers the connection handshake", async () => {
	const client = openMcpToolClient("microsoft365", fake({ connect: () => new Promise(() => {}) }));
	const result = await client.call("get_me", {}, { timeoutMs: 20 });
	expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/timed out/i) });
});

test("native transport auth errors produce the typed fixed sign-in instruction", async () => {
	const client = openMcpToolClient(
		"microsoft365",
		fake({
			connect: async () => {
				throw new McpAuthRequiredError(new Response(null, { status: 401 }));
			},
		}),
	);
	expect(await client.call("get_me", {})).toMatchObject({
		ok: false,
		signIn: "microsoft365",
		reason: expect.stringContaining("pi mcp login"),
	});
});

test("successful text and Settings fields cannot reflect the known access token", async () => {
	const deps = fake({
		connect: async () => ({
			callTool: async () => ({
				content: [
					{
						type: "text",
						text: JSON.stringify({ displayName: TOKEN, mail: "ada@example.test", detail: "x".repeat(1000) }),
					},
				],
			}),
			close: async () => {},
		}),
	});
	const result = await openMcpToolClient("microsoft365", deps).call("get_me", {});
	expect(result.ok).toBe(true);
	if (!result.ok) throw new Error(result.reason);
	expect(result.text).not.toContain(TOKEN);
	expect(JSON.parse(result.text)).toEqual({
		displayName: "[redacted]",
		mail: "ada@example.test",
		detail: "x".repeat(1000),
	});
	expect(await microsoft365Status(deps)).toEqual({ ok: true, account: "[redacted] <ada@example.test>" });
});
