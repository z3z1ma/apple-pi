import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { AdoClient, AdoInit } from "../../src/backend/integrations/ado.js";
import { openIntegrations } from "../../src/backend/integrations/index.js";

const ORG = "https://dev.azure.com/contoso";

type Call = { path: string; init?: AdoInit };

function fake(handler: (path: string, init?: AdoInit) => unknown, projects = ["Platform"]) {
	const calls: Call[] = [];
	const client: AdoClient = {
		organization: () => ORG,
		projects: () => projects,
		async request(path, init) {
			calls.push({ path, init });
			const json = handler(path, init);
			if (json && typeof json === "object" && "ok" in json && (json as { ok: boolean }).ok === false)
				return json as { ok: false; reason: string; signIn?: "ado" };
			return { ok: true, json };
		},
	};
	const stateDir = mkdtempSync(join(tmpdir(), "wp-ado-read-"));
	dirs.push(stateDir);
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "No runtime in this test" }), close() {} },
		ado: client,
	});
	return { calls, api };
}

function item(id: number, fields: Record<string, unknown> = {}) {
	return {
		id,
		rev: 1,
		fields: {
			"System.Title": `Work ${id}`,
			"System.State": "Active",
			"System.WorkItemType": "User Story",
			"System.TeamProject": "Platform",
			"System.AssignedTo": { displayName: "Operator", uniqueName: "operator@example.test" },
			"System.ChangedDate": "2026-11-25T12:00:00Z",
			"Microsoft.VSTS.Common.Priority": 2,
			token: "secret-token",
			...fields,
		},
	};
}

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("assigned work is unfinished work in the configured projects, without an email or a token", async () => {
	const { api, calls } = fake(
		(path) => {
			if (path.startsWith("/_apis/wit/wiql")) return { workItems: [{ id: 42 }, { id: 8 }] };
			if (path.startsWith("/_apis/wit/workitemsbatch"))
				return { value: [item(8, { "System.State": "Closed" }), item(42, { "System.Title": "Add accounts" })] };
			return {};
		},
		["Platform", "O'Brien"],
	);
	const answer = await api.adoAssigned();
	expect(answer).toMatchObject({
		ok: true,
		issues: [
			{
				key: "42",
				summary: "Add accounts",
				status: "Active",
				type: "User Story",
				project: "Platform",
				assignee: "Operator",
				priority: "2",
				url: `${ORG}/Platform/_workitems/edit/42`,
			},
		],
	});
	expect(JSON.stringify(answer)).not.toContain("operator@example.test");
	expect(JSON.stringify(answer)).not.toContain("secret-token");
	expect(calls[0]?.init?.body).toMatchObject({
		query: expect.stringContaining("[System.TeamProject] IN ('Platform', 'O''Brien')"),
	});
	expect(calls[0]?.init?.body).toMatchObject({
		query: expect.stringContaining("[System.AssignedTo] = @Me"),
	});
	expect(calls.some((call) => call.init?.method === "PATCH" || String(call.path).includes("/comments"))).toBe(false);
});

test("Azure DevOps that is not connected refuses and does not ask Azure", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "wp-ado-unconfigured-"));
	dirs.push(stateDir);
	const calls: string[] = [];
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "No runtime in this test" }), close() {} },
		ado: {
			organization: () => undefined,
			projects: () => [],
			request: async (path) => {
				calls.push(path);
				return { ok: false, reason: "should not be called", signIn: "ado" };
			},
		},
	});
	expect(await api.adoAssigned()).toMatchObject({
		ok: false,
		signIn: "ado",
		reason: expect.stringContaining("Settings"),
	});
	expect(calls).toEqual([]);
	api.close();
});

test("a signed-out refusal is returned as given and is not turned into an empty list", async () => {
	const refusal = { ok: false as const, reason: "Sign in with az login first.", signIn: "ado" as const };
	const { api } = fake(() => refusal);
	expect(await api.adoAssigned()).toEqual(refusal);
	const { api: broken } = fake(() => "not a list");
	expect(await broken.adoAssigned()).toMatchObject({ ok: false });
});

