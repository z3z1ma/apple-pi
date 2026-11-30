import { expect, test } from "vitest";
import {
	type McpConnectorDeps,
	type McpInspect,
	type McpSession,
	type McpToolResponse,
	microsoft365Status,
	openMcpToolClient,
} from "../../src/backend/integrations/mcp-connector.js";

const SECRET = "access-token-should-never-leak";

function deps(overrides: Partial<McpConnectorDeps> = {}): McpConnectorDeps & { connects: string[] } {
	const state = { connects: [] as string[] };
	const base: McpConnectorDeps = {
		serverUrl: () => "https://microsoft365.mcp.claude.com/mcp",
		inspect: (): McpInspect => ({ status: "present", accessToken: SECRET, expiresAt: Date.now() / 1000 + 3600 }),
		async tokens() {
			return { accessToken: SECRET };
		},
		async connect(_url, accessToken) {
			state.connects.push(accessToken);
			const session: McpSession = {
				async callTool(): Promise<McpToolResponse> {
					return {
						content: [
							{ type: "text", text: '{"id":"1"}' },
							{ type: "text", text: '{"more":false}' },
						],
					};
				},
				async close() {},
			};
			return session;
		},
	};
	return Object.assign(state, base, overrides);
}

test("call joins text blocks and does not return the access token", async () => {
	const client = openMcpToolClient("microsoft365", deps());
	const result = await client.call("outlook_email_search", { limit: 1 });
	client.close();
	expect(result).toEqual({ ok: true, text: '{"id":"1"}\n{"more":false}' });
	expect(JSON.stringify(result)).not.toContain(SECRET);
});

test("a missing sign-in is reported and does not connect", async () => {
	const fake = deps({
		async tokens() {
			return undefined;
		},
	});
	const result = await openMcpToolClient("microsoft365", fake).call("get_me", {});
	expect(result).toMatchObject({ ok: false, signIn: "microsoft365" });
	expect(fake.connects).toEqual([]);
	expect(JSON.stringify(result)).not.toContain(SECRET);
});

test("a rejected tool call is signed out, hides the token, and does not fetch another one", async () => {
	let calls = 0;
	const fake = deps({
		async tokens() {
			calls += 1;
			return { accessToken: SECRET };
		},
		async connect() {
			return {
				async callTool() {
					throw new Error(`Bearer ${SECRET} unauthorized`);
				},
				async close() {},
			};
		},
	});
	const result = await openMcpToolClient("microsoft365", fake).call("get_me", {});
	expect(result).toMatchObject({ ok: false, signIn: "microsoft365" });
	expect(calls).toBe(1);
	expect(JSON.stringify(result)).not.toContain(SECRET);
});

test("status reads identity from an unexpired token and never refreshes", async () => {
	const fake = deps({
		async tokens() {
			throw new Error("status must not refresh");
		},
		async connect() {
			fake.connects.push(SECRET);
			return {
				async callTool() {
					return {
						content: [
							{
								type: "text",
								text: JSON.stringify({ displayName: "Ada Lovelace", mail: "ada@example.test", id: SECRET }),
							},
						],
					};
				},
				async close() {},
			};
		},
	});
	const status = await microsoft365Status(fake);
	expect(status).toEqual({ ok: true, account: "Ada Lovelace <ada@example.test>" });
	expect(JSON.stringify(status)).not.toContain(SECRET);
});

test("an expired access token is reported from inspect and does not connect or refresh", async () => {
	const fake = deps({
		inspect: () => ({ status: "present", accessToken: SECRET, expiresAt: Date.now() / 1000 - 10 }),
		async tokens() {
			throw new Error("status must not refresh");
		},
		async connect() {
			throw new Error("status must not connect");
		},
	});
	const status = await microsoft365Status(fake);
	expect(status.ok).toBe(false);
	if (!status.ok) expect(status.reason).toContain("expired");
	expect(JSON.stringify(status)).not.toContain(SECRET);
});

test("with no built-in server configured, status is not signed in", async () => {
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = "/tmp/no-m365-agent";
	try {
		const status = await microsoft365Status();
		expect(status).toEqual({ ok: true, account: null });
	} finally {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
	}
});
