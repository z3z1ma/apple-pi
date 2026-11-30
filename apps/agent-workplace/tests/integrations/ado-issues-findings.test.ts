import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { AdoClient, AdoExec } from "../../src/backend/integrations/ado.js";
import { integrationFiles, openCredentials } from "../../src/backend/integrations/credentials.js";
import { openIntegrations } from "../../src/backend/integrations/index.js";

const TOKEN = "ado-access-token-secret";
const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function az(): AdoExec {
	return async (_file, args) => {
		if (args.includes("get-access-token")) {
			return {
				stdout: JSON.stringify({ accessToken: TOKEN, expires_on: Math.floor(Date.now() / 1000) + 3600 }),
				stderr: "",
			};
		}
		throw new Error(`unexpected az ${args.join(" ")}`);
	};
}

function readApi(ado: AdoClient) {
	const stateDir = mkdtempSync(join(tmpdir(), "wp-ado-findings-"));
	dirs.push(stateDir);
	return openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "No runtime in this test" }), close() {} },
		ado,
	});
}

function item(id: number, project: string, org: string) {
	return {
		id,
		fields: {
			"System.Title": `Item ${id}`,
			"System.State": "Active",
			"System.WorkItemType": "Bug",
			"System.TeamProject": project,
			"System.AssignedTo": { displayName: "Operator" },
			"System.ChangedDate": "2026-11-25T12:00:00Z",
		},
		url: `${org}/${encodeURIComponent(project)}/_workitems/edit/${id}`,
	};
}

test("a confirmed write stays on the organization and project that were described", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "wp-ado-bind-"));
	dirs.push(stateDir);
	const store = openCredentials(integrationFiles(stateDir).credentials);
	store.set("ado", { organization: "https://dev.azure.com/first", projects: ["Team"] });
	const seen: string[] = [];
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "none" }), close() {} },
		adoExec: az(),
		fetch: async (input, init) => {
			const url = String(input);
			seen.push(`${init?.method ?? "GET"} ${url}`);
			const org = url.startsWith("https://dev.azure.com/second")
				? "https://dev.azure.com/second"
				: "https://dev.azure.com/first";
			const project = url.includes("/Operations/") ? "Operations" : "Team";
			if (url.includes("/comments") && init?.method === "POST")
				return new Response(JSON.stringify({ id: 3 }), { status: 200 });
			if (url.includes("/workitems/42")) return new Response(JSON.stringify(item(42, project, org)), { status: 200 });
			if (url.includes("/workitemtypes/"))
				return new Response(JSON.stringify({ transitions: { Active: [{ to: "Closed" }] } }), { status: 200 });
			if (url.endsWith("/states?api-version=7.1")) return new Response(JSON.stringify({ value: [] }), { status: 200 });
			return new Response(JSON.stringify({ value: [] }), { status: 200 });
		},
	});
	const described = await api.describeWrite({ kind: "ado-comment", key: "42", body: "  keep spaces  " });
	expect(described.ok && described.description.where).toContain("on https://dev.azure.com/first");
	store.set("ado", { organization: "https://dev.azure.com/second", projects: ["Operations"] });
	expect(
		await api.confirmWrite(
			{ kind: "ado-comment", key: "42", body: "  keep spaces  " },
			described.ok ? described.token : "",
		),
	).toMatchObject({
		ok: false,
		reason: expect.stringContaining("Confirm again"),
	});
	expect(seen.some((line) => line.startsWith("POST") && line.includes("second"))).toBe(false);
	store.set("ado", { organization: "https://dev.azure.com/first", projects: ["Team"] });
	const again = await api.describeWrite({ kind: "ado-comment", key: "42", body: "  keep spaces  " });
	expect(
		await api.confirmWrite({ kind: "ado-comment", key: "42", body: "  keep spaces  " }, again.ok ? again.token : ""),
	).toMatchObject({
		ok: true,
	});
	expect(
		seen.some((line) => line.includes("POST https://dev.azure.com/first/Team/") && line.includes("/comments")),
	).toBe(true);
	api.close();
});