test("search matches the title and still opens an id the title query missed", async () => {
	const { api, calls } = fake((path) => {
		if (path.startsWith("/_apis/wit/wiql")) return { workItems: [{ id: 3 }] };
		if (path.startsWith("/_apis/wit/workitemsbatch")) return { value: [item(3)] };
		if (path.startsWith("/_apis/wit/workitems/42")) return item(42, { "System.Title": "Exact" });
		return {};
	});
	expect(await api.adoSearch("  ")).toEqual({ ok: true, issues: [] });
	expect(calls).toEqual([]);
	const found = await api.adoSearch(' say "hi" ');
	expect(found.ok && found.issues.map((issue) => issue.key)).toEqual(["3"]);
	expect(calls[0]?.init?.body).toMatchObject({
		query: expect.stringContaining("[System.Title] CONTAINS 'say \"hi\"'"),
	});
	const exact = await api.adoSearch("#42");
	expect(exact.ok && exact.issues[0]?.key).toBe("42");
});

test("invalid work item ids and items outside the configured projects are refused", async () => {
	const { api, calls } = fake((path) =>
		path.includes("/workitems/9") ? item(9, { "System.TeamProject": "Other" }) : {},
	);
	expect(await api.adoIssue("owner/repo#7")).toMatchObject({
		ok: false,
		reason: expect.stringContaining("work item id"),
	});
	expect(await api.adoIssue("0")).toMatchObject({ ok: false });
	expect(calls).toEqual([]);
	expect(await api.adoIssue("9")).toMatchObject({ ok: false, reason: expect.stringContaining("configured projects") });
});

test("reading a work item includes descriptions and continued comments, excluding deleted discussion", async () => {
	const { api, calls } = fake((path) => {
		if (path.startsWith("/_apis/wit/workitems/42"))
			return item(42, {
				"System.Description": "<p>Show trucks.</p><script>outside()</script>",
				"System.CreatedBy": { displayName: "Lead", uniqueName: "lead@example.test" },
				"System.CreatedDate": "2026-11-01T00:00:00Z",
			});
		if (path.includes("/comments") && !path.includes("continuationToken"))
			return {
				comments: [
					{ id: 1, text: "Soon?", createdBy: { displayName: "Lead" }, createdDate: "2026-11-02T00:00:00Z" },
					{ id: 2, text: "gone", isDeleted: true },
					{
						id: 3,
						text: "<img src=remote>",
						format: "html",
						renderedText: "<p>rendered</p>",
						createdBy: { displayName: "Lead <lead@example.test>" },
					},
				],
				continuationToken: "next",
			};
		return {
			comments: [{ commentId: 4, text: "Page two", createdBy: { displayName: "Lead" } }],
			continuationToken: "next",
		};
	});
	const read = await api.adoIssue("#42");
	expect(read.ok).toBe(true);
	if (!read.ok) return;
	expect(read.detail).toMatchObject({
		reporter: "Lead",
		descriptionHtml: "<p>Show trucks.</p><script>outside()</script>",
		descriptionText: expect.stringContaining("Show trucks."),
		comments: [
			{ id: "1", author: "Lead", html: null, text: "Soon?" },
			{ id: "3", author: "Lead", html: "<p>rendered</p>", text: "" },
			{ id: "4", text: "Page two" },
		],
	});
	expect(JSON.stringify(read.detail)).not.toContain("lead@example.test");
	expect(calls.every((call) => call.init?.method !== "POST" && call.init?.method !== "PATCH")).toBe(true);
});

test("status changes are only the transitions from the current state", async () => {
	const { api } = fake((path) => {
		if (path.startsWith("/_apis/wit/workitems/42")) return item(42);
		if (path.endsWith("/states?api-version=7.1"))
			return {
				value: [
					{ name: "Active", category: "InProgress" },
					{ name: "Resolved", category: "Resolved" },
					{ name: "Closed", category: "Completed" },
				],
			};
		return {
			transitions: {
				New: [{ to: "Active" }],
				Active: [{ to: "Resolved" }, { to: "Closed" }],
			},
		};
	});
	expect(await api.adoTransitions("42")).toMatchObject({
		ok: true,
		transitions: [
			{ id: "Resolved", name: "Resolved", toCategory: "indeterminate" },
			{ id: "Closed", name: "Closed", toCategory: "done" },
		],
	});
});

