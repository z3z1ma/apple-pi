import type { IssueDetail, IssueSummary, JiraComment, JiraTransition, Outcome, Refusal } from "../../integrations.js";
import type { AdoClient, AdoInit } from "./ado.js";
import { htmlText } from "./atlassian.js";
import type { PreparedWrite } from "./gate.js";

const API = "7.1";
const COMMENTS_API = "7.1-preview.4";
const LIST_MAX = 50;
const COMMENT_PAGE = 200;
const COMMENT_PAGES = 4;
const TERMINAL = new Set(["closed", "done", "removed", "completed"]);

const LIST_FIELDS = [
	"System.Id",
	"System.Title",
	"System.State",
	"System.WorkItemType",
	"System.AssignedTo",
	"System.ChangedDate",
	"System.TeamProject",
	"Microsoft.VSTS.Common.Priority",
];
const DETAIL_FIELDS = [...LIST_FIELDS, "System.Description", "System.CreatedBy", "System.CreatedDate"];

export const NOT_CONNECTED: Refusal = {
	ok: false,
	reason: "Connect Azure DevOps in Settings first.",
	signIn: "ado",
};

function workItemId(text: unknown): string | undefined {
	if (typeof text !== "string" && typeof text !== "number") return undefined;
	const match = /^#?([1-9]\d{0,9})$/.exec(String(text).trim());
	if (!match) return undefined;
	const id = Number(match[1]);
	return id >= 1 && id <= 2_147_483_647 ? String(id) : undefined;
}

export interface AdoIssues {
	assigned(): Promise<Outcome<{ issues: IssueSummary[] }>>;
	search(text: string): Promise<Outcome<{ issues: IssueSummary[] }>>;
	issue(key: string): Promise<Outcome<{ detail: IssueDetail }>>;
	transitions(key: string): Promise<Outcome<{ transitions: JiraTransition[] }>>;
	prepare(key: string, action: AdoAction): Promise<Outcome<PreparedWrite>>;
}

type AdoAction = { kind: "comment"; body: string } | { kind: "state"; state: string };
type Config = { org: string; projects: string[] };
type Located = {
	issue: IssueSummary;
	revision: number | undefined;
	project: string;
	state: string | null;
	type: string | null;
	reporter: string | null;
	created: string | null;
	descriptionHtml: string | null;
	descriptionText: string;
};

const badKey: Refusal = { ok: false, reason: "That is not an Azure DevOps work item id." };
const badState: Refusal = { ok: false, reason: "That is not a move Azure DevOps offers." };

function person(value: unknown): string | null {
	const named =
		typeof value === "string"
			? value
			: value && typeof value === "object" && typeof (value as { displayName?: unknown }).displayName === "string"
				? (value as { displayName: string }).displayName
				: "";
	return named.split("<")[0]?.trim() || null;
}

function configured(client: AdoClient): Config | Refusal {
	const given = client.organization()?.trim().replace(/\/+$/, "");
	if (!given) return NOT_CONNECTED;
	let url: URL;
	try {
		url = new URL(given);
	} catch {
		return { ok: false, reason: "The Azure DevOps organization address is not usable.", signIn: "ado" };
	}
	if (url.protocol !== "https:")
		return { ok: false, reason: "The Azure DevOps organization address is not usable.", signIn: "ado" };
	const projects = client
		.projects()
		.map((project) => project.trim())
		.filter(Boolean);
	if (!projects.length)
		return { ok: false, reason: "Choose an Azure DevOps project in Settings first.", signIn: "ado" };
	const path = url.pathname.replace(/\/+$/, "");
	return { org: `${url.origin}${path}`, projects };
}

function wiqlLiteral(text: string): string {
	return `'${text.replace(/'/g, "''")}'`;
}

function projectClause(projects: string[]): string {
	return `[System.TeamProject] IN (${projects.map((project) => wiqlLiteral(project)).join(", ")})`;
}

function listed(projects: string[], project: string | null): boolean {
	const name = project?.toLowerCase();
	return !!name && projects.some((item) => item.toLowerCase() === name);
}

const CHANGED: Refusal = {
	ok: false,
	reason: "Azure DevOps connection changed. Confirm again.",
	signIn: "ado",
};
const UNCONFIRMED = "Azure DevOps did not confirm that write. Check the work item before trying again.";

