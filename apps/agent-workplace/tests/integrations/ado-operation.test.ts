import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { integrationFiles, openCredentials } from "../../src/backend/integrations/credentials.js";
import { openIntegrations } from "../../src/backend/integrations/index.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function deferred() {
	let resolve = () => {};
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function raw(project: string, rev = 1) {
	return {
		id: 42,
		rev,
		fields: {
			"System.Title": "Trucks",
			"System.TeamProject": project,
			"System.WorkItemType": "Bug",
			"System.State": "Active",
		},
	};
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function assignedWork(init: RequestInit | undefined): Response {
	const bearer = new Headers(init?.headers).get("Authorization");
	const owner = bearer === "Bearer account-A" ? "Account A" : bearer === "Bearer account-B" ? "Account B" : undefined;
	if (!owner) return json({ message: "Not signed in" }, 401);
	return json({
		value: [{ ...raw("Team"), fields: { ...raw("Team").fields, "System.Title": `${owner}'s assigned work` } }],
	});
}

function fixture(fetchImpl: typeof fetch, token: () => string | Promise<string> = () => "fixture-token") {
	const stateDir = mkdtempSync(join(tmpdir(), "ado-operation-"));
	dirs.push(stateDir);
	const credentials = openCredentials(integrationFiles(stateDir).credentials);
	credentials.set("ado", { organization: "https://dev.azure.com/first", projects: ["Team", "After"] });
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "No runtime in fixture" }), close() {} },
		adoExec: async () => ({
			stdout: JSON.stringify({ accessToken: await token(), expires_on: Math.floor(Date.now() / 1000) + 3600 }),
			stderr: "",
		}),
		fetch: fetchImpl,
	});
	return { api, credentials };
}

test("after reconnecting, My issues belongs to the account that validated the new connection", async () => {
	let account = "account-A";
	const { api } = fixture(
		async (input, init) => {
			const url = new URL(String(input));
			if (url.pathname.includes("/projects/"))
				return json({ name: decodeURIComponent(url.pathname.split("/").at(-1)!) });
			if (url.pathname.endsWith("/connectionData"))
				return json({ instanceId: "fixture-organization", authenticatedUser: { id: account } });
			if (url.pathname.endsWith("/wiql")) return json({ workItems: [{ id: 42 }] });
			return assignedWork(init);
		},
		() => account,
	);
	expect(await api.adoAssigned()).toMatchObject({ ok: true, issues: [{ summary: "Account A's assigned work" }] });
	account = "account-B";
	await api.clearAdoConnection();
	expect((await api.setAdoConnection("second", "Team")).ok).toBe(true);
	expect(await api.adoAssigned()).toMatchObject({ ok: true, issues: [{ summary: "Account B's assigned work" }] });
});

test("a delayed old sign-in cannot restore the old account's assignments after reconnecting", async () => {
	const entered = deferred();
	const release = deferred();
	let tokens = 0;
	const { api } = fixture(
		async (input, init) => {
			const url = new URL(String(input));
			if (url.pathname.includes("/projects/"))
				return json({ name: decodeURIComponent(url.pathname.split("/").at(-1)!) });
			if (url.pathname.endsWith("/connectionData"))
				return json({ instanceId: "fixture-organization", authenticatedUser: { id: "account-B" } });
			if (url.pathname.endsWith("/wiql")) return json({ workItems: [{ id: 42 }] });
			return assignedWork(init);
		},
		async () => {
			if (++tokens === 1) {
				entered.resolve();
				await release.promise;
				return "account-A";
			}
			return "account-B";
		},
	);
	const reading = api.adoAssigned();
	await entered.promise;
	await api.clearAdoConnection();
	expect((await api.setAdoConnection("first", "Team, After")).ok).toBe(true);
	release.resolve();
	expect((await reading).ok).toBe(false);
	expect(await api.adoAssigned()).toMatchObject({ ok: true, issues: [{ summary: "Account B's assigned work" }] });
});

test("clear and reconnect to identical values cannot revive a pending confirmed comment", async () => {
	const entered = deferred();
	const release = deferred();
	let hold = false;
	let posts = 0;
	const { api } = fixture(async (input, init) => {
		const url = new URL(String(input));
		if (url.pathname.includes("/projects/")) return json({ name: decodeURIComponent(url.pathname.split("/").at(-1)!) });
		if (url.pathname.endsWith("/connectionData"))
			return json({ instanceId: "fixture-organization", authenticatedUser: { id: "user" } });
		if (init?.method === "POST") {
			posts += 1;
			return json({ id: 8 });
		}
		if (hold) {
			entered.resolve();
			await release.promise;
		}
		return json(raw("Team"));
	});
	const intent = { kind: "ado-comment", key: "42", body: "Before disconnect" } as const;
	const described = await api.describeWrite(intent);
	if (!described.ok) throw new Error(described.reason);
	hold = true;
	const sending = api.confirmWrite(intent, described.token);
	await entered.promise;
	await api.clearAdoConnection();
	expect((await api.setAdoConnection("first", "Team, After")).ok).toBe(true);
	release.resolve();
	expect((await sending).ok).toBe(false);
	expect(posts).toBe(0);
});

