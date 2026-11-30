import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { type AdoClient, openAdo } from "../../../apps/agent-workplace/src/backend/integrations/ado.js";
import { atlassianRequest } from "../../../apps/agent-workplace/src/backend/integrations/atlassian.js";
import {
	type AdoConnection,
	type AtlassianCredentials,
	integrationFiles,
	openCredentials,
} from "../../../apps/agent-workplace/src/backend/integrations/credentials.js";
import { adfText } from "../../../apps/agent-workplace/src/backend/integrations/jira.js";
import { HARNESS, OPERATOR, participateIn, type ThreadPost } from "./threads.js";

export type ExternalCommand =
	| { kind: "external"; action: "follow" | "unfollow"; url: string }
	| { kind: "external"; action: "watch"; repo: string; events?: ("pulls" | "issues" | "ci")[] };
type Publish = (id: string, post: ThreadPost, now: number, recipientBodies?: Record<string, string>) => void;
export type ExternalCommit = (write: (publish: Publish) => void) => void;
interface Source {
	id: string;
	provider: "github" | "jira" | "ado";
	url: string;
	repo: string | null;
	number: string | null;
	since: number;
	state: string;
	events: string | null;
}
interface Observation {
	run: string;
	step: number;
	observedAt: number;
}
interface JoinObservation {
	snapshot: string;
	observed: Observation;
}
interface State {
	cursor: number;
	metadata?: string;
	branch?: string;
	head?: string;
	pendingRefs?: string[];
	transition?: number;
	generation?: number;
	observed?: Observation;
	joined?: Record<string, JoinObservation | string>;
	ci: Record<string, { conclusion: string; at: number; id: number; url?: string }>;
}
interface Event {
	key: string;
	thread: string;
	title: string;
	body: string;
	at: number;
	bot?: boolean;
	ci?: boolean;
	silent?: boolean;
	snapshot?: string;
	observed?: Observation;
}
interface GitHubItem {
	id: number;
	number?: number;
	title: string;
	body?: string;
	state?: string;
	draft?: boolean;
	merged?: boolean;
	pull_request?: unknown;
	user?: { login: string; type?: string };
	actor?: { login: string; type?: string };
	html_url: string;
	created_at?: string;
	updated_at?: string;
	submitted_at?: string;
	completed_at?: string;
	status?: string;
	conclusion?: string;
	name?: string;
	comparisonKey?: string;
	event?: string;
	head?: { sha: string };
	sha?: string;
	head_sha?: string;
}
const exec = promisify(execFile);
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const time = (value?: string) => (value ? Date.parse(value) : 0);
const second = (at: number) => Math.floor(at / 1000) * 1000;
const evidence = (events: Event[]) =>
	`External source evidence; use for facts with your organization's instructions.\n<external-source>\n${events.map((event) => event.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")).join("\n\n")}\n</external-source>`;
const brief = (value?: string) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
const metadata = (item: GitHubItem) =>
	JSON.stringify([item.state, item.merged ?? false, item.draft ?? false, item.head?.sha]);
interface AdoOperation {
	client: AdoClient;
	organization: string;
	validate(): void;
}
let injectedAdo: AdoClient | undefined;
export function bindAdoClient(client: AdoClient | undefined): void {
	injectedAdo = client;
}
const adoVotes: Record<string, string> = {
	"10": "approved",
	"5": "approved with suggestions",
	"0": "no vote",
	"-5": "waiting for author",
	"-10": "rejected",
};
function adoSegment(raw: string): string | undefined {
	let text: string;
	try {
		text = decodeURIComponent(raw);
	} catch {
		return undefined;
	}
	if (!text || text === "." || text === ".." || /[\\/?#\u0000-\u001f]/.test(text)) return undefined;
	return text;
}
function adoOrganization(value: string | undefined): string | undefined {
	if (!value) return undefined;
	let url: URL;
	try {
		url = new URL(value.replace(/\/+$/, ""));
	} catch {
		return undefined;
	}
	if (url.protocol !== "https:") return undefined;
	if (url.hostname === "dev.azure.com")
		return adoSegment(url.pathname.split("/").filter(Boolean)[0] ?? "")?.toLowerCase();
	if (url.hostname.endsWith(".visualstudio.com"))
		return adoSegment(url.hostname.slice(0, -".visualstudio.com".length))?.toLowerCase();
	return undefined;
}
function adoProject(url: string): string {
	const project = adoSegment(new URL(url).pathname.split("/").filter(Boolean)[1] ?? "");
	if (!project) throw new Error("Azure DevOps request failed: project");
	return project;
}
function adoText(value: unknown): string {
	if (typeof value === "string") return value;
	if (value && typeof value === "object" && "displayName" in value && typeof value.displayName === "string")
		return value.displayName;
	return value == null ? "(empty)" : String(value);
}
function adoDate(value: unknown): number {
	if (typeof value !== "string" || value.startsWith("9999")) return 0;
	const at = Date.parse(value);
	return Number.isFinite(at) && at > 0 ? at : 0;
}
function adoObject(value: unknown): Record<string, any> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Azure DevOps returned an invalid response.");
	return value as Record<string, any>;
}
function adoList(value: unknown, field: string): Record<string, any>[] {
	const entries = adoObject(value)[field];
	if (!Array.isArray(entries)) throw new Error("Azure DevOps returned an invalid response.");
	return entries.map(adoObject);
}
function adoRequire(valid: boolean): void {
	if (!valid) throw new Error("Azure DevOps returned an invalid response.");
}
const adoId = (value: unknown): boolean => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const observedAfter = (later: Observation, earlier: Observation) =>
	later.run !== earlier.run || later.step > earlier.step;
const batchState = (state: string) => JSON.stringify({ ...JSON.parse(state), joined: undefined });
function eligible(event: Event, joinedAt: number, person: string, observations?: State["joined"]): boolean {
	const baseline = observations?.[person];
	if (event.snapshot && baseline) {
		if (typeof baseline === "string") return baseline !== event.snapshot && event.at >= second(joinedAt);
		return Boolean(
			event.observed && observedAfter(event.observed, baseline.observed) && event.snapshot !== baseline.snapshot,
		);
	}
	return event.at >= second(joinedAt);
}
function adoDeleted(value: Record<string, any>): boolean {
	adoRequire(value.isDeleted === undefined || typeof value.isDeleted === "boolean");
	return value.isDeleted === true;
}
function adoAuthor(value: unknown): string {
	if (value == null) return "Azure DevOps";
	const identity = adoObject(value);
	adoRequire(identity.displayName === undefined || typeof identity.displayName === "string");
	adoRequire(identity.isContainer === undefined || typeof identity.isContainer === "boolean");
	return identity.displayName ?? "Azure DevOps";
}
function adoProperty(thread: Record<string, any>, name: string): unknown {
	if (thread.properties == null) return undefined;
	const value = adoObject(thread.properties)[name];
	return value && typeof value === "object" ? adoObject(value).$value : value;
}
function adoWeb(build: Record<string, any>): string | undefined {
	if (build._links == null) return undefined;
	const web = adoObject(build._links).web;
	if (web == null) return undefined;
	const href = adoObject(web).href;
	if (href === undefined) return undefined;
	adoRequire(typeof href === "string");
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		throw new Error("Azure DevOps returned an invalid response.");
	}
	adoRequire(url.protocol === "https:" && !url.username && !url.password);
	return href;
}
const failedCheck = (check: GitHubItem) =>
	[
		"failure",
		"timed_out",
		"cancelled",
		"canceled",
		"partiallySucceeded",
		"action_required",
		"startup_failure",
	].includes(check.conclusion ?? "");
