import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type AdoExec, adoOrganization, adoProjects, adoStatus, openAdo } from "../../src/backend/integrations/ado.js";
import { openCredentials } from "../../src/backend/integrations/credentials.js";
import { openIntegrations } from "../../src/backend/integrations/index.js";

const TOKEN = "ado-access-token-secret";
const ORG = "https://dev.azure.com/contoso";

function az(token = TOKEN, fail?: { code?: string; stderr?: string }): AdoExec {
	return async (_file, args) => {
		if (fail) {
			const error = new Error("az failed") as NodeJS.ErrnoException & { stderr?: string };
			error.code = fail.code;
			error.stderr = fail.stderr;
			throw error;
		}
		if (args[0] === "account" && args[1] === "show") return { stdout: "operator@example.test\n", stderr: "" };
		if (args.includes("get-access-token")) {
			return {
				stdout: JSON.stringify({ accessToken: token, expires_on: Math.floor(Date.now() / 1000) + 3600 }),
				stderr: "",
			};
		}
		throw new Error(`unexpected az ${args.join(" ")}`);
	};
}

function responder(handler: (path: string, init: RequestInit | undefined) => { status: number; json: unknown }): {
	fetch: typeof fetch;
	seen: { path: string; init: RequestInit | undefined }[];
} {
	const seen: { path: string; init: RequestInit | undefined }[] = [];
	const fetchImpl: typeof fetch = async (input, init) => {
		const path = String(input);
		seen.push({ path, init });
		const answer = handler(path, init);
		return new Response(JSON.stringify(answer.json), { status: answer.status });
	};
	return { fetch: fetchImpl, seen };
}

test("an organization is a dev.azure.com or visualstudio.com address, and nothing else", () => {
	expect(adoOrganization("contoso")).toBe(ORG);
	expect(adoOrganization(`${ORG}/`)).toBe(ORG);
	expect(adoOrganization("https://Contoso.visualstudio.com")).toBe("https://contoso.visualstudio.com");
	expect(adoOrganization("https://evil.example/contoso")).toBeUndefined();
	expect(adoOrganization("http://dev.azure.com/contoso")).toBeUndefined();
	expect(adoOrganization(`${ORG}/Platform`)).toBeUndefined();
	expect(adoProjects("Platform, Data\nPlatform")).toEqual(["Platform", "Data"]);
	expect(adoProjects("")).toBeUndefined();
	expect(adoProjects("has/slash")).toBeUndefined();
});

test("a missing or signed-out Azure CLI is a refusal, and the token is never in it", async () => {
	const client = openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: az(TOKEN, { code: "ENOENT" }),
	});
	const missing = await client.request("/_apis/connectionData");
	expect(missing).toEqual({ ok: false, reason: "The Azure CLI (az) is not installed.", signIn: "ado" });
	const signedOut = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: az(TOKEN, { stderr: `ERROR: Please run 'az login'. token ${TOKEN}` }),
	}).request("/_apis/connectionData");
	expect(signedOut.ok).toBe(false);
	expect(JSON.stringify(signedOut)).not.toContain(TOKEN);
	expect(signedOut).toMatchObject({ signIn: "ado" });
	expect(await adoStatus(process.env, az(TOKEN, { code: "ENOENT" }))).toMatchObject({ signIn: "ado" });
});

