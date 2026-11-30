import { execFile } from "node:child_process";
import type { CliStatus, Outcome, Refusal } from "../../integrations.js";
import type { AdoConnection } from "./credentials.js";

export type Fetch = typeof fetch;

const RESOURCE = "499b84ac-1321-427f-aa17-267ca6975798";
const TIMEOUT_MS = 20_000;
const TOKEN_SKEW_MS = 60_000;
const PATH_MAX = 2_048;

export const ADO_NOT_CONFIGURED: Refusal = {
	ok: false,
	reason: "Set the Azure DevOps organization in Settings first.",
	signIn: "ado",
};

const AZ_MISSING: Refusal = {
	ok: false,
	reason: "The Azure CLI (az) is not installed.",
	signIn: "ado",
};

const AZ_SIGNED_OUT: Refusal = {
	ok: false,
	reason: "Sign in to Azure with `az login` first.",
	signIn: "ado",
};

const BAD_PATH: Refusal = { ok: false, reason: "That Azure DevOps path is not allowed." };
const BAD_SAVED: Refusal = {
	ok: false,
	reason: "The saved Azure DevOps organization is not a valid address.",
	signIn: "ado",
};
const INTERRUPTED: Refusal = { ok: false, reason: "The Azure DevOps request was interrupted." };
const UNSENDABLE: Refusal = { ok: false, reason: "That Azure DevOps request could not be sent." };
const UNUSABLE: Refusal = { ok: false, reason: "Azure DevOps did not return a usable response." };

export interface AdoInit {
	method?: string;
	headers?: Record<string, string>;
	body?: unknown;
	signal?: AbortSignal;
}

export interface AdoClient {
	request(path: string, init?: AdoInit): Promise<Outcome<{ json: unknown }>>;
	organization(): string | undefined;
	projects(): string[];
}

export type AdoExec = (
	file: string,
	args: string[],
	env: NodeJS.ProcessEnv,
	signal: AbortSignal,
) => Promise<{ stdout: string; stderr: string }>;

export interface AdoOptions {
	env?: NodeJS.ProcessEnv;
	fetch?: Fetch;
	exec?: AdoExec;
}

const ORG_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/;
const PROJECT_NAME = /^[^/\\?#:\u0000-\u001f]{1,64}$/;

export function adoOrganization(input: string): string | undefined {
	const text = input.trim().replace(/\/+$/, "");
	if (!text) return undefined;
	if (!/^[a-z]+:\/\//i.test(text)) {
		if (!ORG_NAME.test(text)) return undefined;
		return `https://dev.azure.com/${text}`;
	}
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return undefined;
	}
	if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return undefined;
	const host = url.hostname.toLowerCase();
	if (host === "dev.azure.com") {
		const [name, extra] = url.pathname.split("/").filter(Boolean);
		if (!name || extra || !ORG_NAME.test(name)) return undefined;
		return `https://dev.azure.com/${name}`;
	}
	if (ORG_NAME.test(host.slice(0, host.length - ".visualstudio.com".length)) && host.endsWith(".visualstudio.com")) {
		if (url.pathname !== "" && url.pathname !== "/") return undefined;
		return `https://${host}`;
	}
	return undefined;
}

export function adoProjects(input: string): string[] | undefined {
	const names = [
		...new Set(
			input
				.split(/[\n,]/)
				.map((name) => name.trim())
				.filter(Boolean),
		),
	];
	if (names.length === 0 || names.length > 20 || names.some((name) => !PROJECT_NAME.test(name))) return undefined;
	return names;
}

function defaultExec(
	file: string,
	args: string[],
	env: NodeJS.ProcessEnv,
	signal: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
	return new Promise((resolve, reject) => {
		execFile(file, args, { env, signal, timeout: 30_000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
			if (!error) {
				resolve({ stdout, stderr });
				return;
			}
			const failed = new Error("az failed") as NodeJS.ErrnoException & { stderr?: string };
			failed.code = (error as NodeJS.ErrnoException).code;
			failed.stderr = stderr;
			reject(failed);
		});
	});
}

function azFailure(error: unknown): Refusal {
	if (!error || typeof error !== "object") return AZ_SIGNED_OUT;
	if ((error as NodeJS.ErrnoException).code === "ENOENT") return AZ_MISSING;
	const stderr = String((error as { stderr?: string }).stderr ?? "");
	if (/az login|not logged in|AADSTS|refresh token|please run/i.test(stderr)) return AZ_SIGNED_OUT;
	return { ok: false, reason: "Azure sign-in could not be checked. Run az login in a terminal.", signIn: "ado" };
}

function savedOrganization(value: string | undefined): string | undefined {
	return typeof value === "string" ? adoOrganization(value) : undefined;
}