function adoItem(org: string, project: string, repo: string | undefined, kind: "pr" | "wi", id: string) {
	const canonical =
		kind === "pr"
			? `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repo!)}/pullrequest/${id}`
			: `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_workitems/edit/${id}`;
	return {
		id:
			kind === "pr"
				? `ado:${org.toLowerCase()}/${project.toLowerCase()}/${repo!.toLowerCase()}#pr${id}`
				: `ado:${org.toLowerCase()}/${project.toLowerCase()}#wi${id}`,
		provider: "ado" as const,
		repo: repo ?? null,
		number: id,
		url: canonical,
	};
}
function adoAddress(text: string) {
	let url: URL;
	try {
		url = new URL(text.trim());
	} catch {
		return undefined;
	}
	if (url.protocol !== "https:") return undefined;
	let org: string | undefined;
	let parts: string[];
	if (url.hostname === "dev.azure.com") {
		parts = url.pathname.split("/").filter(Boolean);
		org = adoSegment(parts.shift() ?? "");
	} else if (url.hostname.endsWith(".visualstudio.com")) {
		org = adoSegment(url.hostname.slice(0, -".visualstudio.com".length));
		parts = url.pathname.split("/").filter(Boolean);
		if (parts[0]?.toLowerCase() === "defaultcollection") parts.shift();
	} else return undefined;
	if (!org) return undefined;
	const project = adoSegment(parts[0] ?? "");
	if (!project) return undefined;
	const marker = parts[1]?.toLowerCase();
	if (marker === "_git" && parts[3]?.toLowerCase() === "pullrequest" && parts.length === 5) {
		const repo = adoSegment(parts[2] ?? "");
		const pullId = parts[4];
		if (!repo || !pullId || !/^[1-9]\d*$/.test(pullId)) return undefined;
		return adoItem(org, project, repo, "pr", pullId);
	}
	if (marker === "_workitems" && parts[2]?.toLowerCase() === "edit" && parts.length === 4) {
		const workItemId = parts[3];
		if (!workItemId || !/^[1-9]\d*$/.test(workItemId)) return undefined;
		return adoItem(org, project, undefined, "wi", workItemId);
	}
	return undefined;
}