test("request joins the configured organization, sends the bearer token, and does not return it", async () => {
	const http = responder(() => ({ status: 200, json: { value: [] } }));
	const client = openAdo(() => ({ organization: ORG, projects: ["Platform"] }), { exec: az(), fetch: http.fetch });
	expect(client.organization()).toBe(ORG);
	expect(client.projects()).toEqual(["Platform"]);
	const result = await client.request("/Platform/_apis/wit/wiql?api-version=7.1", {
		method: "POST",
		body: { query: "SELECT [System.Id] FROM WorkItems" },
	});
	expect(result).toEqual({ ok: true, json: { value: [] } });
	expect(http.seen[0]?.path).toBe(`${ORG}/Platform/_apis/wit/wiql?api-version=7.1`);
	expect(new Headers(http.seen[0]?.init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
	expect(new Headers(http.seen[0]?.init?.headers).get("content-type")).toBe("application/json");
	expect(JSON.stringify(result)).not.toContain(TOKEN);

	const patch = responder(() => ({ status: 200, json: { ok: true } }));
	const patching = openAdo(() => ({ organization: ORG, projects: ["Platform"] }), { exec: az(), fetch: patch.fetch });
	await patching.request("/_apis/wit/workitems/1", {
		method: "PATCH",
		body: [{ op: "add", path: "/fields/System.Title", value: "x" }],
	});
	expect(new Headers(patch.seen[0]?.init?.headers).get("content-type")).toBe("application/json-patch+json");
});

test("an absolute path is refused before any token or request", async () => {
	let called = false;
	const exec: AdoExec = async () => {
		called = true;
		return { stdout: "", stderr: "" };
	};
	const client = openAdo(() => ({ organization: ORG, projects: ["Platform"] }), { exec });
	expect(await client.request("https://evil.example/_apis/git")).toMatchObject({ ok: false });
	expect(await client.request("//evil.example/_apis")).toMatchObject({ ok: false });
	expect(called).toBe(false);
	expect(await openAdo(() => undefined).request("/_apis/connectionData")).toMatchObject({ signIn: "ado" });
});

test("a rejected sign-in can recover with a refreshed Azure CLI token", async () => {
	let status = 401;
	let tokens = 0;
	const http = responder(() => ({
		status,
		json: status === 401 ? { message: `bearer ${TOKEN}` } : { ok: true },
	}));
	const exec: AdoExec = async (_file, args) => {
		if (args.includes("get-access-token")) {
			tokens += 1;
			if (tokens === 2) status = 200;
			return {
				stdout: JSON.stringify({ accessToken: TOKEN, expires_on: Math.floor(Date.now() / 1000) + 3600 }),
				stderr: "",
			};
		}
		throw new Error("unexpected");
	};
	const result = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec,
		fetch: http.fetch,
	}).request("/_apis/connectionData");
	expect(result).toEqual({ ok: true, json: { ok: true } });
	expect(JSON.stringify(result)).not.toContain(TOKEN);
});

test("settings store the organization and projects only, and keep them when other accounts are absent", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "aw-ado-state-"));
	const file = join(stateDir, "agent-workplace-credentials.json");
	let identityPresent = true;
	const http = responder((path) => {
		if (path.endsWith("/_apis/connectionData?api-version=7.1-preview"))
			return { status: 200, json: identityPresent ? { instanceId: "org-id", authenticatedUser: { id: "me" } } : {} };
		if (path.includes("/_apis/projects/")) {
			const name = decodeURIComponent(path.split("/_apis/projects/")[1]?.split("?")[0] ?? "");
			if (name === "Missing") return { status: 404, json: {} };
			return { status: 200, json: { name } };
		}
		return { status: 404, json: {} };
	});
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "no runtime in this test" }), close() {} },
		fetch: http.fetch,
		adoExec: az(),
	});
	try {
		expect(await api.setAdoConnection("not a url", "Platform")).toMatchObject({ ok: false });
		expect(existsSync(file)).toBe(false);
		expect(await api.setAdoConnection(ORG, "Missing")).toMatchObject({ ok: false });
		expect(existsSync(file)).toBe(false);
		expect(await api.setAdoConnection(ORG, "Platform")).toMatchObject({ ok: true });
		expect(await api.setAdoConnection(ORG, "Missing")).toMatchObject({ ok: false });
		expect(api.credentialStatus().ado?.projects).toEqual(["Platform"]);
		identityPresent = false;
		expect(await api.setAdoConnection(ORG, "Data")).toMatchObject({ ok: false });
		expect(api.credentialStatus().ado?.projects).toEqual(["Platform"]);
		identityPresent = true;
		expect(await api.setAdoConnection("contoso", "Platform, Data")).toEqual({
			ok: true,
			organization: ORG,
		});
		expect(statSync(file).mode & 0o777).toBe(0o600);
		const stored = readFileSync(file, "utf8");
		expect(stored).not.toContain(TOKEN);
		expect(api.credentialStatus()).toEqual({
			atlassian: null,
			slack: null,
			ado: { organization: ORG, projects: ["Platform", "Data"] },
		});
		expect(JSON.stringify(api.credentialStatus())).not.toContain(TOKEN);
		expect(await api.adoStatus()).toEqual({ ok: true, account: "operator@example.test" });
		expect(await api.clearAdoConnection()).toEqual({ ok: true });
		expect(existsSync(file)).toBe(false);
	} finally {
		api.close();
		rmSync(stateDir, { recursive: true, force: true });
	}
});