test("the sent comment text matches the confirmed text, including surrounding spaces", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "wp-ado-spaces-"));
	dirs.push(stateDir);
	openCredentials(integrationFiles(stateDir).credentials).set("ado", {
		organization: "https://dev.azure.com/first",
		projects: ["Team"],
	});
	let body = "";
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "none" }), close() {} },
		adoExec: az(),
		fetch: async (input, init) => {
			if (init?.method === "POST") body = String(init.body);
			const url = String(input);
			if (url.includes("/workitems/42") && init?.method !== "POST" && init?.method !== "PATCH") {
				return new Response(JSON.stringify(item(42, "Team", "https://dev.azure.com/first")), { status: 200 });
			}
			return new Response(JSON.stringify({ id: 8 }), { status: 200 });
		},
	});
	const described = await api.describeWrite({ kind: "ado-comment", key: "42", body: "  formatted line  " });
	if (!described.ok) throw new Error(described.reason);
	expect(
		await api.confirmWrite({ kind: "ado-comment", key: "42", body: "  formatted line  " }, described.token),
	).toMatchObject({
		ok: true,
	});
	expect(JSON.parse(body)).toEqual({ text: "  formatted line  " });
	api.close();
});

test("a list drops an item that moved out of the configured projects before it was read", async () => {
	const projects = ["O'Brien"];
	const api = readApi({
		organization: () => "https://dev.azure.com/first",
		projects: () => projects,
		async request(path) {
			if (path.startsWith("/_apis/wit/wiql")) return { ok: true, json: { workItems: [{ id: 7 }] } };
			if (path.startsWith("/_apis/wit/workitemsbatch")) {
				return { ok: true, json: { value: [item(7, "Outside", "https://dev.azure.com/first")] } };
			}
			return { ok: true, json: item(7, "Outside", "https://dev.azure.com/first") };
		},
	});
	expect(await api.adoSearch("seven")).toEqual({ ok: true, issues: [] });
	expect((await api.adoIssue("7")).ok).toBe(false);
});

test("a title search keeps apostrophes and brackets", async () => {
	let query = "";
	const api = readApi({
		organization: () => "https://dev.azure.com/first",
		projects: () => ["Team"],
		async request(_path, init) {
			query = String((init?.body as { query?: string } | undefined)?.query ?? "");
			return { ok: true, json: { workItems: [] } };
		},
	});
	await api.adoSearch("Delivery's [plan]");
	expect(query).toContain("[System.Title] CONTAINS 'Delivery''s [plan]'");
});

test("an HTML success and an interrupted body are not a confirmed write", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "wp-ado-receipt-"));
	dirs.push(stateDir);
	openCredentials(integrationFiles(stateDir).credentials).set("ado", {
		organization: "https://dev.azure.com/first",
		projects: ["Team"],
	});
	let mode: "html" | "drop" = "html";
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "none" }), close() {} },
		adoExec: az(),
		fetch: async (input, init) => {
			const url = String(input);
			if (url.includes("/workitems/42") && init?.method !== "POST" && init?.method !== "PATCH") {
				return new Response(JSON.stringify(item(42, "Team", "https://dev.azure.com/first")), { status: 200 });
			}
			if (mode === "html") return new Response("<html>sign in</html>", { status: 203 });
			return {
				ok: true,
				status: 200,
				headers: new Headers(),
				text: async () => {
					throw new Error("interrupted");
				},
			} as unknown as Response;
		},
	});
	const described = await api.describeWrite({ kind: "ado-comment", key: "42", body: "hello" });
	if (!described.ok) throw new Error(described.reason);
	const html = await api.confirmWrite({ kind: "ado-comment", key: "42", body: "hello" }, described.token);
	expect(html.ok).toBe(false);
	const again = await api.describeWrite({ kind: "ado-comment", key: "42", body: "hello" });
	if (!again.ok) throw new Error(again.reason);
	mode = "drop";
	const dropped = await api.confirmWrite({ kind: "ado-comment", key: "42", body: "hello" }, again.token);
	expect(dropped.ok).toBe(false);
	const lines = readFileSync(join(stateDir, "agent-workplace-outside-writes.jsonl"), "utf8").trim().split("\n");
	expect(lines).toHaveLength(2);
	expect(lines.every((line) => JSON.parse(line).ok === false)).toBe(true);
	api.close();
});