test("a comment and a state change reach Azure DevOps only after confirmation", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "wp-ado-issues-"));
	dirs.push(stateDir);
	const calls: Call[] = [];
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "No runtime in this test" }), close() {} },
		ado: {
			organization: () => ORG,
			projects: () => ["Platform"],
			async request(path, init) {
				calls.push({ path, init });
				if (path.startsWith("/_apis/wit/workitems/42?") && !init?.method) return { ok: true, json: item(42) };
				if (path.includes("/workitemtypes/") && !path.endsWith("/states?api-version=7.1"))
					return { ok: true, json: { transitions: { Active: [{ to: "Resolved" }] } } };
				if (path.endsWith("/states?api-version=7.1")) return { ok: true, json: { value: [] } };
				if (init?.method === "POST") return { ok: true, json: { id: 9 } };
				if (init?.method === "PATCH") return { ok: true, json: { id: 42, fields: { "System.State": "Resolved" } } };
				return { ok: false, reason: `unexpected ${path}` };
			},
		},
	});
	const comment = { kind: "ado-comment", key: "42", body: "Started.\n\nPR soon." } as const;
	const move = { kind: "ado-transition", key: "42", state: "Resolved" } as const;
	expect(await api.confirmWrite(comment, "missing")).toMatchObject({ ok: false });
	expect(calls.filter((call) => call.init?.method === "POST" || call.init?.method === "PATCH")).toEqual([]);
	const describedComment = await api.describeWrite(comment);
	const describedMove = await api.describeWrite(move);
	expect(describedComment).toMatchObject({
		ok: true,
		description: {
			what: "Comment on Azure DevOps work item",
			where: `42 in Platform on ${ORG}`,
			text: "Started.\n\nPR soon.",
			url: `${ORG}/Platform/_workitems/edit/42`,
		},
	});
	expect(describedMove).toMatchObject({
		ok: true,
		description: { what: "Move Azure DevOps work item", text: "Resolved" },
	});
	if (!describedComment.ok || !describedMove.ok) return;
	expect(await api.confirmWrite(comment, describedMove.token)).toMatchObject({ ok: false });
	expect(await api.confirmWrite({ ...comment, body: "Changed." }, describedComment.token)).toMatchObject({
		ok: false,
	});
	expect(await api.confirmWrite(comment, describedComment.token)).toMatchObject({ ok: true });
	expect(await api.confirmWrite(comment, describedComment.token)).toMatchObject({ ok: false });
	expect(await api.confirmWrite(move, describedMove.token)).toMatchObject({ ok: true });
	expect(await api.describeWrite({ kind: "ado-transition", key: "42", state: "Closed" })).toMatchObject({
		ok: false,
	});
	const writes = calls.filter((call) => call.init?.method === "POST" || call.init?.method === "PATCH");
	expect(writes.map((call) => [call.init?.method, call.path, call.init?.body])).toEqual([
		["POST", "/Platform/_apis/wit/workItems/42/comments?api-version=7.1-preview.4", { text: "Started.\n\nPR soon." }],
		[
			"PATCH",
			"/Platform/_apis/wit/workitems/42?api-version=7.1",
			[
				{ op: "test", path: "/rev", value: 1 },
				{ op: "test", path: "/fields/System.TeamProject", value: "Platform" },
				{ op: "add", path: "/fields/System.State", value: "Resolved" },
			],
		],
	]);
	expect(writes[1]?.init?.headers).toMatchObject({ "Content-Type": "application/json-patch+json" });
	const record = readFileSync(join(stateDir, "agent-workplace-outside-writes.jsonl"), "utf8").trim().split("\n");
	expect(record.map((line) => JSON.parse(line).kind)).toEqual(["ado-comment", "ado-transition"]);
	api.close();
});