test("signing out of Atlassian does not forget Azure DevOps or keep the Atlassian token", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "aw-ado-keep-"));
	const file = join(stateDir, "agent-workplace-credentials.json");
	const http = responder((path) => {
		if (path.endsWith("/_apis/connectionData?api-version=7.1-preview"))
			return { status: 200, json: { instanceId: "org-id", authenticatedUser: { id: "me" } } };
		if (path.includes("/_apis/projects/"))
			return {
				status: 200,
				json: { name: decodeURIComponent(path.split("/_apis/projects/")[1]?.split("?")[0] ?? "") },
			};
		return { status: 404, json: {} };
	});
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "no runtime in this test" }), close() {} },
		fetch: http.fetch,
		adoExec: az(),
	});
	try {
		expect(await api.setAdoConnection(ORG, "Platform")).toMatchObject({ ok: true });
		openCredentials(file).set("atlassian", {
			site: "https://acme.atlassian.net",
			email: "op@acme.test",
			token: "secret",
		});
		expect(await api.signOutAtlassian()).toEqual({ ok: true });
		expect(api.credentialStatus()).toEqual({
			atlassian: null,
			slack: null,
			ado: { organization: ORG, projects: ["Platform"] },
		});
		expect(readFileSync(file, "utf8")).not.toContain("secret");
	} finally {
		api.close();
		rmSync(stateDir, { recursive: true, force: true });
	}
});

test("a stored organization that is not Azure DevOps never receives the token", async () => {
	let called = false;
	const exec: AdoExec = async () => {
		called = true;
		return { stdout: "", stderr: "" };
	};
	const result = await openAdo(() => ({ organization: "https://evil.example/org", projects: ["Platform"] }), {
		exec,
	}).request("/_apis/connectionData");
	expect(result.ok).toBe(false);
	expect(called).toBe(false);
});

test("an encoded parent segment cannot leave the configured organization", async () => {
	let called = false;
	const exec: AdoExec = async () => {
		called = true;
		return { stdout: "", stderr: "" };
	};
	const result = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), { exec }).request(
		"/%2e%2e/other/_apis/git",
	);
	expect(result.ok).toBe(false);
	expect(called).toBe(false);
});

test("a redirect is not followed with the bearer token", async () => {
	const seen: string[] = [];
	const fetchImpl: typeof fetch = async (input, init) => {
		const url = String(input);
		seen.push(url);
		if (init?.redirect !== "manual") {
			const location = "https://dev.azure.com/other/_apis/git";
			seen.push(location);
			return fetchImpl(location, { ...init, redirect: "manual" });
		}
		return new Response(null, { status: 302, headers: { location: "https://dev.azure.com/other/_apis/git" } });
	};
	const result = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: az(),
		fetch: fetchImpl,
	}).request("/_apis/connectionData");
	expect(result.ok).toBe(false);
	expect(seen).toEqual([`${ORG}/_apis/connectionData`]);
	expect(JSON.stringify(result)).not.toContain(TOKEN);
});

test("a failure message is never copied into a refusal", async () => {
	const failed = responder(() => ({ status: 500, json: { message: `secret ${TOKEN}-other` } }));
	const refusal = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: az(),
		fetch: failed.fetch,
	}).request("/_apis/connectionData");
	expect(refusal.ok).toBe(false);
	expect(JSON.stringify(refusal)).not.toContain("secret");
	expect(JSON.stringify(refusal)).not.toContain(TOKEN);
});

test("a bad request body, a null CLI payload, and a broken response body are refusals", async () => {
	const cycle: { self?: unknown } = {};
	cycle.self = cycle;
	const cyclic = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), { exec: az() }).request(
		"/_apis/connectionData",
		{ method: "POST", body: cycle },
	);
	expect(cyclic).toMatchObject({ ok: false });
	const nullCli = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: async () => ({ stdout: "null", stderr: "" }),
	}).request("/_apis/connectionData");
	expect(nullCli).toMatchObject({ ok: false, signIn: "ado" });
	const broken: typeof fetch = async () =>
		new Response(
			new ReadableStream({
				pull(controller) {
					controller.error(new Error("socket terminated"));
				},
			}),
		);
	const body = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: az(),
		fetch: broken,
	}).request("/_apis/connectionData");
	expect(body).toMatchObject({ ok: false });
	expect(JSON.stringify(body)).not.toContain("socket");
});