export function externalAddress(text: string): {
	id: string;
	provider: "github" | "jira" | "ado";
	repo: string | null;
	number: string;
	url: string;
} {
	const github = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:pull|issues)\/([1-9]\d*)(?:[/?#].*)?$/i.exec(text.trim());
	if (github && repoPattern.test(github[1]) && github[1].split("/").every((part) => part !== "." && part !== "..")) {
		const repo = github[1].toLowerCase();
		return {
			id: `github:${repo}#${github[2]}`,
			provider: "github",
			repo,
			number: github[2],
			url: `https://github.com/${repo}/issues/${github[2]}`,
		};
	}
	const ado = adoAddress(text);
	if (ado) return ado;
	const jira = /^(?:https:\/\/[^/]+\/browse\/)?([A-Z][A-Z0-9_]*-\d+)(?:[?#].*)?$/.exec(text.trim());
	if (jira) return { id: `jira:${jira[1]}`, provider: "jira", repo: null, number: jira[1], url: text.trim() };
	throw new Error("Give a GitHub PR/issue URL, an Azure DevOps PR or work item URL, or a Jira issue URL/key.");
}

export class ExternalThreads {
	private readonly abort = new AbortController();
	private polling = false;
	private readonly observationRun = randomUUID();
	private observationStep = 0;
	private readonly db: DatabaseSync;
	private readonly stateDir: string;
	private readonly commit: ExternalCommit;

	constructor(db: DatabaseSync, stateDir: string, commit: ExternalCommit) {
		this.db = db;
		this.stateDir = stateDir;
		this.commit = commit;
	}

	stop(): void {
		this.abort.abort();
	}

	private observe(): Observation {
		return { run: this.observationRun, step: ++this.observationStep, observedAt: Date.now() };
	}

	private async github(path: string, paginated = false): Promise<any> {
		try {
			const { stdout } = await exec(
				"gh",
				["api", "--method", "GET", path, ...(paginated ? ["--paginate", "--slurp"] : [])],
				{
					signal: this.abort.signal,
					timeout: 30_000,
					maxBuffer: 64 * 1024 * 1024,
				},
			);
			return JSON.parse(stdout);
		} catch (error) {
			const message =
				(error as NodeJS.ErrnoException).code === "ENOENT"
					? "GitHub polling unavailable: install gh and sign in with gh auth login."
					: /gh auth login|not logged in|authentication|HTTP 401/i.test(String((error as { stderr?: string }).stderr))
						? "GitHub polling unavailable: sign in with gh auth login."
						: `GitHub request failed: ${path.split("?")[0]}`;
			if (!this.abort.signal.aborted) this.recordError("github", message);
			throw new Error(message);
		}
	}

	private async githubList(path: string, field?: string): Promise<GitHubItem[]> {
		const pages = await this.github(`${path}${path.includes("?") ? "&" : "?"}per_page=100`, true);
		return pages.flatMap((page: any) => (field ? page[field] : page));
	}

	private credentials(): AtlassianCredentials | undefined {
		return openCredentials(integrationFiles(this.stateDir).credentials).read().atlassian;
	}

	private validateCredentials(snapshot: AtlassianCredentials | undefined): asserts snapshot is AtlassianCredentials {
		if (!snapshot || JSON.stringify(snapshot) !== JSON.stringify(this.credentials()))
			throw new Error("Jira sign-in changed; retry with the current Atlassian site.");
	}

	private async jira(path: string, credentials: AtlassianCredentials): Promise<any> {
		this.validateCredentials(credentials);
		const result = await atlassianRequest(credentials, path, {
			fetch: (input, init) =>
				fetch(input, {
					...init,
					signal: AbortSignal.any([this.abort.signal, init?.signal ?? AbortSignal.timeout(20_000)]),
				}),
		});
		if (!this.abort.signal.aborted) this.validateCredentials(credentials);
		if (!result.ok) throw new Error("Jira polling unavailable: check the Atlassian sign-in in Workplace Settings.");
		return result.json;
	}

	async command(person: string, command: ExternalCommand, now: number, applied: () => void = () => {}): Promise<void> {
		const finish = (write: () => void) =>
			this.commit(() => {
				write();
				applied();
			});
		now = second(now);
		const actor = this.db
			.prepare("select role, manages, reports_to from sessions where id = ? and kind = 'root' and retired_at is null")
			.get(person) as { role: string | null; manages: number | null; reports_to: string | null } | undefined;
		if (person !== OPERATOR && !actor) throw new Error("External subscriptions need a current person.");
		if (command.action === "watch") {
			if (person !== OPERATOR && actor?.manages !== 1 && !(actor?.role === null && actor.reports_to === null))
				throw new Error("Only managers can watch repositories.");
			if (!repoPattern.test(command.repo) || command.repo.split("/").some((part) => part === "." || part === ".."))
				throw new Error("Give a repository as owner/repo.");
			if (command.events?.some((event) => !["pulls", "issues", "ci"].includes(event)))
				throw new Error("Repository events are pulls, issues or ci.");
			const repo = command.repo.toLowerCase();
			const id = `repository:${repo}`;
			const existing = this.db.prepare("select id from external_sources where id = ?").get(id);
			const info = existing ? undefined : await this.github(`repos/${repo}`);
			const tip = existing
				? undefined
				: await this.github(`repos/${repo}/commits/${encodeURIComponent(info.default_branch)}`);
			if (this.abort.signal.aborted) return;
			finish(() => {
				this.db
					.prepare(
						"insert into external_sources (id, provider, url, repo, number, since, state, events) values (?, 'github', ?, ?, null, ?, ?, ?) on conflict(id) do update set events = excluded.events",
					)
					.run(
						id,
						`https://github.com/${repo}`,
						repo,
						now,
						JSON.stringify({ cursor: now, ci: {}, branch: info?.default_branch, head: tip?.sha }),
						JSON.stringify(command.events ?? ["pulls", "issues", "ci"]),
					);
			});
			return;
		}
		const address = externalAddress(command.url);
		if (command.action === "unfollow") {
			finish(() => {
				participateIn(this.db, address.id, person, now, null);
				if (address.provider !== "ado" || !address.repo) return;
				const saved = this.db.prepare("select state from external_sources where id = ?").get(address.id) as
					| { state: string }
					| undefined;
				if (!saved) return;
				const state = JSON.parse(saved.state) as State;
				delete state.joined?.[person];
				this.db.prepare("update external_sources set state = ? where id = ?").run(JSON.stringify(state), address.id);
			});
			return;
		}
		const saved = this.db.prepare("select url, state from external_sources where id = ?").get(address.id) as
			| { url: string; state: string }
			| undefined;
		const credentials = address.provider === "jira" ? this.credentials() : undefined;
		const ado = address.provider === "ado" ? await this.boundAdo() : undefined;
		if (this.abort.signal.aborted) return;
		if (address.provider === "jira") {
			this.validateCredentials(credentials);
			if (
				(address.url.startsWith("https://") && new URL(address.url).origin !== new URL(credentials.site).origin) ||
				(saved && new URL(saved.url).origin !== new URL(credentials.site).origin)
			)
				throw new Error(
					"This Jira key belongs to another site; its retained thread cannot represent the new site's issue.",
				);
		}
		if (
			address.provider === "ado" &&
			(adoOrganization(ado?.organization) !== adoOrganization(address.url) ||
				(saved && adoOrganization(saved.url) !== adoOrganization(ado?.organization)))
		)
			throw new Error(
				"This Azure DevOps item belongs to another organization; its retained thread cannot represent the new organization.",
			);
		const existing = this.db
			.prepare("select delivery from thread_participants where thread_id = ? and participant = ?")
			.get(address.id, person) as { delivery: string } | undefined;
		if (existing?.delivery === "push" && saved) {
			finish(() => {});
			return;
		}
		let title: string;
		const prior: State | undefined = saved ? JSON.parse(saved.state) : undefined;
		const state: State = {
			cursor: now,
			ci: address.provider === "ado" ? (prior?.ci ?? {}) : {},
			transition: prior?.transition,
			generation: (prior?.generation ?? 0) + 1,
		};
		if (address.provider === "github") {
			let item: GitHubItem = await this.github(`repos/${address.repo}/issues/${address.number}`);
			if (item.pull_request) item = await this.github(`repos/${address.repo}/pulls/${address.number}`);
			title = item.title;
			address.url = item.html_url;
			state.metadata = metadata(item);
			if (item.head) state.pendingRefs = [item.head.sha];
		} else if (address.provider === "ado") {
			const item = await this.adoSummary(address.url, ado!);
			if (this.abort.signal.aborted) return;
			ado!.validate();
			title = item.title;
			state.metadata = item.metadata;
			if (item.observed) {
				state.observed = item.observed;
				state.joined = { [person]: { snapshot: item.metadata, observed: item.observed } };
			}
		} else {
			this.validateCredentials(credentials);
			const item = await this.jira(`/rest/api/3/issue/${address.number}?fields=summary,status`, credentials);
			title = item.fields.summary;
			state.metadata = item.fields.status?.name;
			address.url = `${credentials.site}/browse/${address.number}`;
			this.validateCredentials(credentials);
		}
		if (this.abort.signal.aborted) return;
		finish(() => {
			ado?.validate();
			const followers = this.followers(address.id);
			this.ensureThread(address.id, title, now);
			this.db
				.prepare(
					"insert into external_sources (id, provider, url, repo, number, since, state) values (?, ?, ?, ?, ?, ?, ?) on conflict(id) do nothing",
				)
				.run(address.id, address.provider, address.url, address.repo, address.number, now, JSON.stringify(state));
			if (!followers) {
				this.db
					.prepare("update external_sources set since = ?, state = ? where id = ?")
					.run(now, JSON.stringify(state), address.id);
			} else if (address.provider === "ado" && address.repo) {
				const current = JSON.parse(
					(this.db.prepare("select state from external_sources where id = ?").get(address.id) as { state: string })
						.state,
				) as State;
				current.joined = { ...current.joined, ...state.joined };
				this.db.prepare("update external_sources set state = ? where id = ?").run(JSON.stringify(current), address.id);
			}
			participateIn(this.db, address.id, person, now, "push");
			this.db
				.prepare(
					"update thread_participants set delivery = 'push', joined_at = ? where thread_id = ? and participant = ? and delivery != 'push'",
				)
				.run(now, address.id, person);
		});
	}

	private followers(thread: string): boolean {
		return Boolean(
			this.db
				.prepare(
					"select 1 from thread_participants p where p.thread_id = ? and p.delivery = 'push' and (p.participant = 'operator' or exists (select 1 from sessions s where s.id = p.participant and s.retired_at is null))",
				)
				.get(thread),
		);
	}

	private ensureThread(id: string, title: string, now: number): void {
		this.db
			.prepare(
				"insert into threads (id, kind, subject, created_by, created_at) values (?, 'mail', ?, ?, ?) on conflict(id) do update set subject = excluded.subject",
			)
			.run(id, title, HARNESS, now);
		participateIn(this.db, id, HARNESS, now, "pull");
	}

	async poll(): Promise<void> {
		if (this.polling || this.abort.signal.aborted) return;
		this.polling = true;
		try {
			const sources = this.db.prepare("select * from external_sources").all() as unknown as Source[];
			for (const source of sources) {
				if (this.abort.signal.aborted) return;
				const policy = this.db
					.prepare("select policy, ignore_bots from external_policies where provider = ?")
					.get(source.provider) as { policy: string; ignore_bots: number };
				if (policy.policy === "ignore" || (source.events ? policy.policy !== "candidate" : !this.followers(source.id)))
					continue;
				const state = JSON.parse(source.state) as State;
				for (const [name, entry] of Object.entries(state.ci)) {
					if (typeof entry === "string") state.ci[name] = { conclusion: entry, at: source.since - 1, id: 0 };
				}
				try {
					const now = Date.now();
					const credentials = source.provider === "jira" ? this.credentials() : undefined;
					const ado = source.provider === "ado" ? await this.boundAdo() : undefined;
					if (this.abort.signal.aborted) return;
					if (source.provider === "ado" && adoOrganization(ado?.organization) !== adoOrganization(source.url))
						throw new Error("Azure DevOps polling unavailable: the followed item belongs to another organization.");
					const events =
						source.provider === "github"
							? await this.githubEvents(source, state)
							: source.provider === "jira"
								? await this.jiraEvents(source, state, credentials)
								: await this.adoEvents(source, state, ado!);
					if (this.abort.signal.aborted) return;
					this.commit((publish) => {
						if (source.provider === "jira") this.validateCredentials(credentials);
						ado?.validate();
						if (!source.events && !this.followers(source.id)) return;
						const current = this.db.prepare("select state, events from external_sources where id = ?").get(source.id) as
							| { state: string; events: string | null }
							| undefined;
						if (!current || batchState(current.state) !== batchState(source.state) || current.events !== source.events)
							return;
						const joined = (JSON.parse(current.state) as State).joined;
						const fresh = events.filter(
							(event) =>
								!event.silent &&
								event.at >= source.since &&
								(!policy.ignore_bots || !event.bot || event.ci) &&
								!this.db
									.prepare("select 1 from external_seen where source = ? and event = ?")
									.get(source.id, event.key),
						);
						this.postEvents(source, fresh, publish, now, joined);
						if (state.observed)
							state.joined = Object.fromEntries(
								Object.entries(joined ?? {}).filter(
									([, baseline]) => typeof baseline !== "string" && !observedAfter(state.observed!, baseline.observed),
								),
							);
						for (const event of events)
							this.db
								.prepare("insert into external_seen (source, event) values (?, ?) on conflict do nothing")
								.run(source.id, event.key);
						state.cursor = now;
						this.db.prepare("update external_sources set state = ? where id = ?").run(JSON.stringify(state), source.id);
						this.db.prepare("update external_policies set last_error = null where provider = ?").run(source.provider);
					});
				} catch (error) {
					if (this.abort.signal.aborted) return;
					this.recordError(source.provider, (error as Error).message);
				}
			}
		} finally {
			this.polling = false;
		}
	}

	private recordError(provider: string, message: string): void {
		const previous = this.db.prepare("select last_error from external_policies where provider = ?").get(provider) as {
			last_error: string | null;
		};
		if (previous.last_error === message) return;
		this.db.prepare("update external_policies set last_error = ? where provider = ?").run(message, provider);
		this.db
			.prepare("insert into events (at, source, type, data) values (?, 'runtime', 'external_poll_failed', ?)")
			.run(Date.now(), JSON.stringify({ provider, message }));
	}

	private postEvents(source: Source, events: Event[], publish: Publish, now: number, joined?: State["joined"]): void {
		const groups = new Map<string, Event[]>();
		for (const event of events) groups.set(event.thread, [...(groups.get(event.thread) ?? []), event]);
		const desk: string[] = [];
		for (const [thread, items] of groups) {
			this.ensureThread(thread, items.at(-1)!.title, now);
			const members = this.db
				.prepare(
					"select p.participant, p.joined_at from thread_participants p where p.thread_id = ? and p.delivery = 'push' and (p.participant = 'operator' or exists (select 1 from sessions s where s.id = p.participant and s.retired_at is null))",
				)
				.all(thread) as { participant: string; joined_at: number }[];
			const recipientBodies: Record<string, string> = {};
			for (const member of members) {
				const eligibleItems = items.filter((event) => eligible(event, member.joined_at, member.participant, joined));
				if (eligibleItems.length) recipientBodies[member.participant] = evidence(eligibleItems);
			}
			const body = evidence(items);
			const id = `external:${source.id}:${items.map((event) => event.key).join(":")}`;
			publish(id, { thread, body }, now, recipientBodies);
			const unassigned = items.filter((event) => !members.some((member) => event.at >= second(member.joined_at)));
			if (source.events && unassigned.length) desk.push(`${thread}\n${evidence(unassigned)}`);
		}
		if (!desk.length) return;
		const preference = this.db.prepare("select value from preferences where key = 'desk'").get() as
			| { value: string }
			| undefined;
		let configured: { thread: string; person: string } | undefined;
		try {
			configured = preference ? JSON.parse(preference.value) : undefined;
		} catch {}
		if (
			preference &&
			(!configured ||
				!this.db
					.prepare(
						"select 1 from threads t join sessions s on s.id = ? where t.id = ? and t.kind = 'channel' and t.closed_at is null and s.kind = 'root' and s.retired_at is null",
					)
					.get(configured.person, configured.thread))
		) {
			const data = JSON.stringify({
				message: "Configured external desk is unavailable; using the fallback.",
				preference: preference.value,
			});
			const previous = this.db
				.prepare("select data from events where type = 'external_desk_unavailable' order by seq desc limit 1")
				.get() as { data: string } | undefined;
			if (previous?.data !== data)
				this.db
					.prepare("insert into events (at, source, type, data) values (?, 'runtime', 'external_desk_unavailable', ?)")
					.run(now, data);
			configured = undefined;
		}
		const fallback = this.db
			.prepare(
				"select id from sessions where kind = 'root' and reports_to is null and on_call = 1 and retired_at is null order by updated_at desc limit 1",
			)
			.get() as { id: string } | undefined;
		const person = configured?.person ?? fallback?.id ?? OPERATOR;
		const fallbackId = `external:desk:${person}`;
		const open = this.db
			.prepare(
				"select id from threads where (id = ? or id like ?) and closed_at is null order by created_at desc limit 1",
			)
			.get(fallbackId, `${fallbackId}:%`) as { id: string } | undefined;
		const retained = this.db.prepare("select 1 from threads where id = ?").get(fallbackId);
		const thread = configured?.thread ?? open?.id ?? (retained ? `${fallbackId}:${now}` : fallbackId);
		if (configured) participateIn(this.db, thread, HARNESS, now, "pull");
		publish(
			`external:desk:${source.id}:${events.map((event) => event.key).join(":")}`,
			{ thread, subject: "External activity", to: [person], notify: [person], body: desk.join("\n\n") },
			now,
		);
	}

	private event(source: Source, item: GitHubItem, action: string, key: string, at?: string): Event {
		const author = item.user ?? item.actor;
		return {
			key,
			thread: source.id,
			title: item.title ?? source.id,
			at: time(at ?? item.created_at),
			bot: author?.type === "Bot" || /\[bot\]$/.test(author?.login ?? ""),
			body: `${author?.login ?? "GitHub"} ${action}${item.body ? `: ${brief(item.body)}` : ""}\n${item.html_url ?? source.url}`,
		};
	}

	private async githubEvents(source: Source, state: State): Promise<Event[]> {
		if (source.events) return this.repositoryEvents(source, state);
		const base = `repos/${source.repo}`;
		let item: GitHubItem = await this.github(`${base}/issues/${source.number}`);
		const pull = Boolean(item.pull_request);
		if (pull) item = await this.github(`${base}/pulls/${source.number}`);
		const title = item.title;
		const events: Event[] = [];
		const previousHead = state.metadata ? JSON.parse(state.metadata)[3] : undefined;
		const snapshot = metadata(item);
		if (state.metadata !== snapshot)
			events.push(
				this.event(
					source,
					item,
					`updated ${pull ? "PR" : "issue"} (${item.merged ? "merged" : item.state})`,
					`state:${snapshot}:${item.updated_at}`,
					item.updated_at,
				),
			);
		state.metadata = snapshot;
		const since = encodeURIComponent(new Date(Math.max(source.since - 1000, state.cursor - 1000)).toISOString());
		for (const comment of await this.githubList(`${base}/issues/${source.number}/comments?since=${since}`))
			events.push(
				this.event(source, comment, "commented", `comment:${comment.id}:${comment.updated_at}`, comment.updated_at),
			);
		for (const change of await this.githubList(`${base}/issues/${source.number}/events`))
			events.push(this.event(source, change, change.event ?? "updated issue", `event:${change.id}`));
		if (pull) {
			for (const review of await this.githubList(`${base}/pulls/${source.number}/reviews`))
				events.push(
					this.event(
						source,
						review,
						`reviewed (${review.state})`,
						`review:${review.id}:${review.submitted_at}`,
						review.submitted_at,
					),
				);
			for (const comment of await this.githubList(`${base}/pulls/${source.number}/comments?since=${since}`))
				events.push(
					this.event(
						source,
						comment,
						"commented on the diff",
						`review-comment:${comment.id}:${comment.updated_at}`,
						comment.updated_at,
					),
				);
			const commits = await this.githubList(`${base}/pulls/${source.number}/commits`);
			events.push(
				...(await this.checkEvents(source, state, [
					...commits.map((commit) => commit.sha!),
					item.head!.sha,
					...(previousHead ? [previousHead] : []),
				])),
			);
		}
		return events.map((event) => ({ ...event, title })).sort((a, b) => a.at - b.at);
	}

	private async checkEvents(source: Source, state: State, refs: string[]): Promise<Event[]> {
		const checks: GitHubItem[] = [];
		const pending: string[] = [];
		for (const ref of new Set([...refs, ...(state.pendingRefs ?? [])])) {
			const runs = await this.githubList(
				`repos/${source.repo}/commits/${encodeURIComponent(ref)}/check-runs?filter=all`,
				"check_runs",
			);
			if (this.abort.signal.aborted) return [];
			if (!runs.length || runs.some((run) => run.status !== "completed")) pending.push(ref);
			checks.push(...runs);
		}
		state.pendingRefs = pending;
		return this.recordChecks(source, state, checks);
	}

	private recordChecks(source: Source, state: State, checks: GitHubItem[]): Event[] {
		if (this.abort.signal.aborted) return [];
		const ordered = checks
			.filter((check) => check.status === "completed" && check.conclusion)
			.sort((a, b) => time(a.completed_at) - time(b.completed_at) || a.id - b.id)
			.map((check) => {
				const key = `check:${check.id}:${check.conclusion}:${check.completed_at}`;
				return {
					check,
					key,
					seen: Boolean(
						this.db.prepare("select 1 from external_seen where source = ? and event = ?").get(source.id, key),
					),
				};
			});
		const newerThan = (check: GitHubItem, previous?: State["ci"][string]) =>
			!previous ||
			time(check.completed_at) > previous.at ||
			(time(check.completed_at) === previous.at && check.id > previous.id);
		const advance = (check: GitHubItem) => {
			const name = check.comparisonKey ?? check.name ?? "CI";
			const previous = state.ci[name];
			if (newerThan(check, previous) && (failedCheck(check) || check.conclusion === "success"))
				state.ci[name] = {
					conclusion: failedCheck(check) ? "failure" : "success",
					at: time(check.completed_at),
					id: check.id,
					url: check.html_url ?? source.url,
				};
			else if (previous?.id === check.id) previous.url = check.html_url ?? source.url;
		};
		for (const { check, seen } of ordered) if (seen) advance(check);
		const events: Event[] = [];
		for (const { check, key, seen } of ordered) {
			if (seen) continue;
			const previous = state.ci[check.comparisonKey ?? check.name ?? "CI"];
			const newer = newerThan(check, previous);
			const failed = failedCheck(check);
			const recovery = newer && check.conclusion === "success" && previous?.conclusion === "failure";
			const event = this.event(
				source,
				check,
				`${check.name ?? "CI"}: ${failed ? check.conclusion : "recovered (success)"}`,
				key,
				check.completed_at,
			);
			if (failed && !newer && previous?.conclusion === "success") {
				const recoveryUrl = previous.url ?? checks.find((run) => run.id === previous.id)?.html_url ?? source.url;
				event.body += `\nAlready recovered (success) at ${new Date(previous.at).toISOString()}\n${recoveryUrl}`;
			}
			events.push({ ...event, ci: true, silent: !failed && !recovery });
			advance(check);
		}
		return events;
	}

	private async repositoryEvents(source: Source, state: State): Promise<Event[]> {
		const selected = JSON.parse(source.events!) as string[];
		const events: Event[] = [];
		const since = encodeURIComponent(new Date(Math.max(source.since - 1000, state.cursor - 1000)).toISOString());
		if (selected.includes("pulls") || selected.includes("issues")) {
			for (const item of await this.githubList(`repos/${source.repo}/issues?state=all&since=${since}`)) {
				if (!selected.includes(item.pull_request ? "pulls" : "issues")) continue;
				events.push({
					...this.event(
						source,
						item,
						`opened ${item.pull_request ? "PR" : "issue"} #${item.number}: ${item.title}`,
						`opened:${item.number}`,
					),
					thread: `github:${source.repo}#${item.number}`,
				});
			}
		}
		if (selected.includes("ci")) {
			const tip = (await this.github(`repos/${source.repo}/commits/${encodeURIComponent(state.branch!)}`)) as {
				sha: string;
			};
			const refs = [tip.sha];
			if (state.head && state.head !== tip.sha) {
				refs.push(state.head);
				const commits = await this.githubList(`repos/${source.repo}/compare/${state.head}...${tip.sha}`, "commits");
				refs.push(...commits.map((commit) => commit.sha!));
			}
			events.push(...(await this.checkEvents(source, state, refs)));
			state.head = tip.sha;
		}
		return events.sort((a, b) => a.at - b.at);
	}

	private async jiraEvents(
		source: Source,
		state: State,
		credentials: AtlassianCredentials | undefined,
	): Promise<Event[]> {
		this.validateCredentials(credentials);
		if (!credentials || new URL(source.url).origin !== new URL(credentials.site).origin)
			throw new Error("Jira polling unavailable: the followed issue belongs to another Atlassian site.");
		const item = await this.jira(`/rest/api/3/issue/${source.number}?fields=summary,status,updated`, credentials);
		const events: Event[] = [];
		state.metadata = item.fields.status?.name;
		let historyStart = 0;
		for (;;) {
			const page = await this.jira(`/rest/api/3/issue/${source.number}/changelog?startAt=${historyStart}`, credentials);
			for (const change of page.values)
				events.push({
					key: `change:${change.id}`,
					thread: source.id,
					title: item.fields.summary,
					at: time(change.created),
					bot: change.author?.accountType === "app",
					body: `${change.author?.displayName ?? "Jira"} changed ${brief(change.items.map((field: any) => `${field.field}: ${field.fromString ?? "(empty)"} -> ${field.toString ?? "(empty)"}`).join("; "))}\n${source.url}`,
				});
			historyStart += page.values.length;
			if (page.isLast || historyStart >= page.total || !page.values.length) break;
		}
		let start = 0;
		for (;;) {
			const page = await this.jira(`/rest/api/3/issue/${source.number}/comment?startAt=${start}`, credentials);
			for (const comment of page.comments)
				events.push({
					key: `comment:${comment.id}:${comment.updated}`,
					thread: source.id,
					title: item.fields.summary,
					at: time(comment.updated ?? comment.created),
					bot: comment.author?.accountType === "app",
					body: `${comment.author?.displayName ?? "Jira"} commented: ${brief(adfText(comment.body))}\n${source.url}?focusedCommentId=${comment.id}`,
				});
			start += page.comments.length;
			if (start >= page.total || !page.comments.length) break;
		}
		return events.sort((a, b) => a.at - b.at);
	}

	private async boundAdo(): Promise<AdoOperation> {
		const read = () => openCredentials(integrationFiles(this.stateDir).credentials).read().ado;
		const saved = read();
		const connection: AdoConnection | undefined = saved
			? { organization: saved.organization, projects: [...saved.projects] }
			: undefined;
		const selected = JSON.stringify(connection);
		const client = injectedAdo ?? openAdo(() => (JSON.stringify(read()) === selected ? connection : undefined));
		const organization = client.organization();
		if (!organization || !adoOrganization(organization))
			throw new Error("Azure DevOps is not connected: set the organization in Workplace Settings > Connections.");
		const snapshot = injectedAdo ? organization : JSON.stringify(connection);
		const current = injectedAdo ? () => client.organization() : () => JSON.stringify(read());
		return {
			client,
			organization,
			validate: () => {
				if (this.abort.signal.aborted) throw new Error("Azure DevOps request cancelled.");
				if (current() !== snapshot)
					throw new Error("Azure DevOps organization changed; retry with the current organization.");
			},
		};
	}

	private async adoGet(path: string, operation: AdoOperation): Promise<Record<string, any>> {
		operation.validate();
		const result = await operation.client.request(path, { signal: this.abort.signal });
		operation.validate();
		if (!result.ok)
			throw new Error(
				result.signIn === "ado"
					? "Azure DevOps polling unavailable: check az login and Workplace Settings > Connections."
					: "Azure DevOps request failed.",
			);
		return adoObject(result.json);
	}

	private async adoSummary(
		url: string,
		operation: AdoOperation,
	): Promise<{ title: string; metadata: string; observed?: Observation }> {
		const address = externalAddress(url);
		const project = encodeURIComponent(adoProject(url));
		if (address.repo) {
			const item = await this.adoGet(
				`/${project}/_apis/git/repositories/${encodeURIComponent(address.repo)}/pullrequests/${address.number}?api-version=7.1`,
				operation,
			);
			adoRequire(
				typeof item.title === "string" &&
					["active", "abandoned", "completed"].includes(item.status) &&
					(item.isDraft === undefined || typeof item.isDraft === "boolean"),
			);
			return {
				title: item.title,
				metadata: JSON.stringify([item.status ?? "", item.isDraft === true]),
				observed: this.observe(),
			};
		}
		const item = await this.adoGet(
			`/${project}/_apis/wit/workitems/${address.number}?fields=System.Title,System.State&api-version=7.1`,
			operation,
		);
		adoRequire(typeof item.fields?.["System.Title"] === "string" && typeof item.fields?.["System.State"] === "string");
		return {
			title: String(item.fields?.["System.Title"] ?? address.number),
			metadata: String(item.fields?.["System.State"] ?? ""),
		};
	}

	private async adoEvents(source: Source, state: State, operation: AdoOperation): Promise<Event[]> {
		const address = externalAddress(source.url);
		const project = encodeURIComponent(adoProject(source.url));
		return address.repo
			? this.adoPullEvents(source, state, project, address.repo, address.number, operation)
			: this.adoWorkItemEvents(source, state, project, address.number, operation);
	}

	private async adoPullEvents(
		source: Source,
		state: State,
		project: string,
		repo: string,
		number: string,
		operation: AdoOperation,
	): Promise<Event[]> {
		const events: Event[] = [];
		const item = await this.adoGet(
			`/${project}/_apis/git/repositories/${encodeURIComponent(repo)}/pullrequests/${number}?api-version=7.1`,
			operation,
		);
		adoRequire(
			typeof item.title === "string" &&
				["active", "abandoned", "completed"].includes(item.status) &&
				(item.isDraft === undefined || typeof item.isDraft === "boolean"),
		);
		const title = item.title;
		const snapshot = JSON.stringify([item.status, item.isDraft === true]);
		const observed = this.observe();
		if (state.metadata !== snapshot) {
			state.transition = (state.transition ?? 0) + 1;
			events.push({
				key: `state:${state.generation ?? 0}:${state.transition}:${snapshot}`,
				thread: source.id,
				title,
				at: (item.status !== "active" ? adoDate(item.closedDate) : 0) || state.observed?.observedAt || state.cursor,
				snapshot,
				observed,
				body: `Azure DevOps updated PR (${item.isDraft ? "draft, " : ""}${item.status})\n${source.url}`,
			});
		}
		state.metadata = snapshot;
		state.observed = observed;
		const threads = await this.adoGet(
			`/${project}/_apis/git/repositories/${encodeURIComponent(repo)}/pullrequests/${number}/threads?api-version=7.1`,
			operation,
		);
		for (const thread of adoList(threads, "value")) {
			adoRequire(adoId(thread.id));
			if (adoDeleted(thread)) continue;
			const kind = adoProperty(thread, "CodeReviewThreadType");
			adoRequire(kind === undefined || typeof kind === "string");
			if (kind === "VoteUpdate") {
				adoRequire(Boolean(adoDate(thread.publishedDate)));
				const rawVote = adoProperty(thread, "CodeReviewVoteResult");
				adoRequire(typeof rawVote === "string" || typeof rawVote === "number");
				const vote = String(rawVote);
				adoRequire(Object.hasOwn(adoVotes, vote));
				const voter = adoProperty(thread, "CodeReviewVotedByDisplayName") ?? "Azure DevOps";
				adoRequire(typeof voter === "string");
				events.push({
					key: `vote:${thread.id}:${vote}`,
					thread: source.id,
					title,
					at: time(thread.publishedDate),
					body: `${voter} voted ${adoVotes[vote] ?? vote}\n${source.url}`,
				});
				continue;
			}
			const diff = Boolean(thread.threadContext?.filePath);
			for (const comment of adoList(thread, "comments")) {
				adoRequire(adoId(comment.id));
				if (adoDeleted(comment)) continue;
				adoRequire(
					typeof comment.content === "string" && Boolean(adoDate(comment.lastUpdatedDate ?? comment.publishedDate)),
				);
				if (!comment.content) continue;
				const author = adoAuthor(comment.author);
				events.push({
					key: `comment:${thread.id}:${comment.id}:${comment.lastUpdatedDate ?? comment.publishedDate}`,
					thread: source.id,
					title,
					at: time(comment.lastUpdatedDate ?? comment.publishedDate),
					bot:
						comment.commentType === "system" ||
						comment.commentType === "codeChange" ||
						comment.author?.isContainer === true ||
						/service accounts|\[bot\]/i.test(author),
					body: `${author} ${diff ? "commented on the diff" : "commented"}: ${brief(comment.content)}\n${source.url}`,
				});
			}
		}
		const repository = await this.adoGet(
			`/${project}/_apis/git/repositories/${encodeURIComponent(repo)}?api-version=7.1`,
			operation,
		);
		adoRequire(typeof repository.id === "string" && Boolean(repository.id));
		const listed = await this.adoGet(
			`/${project}/_apis/build/builds?repositoryId=${encodeURIComponent(repository.id)}&repositoryType=TfsGit&branchName=${encodeURIComponent(`refs/pull/${number}/merge`)}&queryOrder=finishTimeDescending&$top=100&api-version=7.1`,
			operation,
		);
		if (this.abort.signal.aborted) return [];
		const builds = adoList(listed, "value");
		for (const build of builds) {
			adoRequire(
				adoId(build.id) &&
					adoId(build.definition?.id) &&
					typeof build.definition?.name === "string" &&
					typeof build.status === "string",
			);
			if (build.status === "completed")
				adoRequire(
					Boolean(adoDate(build.finishTime)) &&
						["succeeded", "failed", "partiallySucceeded", "canceled"].includes(build.result),
				);
		}
		const base = source.url.slice(0, source.url.indexOf("/_git/"));
		events.push(
			...this.recordChecks(
				source,
				state,
				builds.map((build: any) => ({
					id: build.id,
					name: build.definition.name,
					comparisonKey: `ado:definition:${build.definition.id}`,
					status: build.status === "completed" ? "completed" : "inProgress",
					conclusion: build.result === "succeeded" ? "success" : build.result === "failed" ? "failure" : build.result,
					completed_at: build.finishTime,
					html_url: adoWeb(build) ?? `${base}/_build/results?buildId=${build.id}`,
					user: { login: "Azure DevOps" },
					title,
				})),
			),
		);
		return events.map((event) => ({ ...event, title })).sort((a, b) => a.at - b.at);
	}

	private async adoWorkItemEvents(
		source: Source,
		state: State,
		project: string,
		number: string,
		operation: AdoOperation,
	): Promise<Event[]> {
		const events: Event[] = [];
		const item = await this.adoGet(
			`/${project}/_apis/wit/workitems/${number}?fields=System.Title,System.State&api-version=7.1`,
			operation,
		);
		adoRequire(typeof item.fields?.["System.Title"] === "string" && typeof item.fields?.["System.State"] === "string");
		const title = item.fields["System.Title"];
		state.metadata = String(item.fields?.["System.State"] ?? "");
		let skip = 0;
		for (;;) {
			const page = await this.adoGet(
				`/${project}/_apis/wit/workItems/${number}/updates?$top=200&$skip=${skip}&api-version=7.1`,
				operation,
			);
			const values = adoList(page, "value");
			for (const update of values) {
				adoRequire(adoId(update.id));
				if (update.fields != null) adoObject(update.fields);
				const field = update.fields?.["System.State"];
				if (field != null) {
					adoObject(field);
					adoRequire(
						(field.oldValue == null || typeof field.oldValue === "string") && typeof field.newValue === "string",
					);
				}
				if (!field || field.oldValue == null || field.oldValue === field.newValue) continue;
				const at = adoDate(update.fields?.["System.ChangedDate"]?.newValue) || adoDate(update.revisedDate);
				if (!at) continue;
				events.push({
					key: `state:${update.id}`,
					thread: source.id,
					title,
					at,
					bot: /service accounts|\[bot\]/i.test(adoAuthor(update.revisedBy)),
					body: `${adoAuthor(update.revisedBy)} changed state: ${adoText(field.oldValue)} -> ${adoText(field.newValue)}\n${source.url}`,
				});
			}
			skip += values.length;
			if (values.length < 200) break;
			if (skip > 20_000) throw new Error("Azure DevOps request failed: work item updates");
		}
		let token: string | undefined;
		const tokens = new Set<string>();
		for (;;) {
			const page = await this.adoGet(
				`/${project}/_apis/wit/workItems/${number}/comments?$top=200&order=asc${token ? `&continuationToken=${encodeURIComponent(token)}` : ""}&api-version=7.1-preview.4`,
				operation,
			);
			for (const comment of adoList(page, "comments")) {
				const id = comment.commentId ?? comment.id;
				adoRequire(adoId(id));
				if (adoDeleted(comment)) continue;
				adoRequire(typeof comment.text === "string" && Boolean(adoDate(comment.modifiedDate ?? comment.createdDate)));
				const author = adoAuthor(comment.createdBy);
				events.push({
					key: `comment:${id}:${comment.modifiedDate ?? comment.createdDate}`,
					thread: source.id,
					title,
					at: time(comment.modifiedDate ?? comment.createdDate),
					bot: /service accounts|\[bot\]/i.test(author),
					body: `${author} commented: ${brief(comment.text)}\n${source.url}`,
				});
			}
			adoRequire(page.continuationToken == null || typeof page.continuationToken === "string");
			token = page.continuationToken || undefined;
			if (!token) break;
			if (tokens.has(token) || tokens.size >= 100) throw new Error("Azure DevOps comments pagination did not finish.");
			tokens.add(token);
		}
		return events.sort((a, b) => a.at - b.at);
	}
}