test("a numeric search cannot return earlier title hits after its connection changes", async () => {
	const entered = deferred();
	const release = deferred();
	const { api } = fixture(async (input) => {
		const url = new URL(String(input));
		if (url.pathname.includes("/projects/")) return json({ name: "After" });
		if (url.pathname.endsWith("/connectionData"))
			return json({ instanceId: "fixture-organization", authenticatedUser: { id: "user" } });
		if (url.pathname.endsWith("/wiql")) return json({ workItems: [{ id: 42 }] });
		if (url.pathname.endsWith("/workitemsbatch")) return json({ value: [raw("Team")] });
		entered.resolve();
		await release.promise;
		return json(raw("Team"));
	});
	const searching = api.adoSearch("42");
	await entered.promise;
	expect((await api.setAdoConnection("first", "After")).ok).toBe(true);
	release.resolve();
	expect((await searching).ok).toBe(false);
});

test.each([false, true])(
	"clearing during state metadata lookup refuses stale success, preparation=%s",
	async (preparing) => {
		const entered = deferred();
		const release = deferred();
		const { api } = fixture(async (input) => {
			const url = String(input);
			if (url.includes("/workitemtypes/")) {
				if (!url.includes("/states?")) return json({ transitions: { Active: [{ to: "Closed" }] } });
				entered.resolve();
				await release.promise;
				return json({ value: [] });
			}
			return json(raw("Team"));
		});
		const reading = preparing
			? api.describeWrite({ kind: "ado-transition", key: "42", state: "Closed" })
			: api.adoTransitions("42");
		await entered.promise;
		await new Promise<void>((resolve) => setImmediate(resolve));
		await api.clearAdoConnection();
		release.resolve();
		expect((await reading).ok).toBe(false);
	},
);

test("a post-dispatch connection change reports uncertainty, not advice to confirm again", async () => {
	const entered = deferred();
	const release = deferred();
	let comments = 0;
	const { api } = fixture(async (_input, init) => {
		if (init?.method === "POST") {
			comments += 1;
			entered.resolve();
			await release.promise;
			return json({ id: 8 });
		}
		return json(raw("Team"));
	});
	const intent = { kind: "ado-comment", key: "42", body: "May be sent" } as const;
	const described = await api.describeWrite(intent);
	if (!described.ok) throw new Error(described.reason);
	const sending = api.confirmWrite(intent, described.token);
	await entered.promise;
	await api.clearAdoConnection();
	release.resolve();
	const result = await sending;
	expect(result.ok).toBe(false);
	if (result.ok) throw new Error("Expected uncertain write outcome");
	expect(result.reason).toContain("Check the work item");
	expect(result.reason).not.toContain("Confirm again");
	expect(comments).toBe(1);
	expect(await api.outsideWrites()).toMatchObject([
		{ ok: false, url: "https://dev.azure.com/first/Team/_workitems/edit/42" },
	]);
});

test("a single-item lookup cannot prepare a different work item id", async () => {
	const { api } = fixture(async (input) =>
		String(input).includes("/comments?")
			? json({ comments: [{ id: 1, text: "Discussion for item 43" }] })
			: json({ ...raw("Team"), id: 43 }),
	);
	expect((await api.adoIssue("42")).ok).toBe(false);
	expect((await api.describeWrite({ kind: "ado-comment", key: "42", body: "For 42" })).ok).toBe(false);
});

test("a concurrent detail read stays with its selected organization while the obsolete read is refused", async () => {
	const firstEntered = deferred();
	const releaseFirst = deferred();
	const { api, credentials } = fixture(async (input) => {
		const url = String(input);
		if (url.includes("/first/_apis/wit/workitems/42?")) {
			firstEntered.resolve();
			await releaseFirst.promise;
			return json(raw("Team"));
		}
		if (url.includes("/second/_apis/wit/workitems/42?")) return json(raw("Team"));
		if (url.includes("/comments?")) return json({ comments: [{ id: 1, text: "second organization's comment" }] });
		throw new Error(`Unexpected fixture request ${url}`);
	});
	const first = api.adoIssue("42");
	await firstEntered.promise;
	credentials.set("ado", { organization: "https://dev.azure.com/second", projects: ["Team"] });
	const second = await api.adoIssue("42");
	expect(second).toMatchObject({
		ok: true,
		detail: {
			issue: { key: "42", url: "https://dev.azure.com/second/Team/_workitems/edit/42" },
			comments: [{ text: "second organization's comment" }],
		},
	});
	releaseFirst.resolve();
	expect(await first).toMatchObject({ ok: false });
});