test("a later request does not replay credentials the service has already refused", async () => {
	const tokens: string[] = [];
	const exec: AdoExec = async (_file, args) => {
		if (!args.includes("get-access-token")) throw new Error("unexpected");
		const token = `denied-${tokens.length}`;
		tokens.push(token);
		return {
			stdout: JSON.stringify({ accessToken: token, expires_on: Math.floor(Date.now() / 1000) + 3600 }),
			stderr: "",
		};
	};
	const sent: string[] = [];
	const fetchImpl: typeof fetch = async (_input, init) => {
		sent.push(new Headers(init?.headers).get("authorization") ?? "");
		return new Response(JSON.stringify({ message: "no" }), { status: 401 });
	};
	const client = openAdo(() => ({ organization: ORG, projects: ["Platform"] }), { exec, fetch: fetchImpl });
	expect((await client.request("/_apis/connectionData")).ok).toBe(false);
	const refused = new Set(sent);
	const previousSends = sent.length;
	await client.request("/_apis/connectionData");
	const later = sent.slice(previousSends);
	expect(later.length).toBeGreaterThan(0);
	expect(later.every((credential) => !refused.has(credential))).toBe(true);
});

test("401 headers invalidate the token even when the response body is broken", async () => {
	let acquired = 0;
	const exec: AdoExec = async () => ({
		stdout: JSON.stringify({ accessToken: `token-${++acquired}`, expires_on: Math.floor(Date.now() / 1000) + 3600 }),
		stderr: "",
	});
	const seen: string[] = [];
	const fetchImpl: typeof fetch = async (_url, init) => {
		seen.push(new Headers(init?.headers).get("authorization") ?? "");
		return new Response(
			new ReadableStream({
				start(controller) {
					controller.error(new Error("broken"));
				},
			}),
			{ status: 401 },
		);
	};
	const client = openAdo(() => ({ organization: ORG, projects: ["Platform"] }), { exec, fetch: fetchImpl });
	expect(await client.request("/_apis/connectionData")).toMatchObject({ ok: false, signIn: "ado" });
	const refused = new Set(seen);
	const previousSends = seen.length;
	expect(previousSends).toBeLessThanOrEqual(2);
	expect(await client.request("/_apis/connectionData")).toMatchObject({ ok: false, signIn: "ado" });
	const later = seen.slice(previousSends);
	expect(later.length).toBeGreaterThan(0);
	expect(later.length).toBeLessThanOrEqual(2);
	expect(later.every((credential) => !refused.has(credential))).toBe(true);
});

test("an opaque query token does not change the path, and malformed successful JSON is refused", async () => {
	const http = responder(() => ({ status: 200, json: { comments: [] } }));
	const path = "/_apis/comments?continuationToken=a%2Fb%5Cc%2E";
	const query = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: az(),
		fetch: http.fetch,
	}).request(path);
	expect(query).toEqual({ ok: true, json: { comments: [] } });
	expect(http.seen[0]?.path).toBe(ORG + path);
	const malformed: typeof fetch = async () => new Response("<html>not JSON</html>", { status: 200 });
	const bad = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: az(),
		fetch: malformed,
	}).request("/_apis/comments");
	expect(bad).toMatchObject({ ok: false });
});

test("malformed expiry metadata is a safe refusal, not a coercion exception", async () => {
	const result = await openAdo(() => ({ organization: ORG, projects: ["Platform"] }), {
		exec: async () => ({ stdout: JSON.stringify({ accessToken: TOKEN, expires_on: { toString: {} } }), stderr: "" }),
	}).request("/_apis/connectionData");
	expect(result).toMatchObject({ ok: false, signIn: "ado" });
	expect(JSON.stringify(result)).not.toContain(TOKEN);
});

test("a connection cleared during token acquisition makes no authenticated dispatch", async () => {
	let current: { organization: string; projects: string[] } | undefined = { organization: ORG, projects: ["Platform"] };
	const exec: AdoExec = async () => {
		current = undefined;
		return { stdout: JSON.stringify({ accessToken: TOKEN }), stderr: "" };
	};
	const http = responder(() => ({ status: 200, json: {} }));
	expect(await openAdo(() => current, { exec, fetch: http.fetch }).request("/_apis/connectionData")).toMatchObject({
		ok: false,
	});
	expect(http.seen).toEqual([]);
});