function targetUrl(base: string, path: string): URL | undefined {
	if (!path.startsWith("/") || path.startsWith("//") || path.length > PATH_MAX) return undefined;
	const pathname = path.split("?")[0]!;
	if (
		pathname.includes("\\") ||
		/[\u0000-\u0020#]/.test(pathname) ||
		pathname.includes("://") ||
		/%(?:2e|2f|5c)/i.test(pathname)
	)
		return undefined;
	if (pathname.split("/").includes("..")) return undefined;
	let url: URL;
	let organization: URL;
	try {
		url = new URL(base + path);
		organization = new URL(base);
	} catch {
		return undefined;
	}
	if (url.origin !== organization.origin) return undefined;
	const root = organization.pathname.replace(/\/$/, "");
	if (root && url.pathname !== root && !url.pathname.startsWith(`${root}/`)) return undefined;
	try {
		if (decodeURIComponent(url.pathname).split("/").includes("..")) return undefined;
	} catch {
		return undefined;
	}
	return url;
}

function fixedStatus(status: number): Refusal {
	if (status === 403) return { ok: false, reason: "Azure DevOps says you may not do that." };
	if (status === 404) return { ok: false, reason: "Azure DevOps found nothing there." };
	if (status >= 300 && status < 400)
		return { ok: false, reason: "Azure DevOps redirected the request. It was not followed." };
	return { ok: false, reason: `Azure DevOps answered ${status}.` };
}

export function adoStatus(env?: NodeJS.ProcessEnv, exec: AdoExec = defaultExec): Promise<CliStatus> {
	return exec(
		"az",
		["account", "show", "--query", "user.name", "-o", "tsv"],
		env ?? process.env,
		AbortSignal.timeout(30_000),
	)
		.then(({ stdout }) => {
			const account = stdout.trim();
			return account ? { ok: true as const, account } : { ok: true as const, account: null };
		})
		.catch((error: unknown) => azFailure(error));
}

export function openAdo(connection: () => AdoConnection | undefined, options: AdoOptions = {}): AdoClient {
	const env = options.env ?? process.env;
	const exec = options.exec ?? defaultExec;
	const fetchImpl = options.fetch ?? fetch;
	let cached: { token: string; expires: number } | undefined;

	const accessToken = async (signal: AbortSignal): Promise<Outcome<{ token: string }>> => {
		if (cached && cached.expires > Date.now() + TOKEN_SKEW_MS) return { ok: true, token: cached.token };
		let stdout: string;
		try {
			({ stdout } = await exec(
				"az",
				["account", "get-access-token", "--resource", RESOURCE, "-o", "json"],
				env,
				signal,
			));
		} catch (error) {
			cached = undefined;
			return azFailure(error);
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(stdout);
		} catch {
			cached = undefined;
			return AZ_SIGNED_OUT;
		}
		if (!parsed || typeof parsed !== "object") {
			cached = undefined;
			return AZ_SIGNED_OUT;
		}
		const tokenValue = (parsed as { accessToken?: unknown }).accessToken;
		if (typeof tokenValue !== "string" || !tokenValue) {
			cached = undefined;
			return AZ_SIGNED_OUT;
		}
		const { expires_on: seconds, expiresOn: date } = parsed as { expires_on?: unknown; expiresOn?: unknown };
		if (
			(seconds !== undefined && typeof seconds !== "string" && typeof seconds !== "number") ||
			(date !== undefined && typeof date !== "string")
		)
			return AZ_SIGNED_OUT;
		const unix = Number(seconds);
		const expires = Number.isFinite(unix) && unix > 0 ? unix * 1000 : Date.parse(date ?? "");
		cached = { token: tokenValue, expires: Number.isNaN(expires) ? Date.now() + 5 * 60_000 : expires };
		return { ok: true, token: tokenValue };
	};

	const denied = (result: Outcome<{ json: unknown }>) =>
		!result.ok && result.signIn === "ado" && result.reason === AZ_SIGNED_OUT.reason;

	return {
		organization: () => savedOrganization(connection()?.organization),
		projects: () => connection()?.projects ?? [],
		async request(path, init) {
			try {
				const current = connection();
				if (!current?.organization) return ADO_NOT_CONFIGURED;
				const base = savedOrganization(current.organization);
				if (!base) return BAD_SAVED;
				const url = targetUrl(base, path);
				if (!url) return BAD_PATH;
				const selected = JSON.stringify(current);
				const stillSelected = () => JSON.stringify(connection()) === selected;
				const signal = init?.signal ?? AbortSignal.timeout(TIMEOUT_MS);
				let token = await accessToken(signal);
				if (!token.ok) return token;
				const send = async (bearer: string): Promise<Outcome<{ json: unknown }>> => {
					if (!stillSelected() || signal.aborted) return INTERRUPTED;
					let headers: Headers;
					let body: string | undefined;
					try {
						headers = new Headers(init?.headers);
						headers.set("Accept", "application/json");
						headers.set("Authorization", `Bearer ${bearer}`);
						if (init?.body !== undefined) {
							body = JSON.stringify(init.body);
							if (!headers.has("Content-Type")) {
								headers.set(
									"Content-Type",
									Array.isArray(init.body) ? "application/json-patch+json" : "application/json",
								);
							}
						}
					} catch {
						return UNSENDABLE;
					}
					let response: Response;
					let text: string;
					try {
						response = await fetchImpl(url, {
							method: init?.method ?? "GET",
							headers,
							body,
							redirect: "manual",
							signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
						});
						if (!response.ok) {
							void response.body?.cancel().catch(() => {});
							return response.status === 401 ? AZ_SIGNED_OUT : fixedStatus(response.status);
						}
						text = await response.text();
					} catch {
						return INTERRUPTED;
					}
					if (!stillSelected() || signal.aborted) return INTERRUPTED;
					try {
						return { ok: true, json: text ? JSON.parse(text) : null };
					} catch {
						return UNUSABLE;
					}
				};
				let result = await send(token.token);
				if (denied(result)) {
					cached = undefined;
					token = await accessToken(signal);
					if (!token.ok) return token;
					result = await send(token.token);
					if (denied(result)) cached = undefined;
				}
				return result;
			} catch {
				return UNSENDABLE;
			}
		},
	};
}