test("an organization change between WIQL and batch discards that read instead of hydrating in the new organization", async () => {
	const entered = deferred();
	const release = deferred();
	const calls: string[] = [];
	const { api, credentials } = fixture(async (input) => {
		const url = String(input);
		calls.push(url);
		if (url.includes("/wiql?")) {
			entered.resolve();
			await release.promise;
			return json({ workItems: [{ id: 42 }] });
		}
		return json({ value: [raw("Team")] });
	});
	const reading = api.adoAssigned();
	await entered.promise;
	credentials.set("ado", { organization: "https://dev.azure.com/second", projects: ["Team"] });
	release.resolve();
	expect(await reading).toMatchObject({ ok: false });
	expect(calls.some((url) => url.includes("/workitemsbatch"))).toBe(false);
});

test("a comment is refused when its item moved projects before confirmation", async () => {
	let project = "Team";
	let posts = 0;
	const { api } = fixture(async (_input, init) => {
		if (init?.method === "POST") {
			posts += 1;
			return json({ id: 8 });
		}
		return json(raw(project));
	});
	const intent = { kind: "ado-comment", key: "42", body: "For Team" } as const;
	const described = await api.describeWrite(intent);
	if (!described.ok) throw new Error(described.reason);
	project = "After";
	expect(await api.confirmWrite(intent, described.token)).toMatchObject({ ok: false });
	expect(posts).toBe(0);
});

test("a project accepted through Settings remains usable in Issues", async () => {
	const { api } = fixture(async (input) => {
		const url = new URL(String(input));
		if (url.pathname.includes("/projects/")) return json({ name: decodeURIComponent(url.pathname.split("/").at(-1)!) });
		if (url.pathname.endsWith("/connectionData"))
			return json({ instanceId: "fixture-organization", authenticatedUser: { id: "user" } });
		if (url.pathname.endsWith("/wiql")) return json({ workItems: [{ id: 42 }] });
		if (url.pathname.endsWith("/workitemsbatch")) return json({ value: [raw("Data & BI Équipe")] });
		throw new Error(`Unexpected fixture request ${url}`);
	});
	expect(await api.setAdoConnection("first", "Data & BI Équipe, Team")).toMatchObject({ ok: true });
	expect(await api.adoAssigned()).toMatchObject({ ok: true, issues: [{ key: "42", project: "Data & BI Équipe" }] });
});

test("clearing the connection during the pre-send target check prevents the comment POST", async () => {
	const entered = deferred();
	const release = deferred();
	let hold = false;
	let posts = 0;
	const { api, credentials } = fixture(async (_input, init) => {
		if (init?.method === "POST") {
			posts += 1;
			return json({ id: 8 });
		}
		if (hold) {
			entered.resolve();
			await release.promise;
		}
		return json(raw("Team"));
	});
	const intent = { kind: "ado-comment", key: "42", body: "For Team" } as const;
	const described = await api.describeWrite(intent);
	if (!described.ok) throw new Error(described.reason);
	hold = true;
	const sending = api.confirmWrite(intent, described.token);
	await entered.promise;
	credentials.set("ado", undefined);
	release.resolve();
	expect(await sending).toMatchObject({ ok: false });
	expect(posts).toBe(0);
});

test("a confirmed state update succeeds once and replaying the confirmation sends nothing", async () => {
	let updates = 0;
	const { api } = fixture(async (input, init) => {
		const url = String(input);
		if (url.includes("/workitemtypes/"))
			return url.includes("/states?") ? json({ value: [] }) : json({ transitions: { Active: [{ to: "Closed" }] } });
		if (init?.method === "PATCH") {
			updates += 1;
			return json({ ...raw("Team", 2), fields: { ...raw("Team").fields, "System.State": "Closed" } });
		}
		return json(raw("Team"));
	});
	const intent = { kind: "ado-transition", key: "42", state: "Closed" } as const;
	const described = await api.describeWrite(intent);
	if (!described.ok) throw new Error(described.reason);
	expect(await api.confirmWrite(intent, described.token)).toMatchObject({ ok: true, entry: { ok: true } });
	expect(await api.confirmWrite(intent, described.token)).toMatchObject({ ok: false });
	expect(updates).toBe(1);
});

test("a state update tests the confirmation-time revision even if the work item changes after its last lookup", async () => {
	let rev = 1;
	let state = "Active";
	const { api } = fixture(async (input, init) => {
		const url = String(input);
		if (url.includes("/workitemtypes/"))
			return url.includes("/states?") ? json({ value: [] }) : json({ transitions: { Active: [{ to: "Closed" }] } });
		if (init?.method === "PATCH") {
			const body = JSON.parse(String(init.body)) as { op: string; path: string; value: unknown }[];
			rev = 2;
			const document: Record<string, unknown> = { "/rev": rev, "/fields/System.TeamProject": "Team" };
			if (body.some((op) => op.op === "test" && document[op.path] !== op.value))
				return json({ message: "revision conflict" }, 412);
			state = "Closed";
			return json({ ...raw("Team", rev), fields: { ...raw("Team").fields, "System.State": state } });
		}
		return json(raw("Team", rev));
	});
	const intent = { kind: "ado-transition", key: "42", state: "Closed" } as const;
	const described = await api.describeWrite(intent);
	if (!described.ok) throw new Error(described.reason);
	expect(await api.confirmWrite(intent, described.token)).toMatchObject({ ok: false });
	expect(state).toBe("Active");
});