function toIssue(org: string, raw: unknown): IssueSummary | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const item = raw as { id?: unknown; fields?: Record<string, unknown> };
	const fields = item.fields ?? {};
	const id = workItemId(item.id ?? "");
	const project = typeof fields["System.TeamProject"] === "string" ? fields["System.TeamProject"] : "";
	if (!id || !project) return undefined;
	const priority = fields["Microsoft.VSTS.Common.Priority"];
	return {
		key: id,
		summary: typeof fields["System.Title"] === "string" ? fields["System.Title"] : "",
		status: typeof fields["System.State"] === "string" ? fields["System.State"] : null,
		statusCategory: null,
		type: typeof fields["System.WorkItemType"] === "string" ? fields["System.WorkItemType"] : null,
		priority: typeof priority === "number" || typeof priority === "string" ? String(priority) : null,
		project,
		assignee: person(fields["System.AssignedTo"]),
		updated: typeof fields["System.ChangedDate"] === "string" ? fields["System.ChangedDate"] : null,
		url: `${org}/${encodeURIComponent(project)}/_workitems/edit/${id}`,
	};
}

function stateCategory(category: string | undefined): string | null {
	switch (category) {
		case "Proposed":
			return "new";
		case "InProgress":
		case "Resolved":
			return "indeterminate";
		case "Completed":
		case "Removed":
			return "done";
		default:
			return null;
	}
}

export function openAdoIssues(client: () => AdoClient): AdoIssues {
	return {
		assigned: () => operation(client()).assigned(),
		search: (text) => operation(client()).search(text),
		issue: (key) => operation(client()).issue(key),
		transitions: (key) => operation(client()).transitions(key),
		prepare: (key, action) => operation(client()).prepare(key, action),
	};
}

function operation(given: AdoClient): AdoIssues {
	const org = given.organization();
	const projects = given.projects().slice();
	const selected = JSON.stringify([org, projects]);
	const current = () => JSON.stringify([given.organization(), given.projects()]) === selected;
	const client: AdoClient = {
		organization: () => org,
		projects: () => projects,
		async request(path, init) {
			if (!current()) return CHANGED;
			const answer = await given.request(path, init);
			if (current()) return answer;
			const mutation = init?.method === "PATCH" || (init?.method === "POST" && path.includes("/comments?"));
			return mutation ? { ok: false, reason: UNCONFIRMED } : CHANGED;
		},
	};
	const request = (path: string, init?: AdoInit) => client.request(path, init);

	const wiql = async (query: string): Promise<Outcome<{ ids: string[] }>> => {
		const answer = await request(`/_apis/wit/wiql?$top=${LIST_MAX}&api-version=${API}`, {
			method: "POST",
			body: { query },
		});
		if (!answer.ok) return answer;
		const workItems = (answer.json as { workItems?: { id?: unknown }[] } | null)?.workItems;
		if (!Array.isArray(workItems))
			return { ok: false, reason: "Azure DevOps answered something that is not a work item list." };
		return {
			ok: true,
			ids: workItems
				.map((item) => workItemId(item.id ?? ""))
				.filter((id): id is string => id !== undefined)
				.slice(0, LIST_MAX),
		};
	};

	const batch = async (config: Config, ids: string[]): Promise<Outcome<{ issues: IssueSummary[] }>> => {
		if (!ids.length) return { ok: true, issues: [] };
		const answer = await request(`/_apis/wit/workitemsbatch?api-version=${API}`, {
			method: "POST",
			body: { ids: ids.map(Number), fields: LIST_FIELDS },
		});
		if (!answer.ok) return answer;
		const value = (answer.json as { value?: unknown[] } | null)?.value;
		if (!Array.isArray(value))
			return { ok: false, reason: "Azure DevOps answered something that is not a work item list." };
		const byId = new Map(
			value.flatMap((raw) => {
				const issue = toIssue(config.org, raw);
				return issue ? [[issue.key, issue] as const] : [];
			}),
		);
		return {
			ok: true,
			issues: ids.flatMap((id) => byId.get(id) ?? []).filter((issue) => listed(config.projects, issue.project)),
		};
	};

	const locate = async (given: string): Promise<Outcome<Located>> => {
		const id = workItemId(given);
		if (!id) return badKey;
		const config = configured(client);
		if ("ok" in config) return config;
		const fields = encodeURIComponent(DETAIL_FIELDS.join(","));
		const answer = await request(`/_apis/wit/workitems/${id}?fields=${fields}&api-version=${API}`);
		if (!answer.ok) return answer;
		const issue = toIssue(config.org, answer.json);
		if (
			!issue ||
			issue.key !== id ||
			!config.projects.some((project) => project.toLowerCase() === (issue.project ?? "").toLowerCase())
		)
			return { ok: false, reason: "Azure DevOps has no work item with that id in the configured projects." };
		const fields_ = (answer.json as { fields?: Record<string, unknown> }).fields ?? {};
		const description = typeof fields_["System.Description"] === "string" ? fields_["System.Description"] : null;
		const revision = (answer.json as { rev?: unknown }).rev;
		return {
			ok: true,
			issue,
			revision: typeof revision === "number" && Number.isSafeInteger(revision) && revision > 0 ? revision : undefined,
			project: issue.project ?? "",
			state: issue.status,
			type: issue.type,
			reporter: person(fields_["System.CreatedBy"]),
			created: typeof fields_["System.CreatedDate"] === "string" ? fields_["System.CreatedDate"] : null,
			descriptionHtml: description,
			descriptionText: description ? htmlText(description) : "",
		};
	};

	const commentsOf = async (project: string, id: string): Promise<Outcome<{ comments: JiraComment[] }>> => {
		const comments: JiraComment[] = [];
		let token: string | undefined;
		for (let page = 0; page < COMMENT_PAGES && comments.length < COMMENT_PAGE; page++) {
			const next = token ? `&continuationToken=${encodeURIComponent(token)}` : "";
			const answer = await request(
				`/${encodeURIComponent(project)}/_apis/wit/workItems/${id}/comments?$top=${COMMENT_PAGE}&order=asc&$expand=renderedText&api-version=${COMMENTS_API}${next}`,
			);
			if (!answer.ok) return answer;
			const body = answer.json as { comments?: unknown[]; continuationToken?: unknown } | null;
			if (!body || !Array.isArray(body.comments))
				return { ok: false, reason: "Azure DevOps answered something that is not a comment list." };
			for (const raw of body.comments) {
				const comment = toComment(raw);
				if (comment) comments.push(comment);
			}
			const continuation = typeof body.continuationToken === "string" ? body.continuationToken : "";
			if (!continuation || continuation === token) break;
			token = continuation;
		}
		return { ok: true, comments: comments.slice(0, COMMENT_PAGE) };
	};

	const postComment = async (
		project: string,
		id: string,
		body: string,
		url: string,
	): Promise<Outcome<{ url: string }>> => {
		if (!body.trim()) return { ok: false, reason: "Write what to say first." };
		const answer = await request(
			`/${encodeURIComponent(project)}/_apis/wit/workItems/${id}/comments?api-version=${COMMENTS_API}`,
			{ method: "POST", body: { text: body } },
		);
		if (!answer.ok) return answer;
		const receipt = answer.json as { id?: unknown; commentId?: unknown } | null;
		const commentId = receipt?.id ?? receipt?.commentId;
		if (typeof commentId !== "number" && typeof commentId !== "string") return { ok: false, reason: UNCONFIRMED };
		return { ok: true, url };
	};

	const patchState = async (
		project: string,
		id: string,
		state: string,
		url: string,
		revision: number,
	): Promise<Outcome<{ url: string }>> => {
		const name = state.trim();
		if (!name || name.length > 100 || /[\u0000-\u001f]/.test(name)) return badState;
		const answer = await request(`/${encodeURIComponent(project)}/_apis/wit/workitems/${id}?api-version=${API}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json-patch+json" },
			body: [
				{ op: "test", path: "/rev", value: revision },
				{ op: "test", path: "/fields/System.TeamProject", value: project },
				{ op: "add", path: "/fields/System.State", value: name },
			],
		});
		if (!answer.ok) return answer;
		const receipt = answer.json as { id?: unknown; fields?: Record<string, unknown> } | null;
		if (workItemId(receipt?.id ?? "") !== id || receipt?.fields?.["System.State"] !== name)
			return { ok: false, reason: UNCONFIRMED };
		return { ok: true, url };
	};

	const api: AdoIssues = {
		async assigned() {
			const config = configured(client);
			if ("ok" in config) return config;
			const ids = await wiql(
				`SELECT [System.Id] FROM WorkItems WHERE ${projectClause(config.projects)} AND [System.AssignedTo] = @Me AND [System.State] NOT IN ('Closed', 'Done', 'Removed', 'Completed') ORDER BY [System.ChangedDate] DESC`,
			);
			if (!ids.ok) return ids;
			const listed = await batch(config, ids.ids);
			if (!listed.ok) return listed;
			return {
				ok: true,
				issues: listed.issues.filter((issue) => !TERMINAL.has((issue.status ?? "").toLowerCase())),
			};
		},
		async search(text) {
			const config = configured(client);
			if ("ok" in config) return config;
			const words = text.trim();
			const id = workItemId(text);
			if (!words && !id) return { ok: true, issues: [] };
			let found: IssueSummary[] = [];
			if (words) {
				const ids = await wiql(
					`SELECT [System.Id] FROM WorkItems WHERE ${projectClause(config.projects)} AND [System.Title] CONTAINS ${wiqlLiteral(words)} ORDER BY [System.ChangedDate] DESC`,
				);
				if (!ids.ok) return ids;
				const listed = await batch(config, ids.ids);
				if (!listed.ok) return listed;
				found = listed.issues;
			}
			if (!id) return { ok: true, issues: found };
			const exact = await locate(id);
			if (!exact.ok) return !current() || !found.length ? exact : { ok: true, issues: found };
			return { ok: true, issues: [exact.issue, ...found.filter((issue) => issue.key !== exact.issue.key)] };
		},
		async issue(given) {
			const found = await locate(given);
			if (!found.ok) return found;
			const comments = await commentsOf(found.project, found.issue.key);
			if (!comments.ok) return comments;
			return {
				ok: true,
				detail: {
					issue: found.issue,
					reporter: found.reporter,
					created: found.created,
					descriptionHtml: found.descriptionHtml,
					descriptionText: found.descriptionText,
					comments: comments.comments,
				},
			};
		},
		async transitions(given) {
			const found = await locate(given);
			if (!found.ok) return found;
			if (!found.type) return { ok: true, transitions: [] };
			const project = encodeURIComponent(found.project);
			const type = encodeURIComponent(found.type);
			const [moves, states] = await Promise.all([
				request(`/${project}/_apis/wit/workitemtypes/${type}?api-version=${API}`),
				request(`/${project}/_apis/wit/workitemtypes/${type}/states?api-version=${API}`),
			]);
			if (!moves.ok) return moves;
			if (!current()) return CHANGED;
			const table = (moves.json as { transitions?: Record<string, { to?: unknown }[]> } | null)?.transitions ?? {};
			const from =
				Object.entries(table).find(([state]) => state.toLowerCase() === (found.state ?? "").toLowerCase())?.[1] ?? [];
			const categories = stateCategories(states.ok ? states.json : null);
			return {
				ok: true,
				transitions: from.flatMap((move): JiraTransition[] => {
					if (typeof move.to !== "string" || !move.to) return [];
					return [
						{
							id: move.to,
							name: move.to,
							to: move.to,
							toCategory: categories.get(move.to.toLowerCase()) ?? null,
						},
					];
				}),
			};
		},
		async prepare(key, action) {
			const found = await locate(key);
			if (!found.ok) return found;
			if (action.kind === "state" && found.revision === undefined)
				return { ok: false, reason: "Azure DevOps did not return the work item revision. Refresh and confirm again." };
			if (action.kind === "state") {
				const allowed = await api.transitions(key);
				if (!allowed.ok) return allowed;
				if (!allowed.transitions.some((move) => move.id === action.state)) return badState;
			}
			const url = found.issue.url;
			const text = action.kind === "comment" ? action.body : action.state;
			return {
				ok: true,
				description: {
					what: action.kind === "comment" ? "Comment on Azure DevOps work item" : "Move Azure DevOps work item",
					where: `${found.issue.key} in ${found.project} on ${org}`,
					text,
					url,
				},
				async send() {
					const checked = await locate(found.issue.key);
					if (!checked.ok) return checked;
					if (checked.issue.url !== url)
						return { ok: false, reason: "The Azure DevOps work item moved. Refresh and confirm again." };
					return action.kind === "comment"
						? postComment(found.project, found.issue.key, action.body, url)
						: patchState(found.project, found.issue.key, action.state, url, found.revision!);
				},
			};
		},
	};
	return api;
}

function toComment(raw: unknown): JiraComment | undefined {
	const comment = raw as {
		id?: unknown;
		commentId?: unknown;
		text?: unknown;
		renderedText?: unknown;
		format?: unknown;
		createdBy?: unknown;
		createdDate?: unknown;
		isDeleted?: unknown;
		uniqueName?: unknown;
	};
	if (comment.isDeleted === true) return undefined;
	const id = comment.id ?? comment.commentId;
	if (typeof id !== "number" && typeof id !== "string") return undefined;
	const text = typeof comment.text === "string" ? comment.text : "";
	const rendered = typeof comment.renderedText === "string" ? comment.renderedText : null;
	const html = rendered ?? (comment.format === "html" ? text : null);
	return {
		id: String(id),
		author: person(comment.createdBy),
		created: typeof comment.createdDate === "string" ? comment.createdDate : null,
		html,
		text: comment.format === "html" ? htmlText(text) : text,
	};
}

function stateCategories(json: unknown): Map<string, string> {
	const value = Array.isArray(json) ? json : (json as { value?: unknown[] } | null)?.value;
	const categories = new Map<string, string>();
	if (!Array.isArray(value)) return categories;
	for (const raw of value) {
		const state = raw as { name?: unknown; category?: unknown };
		const category = stateCategory(typeof state.category === "string" ? state.category : undefined);
		if (typeof state.name === "string" && category) categories.set(state.name.toLowerCase(), category);
	}
	return categories;
}
