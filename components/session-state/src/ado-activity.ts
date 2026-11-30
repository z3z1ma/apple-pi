import { type AdoClient, openAdo } from "../../../apps/agent-workplace/src/backend/integrations/ado.js";
import type { AdoConnection } from "../../../apps/agent-workplace/src/backend/integrations/credentials.js";
import type { ActivityItem } from "./activity.js";
import type { SourceRead } from "./activity-sources.js";
import {
	completedPull,
	type EventContext,
	eventTime,
	failedBuild,
	type Identity,
	type PullStatus,
	type PullThread,
	pullStatus,
	pullThread,
	type WorkComment,
	type WorkUpdate,
	workComment,
	workUpdate,
} from "./ado-activity-events.js";

const DAY = 86_400_000;
const OVERLAP = 300_000;
const ITEMS_PER_TURN = 8;
const PAGE = 100;
const TURN_MS = 10_000;
const BUILD_POLICY = "0609b952-1397-4640-95ec-e00a01b2c241";

interface Point {
	date: string;
	id: number;
}
interface Pull {
	pullRequestId: number;
	title: string;
	status?: string;
	closedDate?: string;
	closedBy?: Identity;
	repository: { id: string; name: string; project: { id: string; name: string } };
}
interface Cursor {
	version: 3;
	scope: string;
	born: number;
	work: {
		floor: number;
		until: number;
		after: Point | null;
		skipped: Record<string, number>;
		failure: { id: number; count: number } | null;
	};
	pulls: { floor: number; until: number; pending: Pull[] | null; retry: Pull[]; floors: Record<string, number> };
}
interface Reader {
	client: AdoClient;
	connection: AdoConnection;
	prefix: string;
	me: string;
	signal: AbortSignal;
	now: number;
	items: ActivityItem[];
}

const iso = (time: number) => new Date(time).toISOString();
const pullKey = (pull: Pull) => `${pull.repository.project.id}:${pull.repository.id}:${pull.pullRequestId}`;
const selection = (connection: AdoConnection) =>
	JSON.stringify([connection.organization, [...connection.projects].sort()]);
const reason = (error: unknown) => (error instanceof Error ? error.message : "Azure DevOps read failed.");

function object(value: unknown): Record<string, any> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Azure DevOps returned an invalid object.");
	return value as Record<string, any>;
}
function text(value: unknown): string {
	if (typeof value !== "string" || !value.trim()) throw new Error("Azure DevOps returned an invalid identity or name.");
	return value;
}
function number(value: unknown): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
		throw new Error("Azure DevOps returned an invalid item id.");
	return value;
}
function rows(value: unknown, field = "value"): any[] {
	const list = object(value)[field];
	if (!Array.isArray(list)) throw new Error("Azure DevOps returned an invalid activity page.");
	return list;
}
function parsePull(value: unknown): Pull {
	const pull = object(value);
	const repo = object(pull.repository);
	const project = object(repo.project);
	return {
		pullRequestId: number(pull.pullRequestId),
		title: text(pull.title),
		status: pull.status,
		closedDate: pull.closedDate,
		closedBy: pull.closedBy,
		repository: {
			id: text(repo.id),
			name: text(repo.name),
			project: { id: text(project.id), name: text(project.name) },
		},
	};
}

function cursorFrom(saved: string | undefined, scope: string, now: number): Cursor {
	const fresh = (): Cursor => ({
		version: 3,
		scope,
		born: now - DAY,
		work: { floor: now - DAY, until: now, after: null, skipped: {}, failure: null },
		pulls: { floor: now - DAY, until: now, pending: null, retry: [], floors: {} },
	});
	try {
		const value = JSON.parse(saved ?? "null") as Cursor | null;
		if (value?.version !== 3 || value.scope !== scope) return fresh();
		const times = [
			value.born,
			value.work.floor,
			value.work.until,
			value.pulls.floor,
			value.pulls.until,
			...Object.values(value.pulls.floors),
			...Object.values(value.work.skipped),
		];
		if (times.some((time) => !Number.isFinite(time) || time < 0 || time > now)) return fresh();
		if (
			value.work.after &&
			(!Number.isFinite(eventTime(value.work.after.date)) || !Number.isSafeInteger(value.work.after.id))
		)
			return fresh();
		if (value.pulls.pending !== null) value.pulls.pending = value.pulls.pending.map(parsePull);
		value.pulls.retry = value.pulls.retry.map(parsePull);
		return value;
	} catch {
		return fresh();
	}
}

async function request(reader: Reader, path: string, body?: unknown, signal = reader.signal): Promise<unknown> {
	if (signal.aborted) throw new Error("Azure DevOps polling was cancelled.");
	const result = await reader.client.request(path, { method: body === undefined ? "GET" : "POST", body, signal });
	if (signal.aborted) throw new Error("Azure DevOps polling was cancelled.");
	if (!result.ok) throw new Error(result.reason);
	return result.json;
}

async function pages(reader: Reader, path: string): Promise<any[]> {
	const result: any[] = [];
	for (let skip = 0; ; skip += PAGE) {
		const page = rows(await request(reader, `${path}&$top=${PAGE}&$skip=${skip}`));
		result.push(...page);
		if (page.length < PAGE) return result;
	}
}

async function comments(reader: Reader, path: string): Promise<WorkComment[]> {
	const result: WorkComment[] = [];
	const seen = new Set<string>();
	let token = "";
	for (;;) {
		const page = object(
			await request(reader, `${path}${token ? `&continuationToken=${encodeURIComponent(token)}` : ""}`),
		);
		result.push(...rows(page, "comments"));
		if (page.continuationToken === undefined || page.continuationToken === null || page.continuationToken === "")
			return result;
		token = String(page.continuationToken);
		if (seen.has(token)) throw new Error("Azure DevOps repeated a comments continuation token.");
		seen.add(token);
	}
}

async function workItem(reader: Reader, id: number, asOf: string, floor: number, until: number): Promise<Point> {
	const work = object(
		await request(reader, `/_apis/wit/workitems/${id}?api-version=7.1&asOf=${encodeURIComponent(asOf)}`),
	);
	const fields = object(work.fields);
	const projectName = text(fields["System.TeamProject"]);
	const project = object(await request(reader, `/_apis/projects/${encodeURIComponent(projectName)}?api-version=7.1`));
	const projectId = text(project.id);
	if (!reader.connection.projects.includes(projectName))
		throw new Error("Azure DevOps returned a work item outside the selected projects.");
	const date = text(fields["System.ChangedDate"]);
	const changed = eventTime(date);
	if (!Number.isFinite(changed) || changed < floor || changed > until)
		throw new Error("Azure DevOps returned an invalid work-item timestamp.");
	const root = `/${encodeURIComponent(projectId)}/_apis/wit/workItems/${id}`;
	const context: EventContext = {
		key: `${reader.prefix}:${projectId}:work:${id}`,
		conversation: `ado:${reader.prefix.slice(4)}:${projectId}#${id}`,
		title: `${id} ${text(fields["System.Title"])}`,
		url: `${reader.connection.organization}/${encodeURIComponent(projectId)}/_workitems/edit/${id}`,
		me: reader.me,
		floor,
		until,
	};
	const entries = await comments(reader, `${root}/comments?api-version=7.1-preview.4`);
	const updates = await pages(reader, `${root}/updates?api-version=7.1`);
	const events = [
		...entries.flatMap((one) => workComment(context, { ...one, id: number(one.id) })),
		...updates.flatMap((one) => workUpdate(context, { ...one, id: number(one.id) } as WorkUpdate)),
	];
	reader.items.push(...events);
	return { date, id };
}

async function readWork(reader: Reader, cursor: Cursor): Promise<void> {
	const end = performance.now() + TURN_MS;
	const scan = cursor.work;
	const projects = reader.connection.projects.map((name) => `'${name.replace(/'/g, "''")}'`).join(", ");
	for (let processed = 0; processed < ITEMS_PER_TURN; ) {
		const after = scan.after
			? ` AND ([System.ChangedDate] > '${scan.after.date}' OR ([System.ChangedDate] = '${scan.after.date}' AND [System.Id] > ${scan.after.id}))`
			: "";
		const skipped = Object.entries(scan.skipped)
			.map(([id, time]) => ` AND ([System.Id] <> ${number(Number(id))} OR [System.ChangedDate] > '${iso(time)}')`)
			.join("");
		const query = `SELECT [System.Id] FROM WorkItems WHERE [System.AssignedTo] = @Me AND [System.TeamProject] IN (${projects}) AND [System.ChangedDate] >= '${iso(scan.floor)}' AND [System.ChangedDate] <= '${iso(scan.until)}'${after}${skipped} ORDER BY [System.ChangedDate] ASC, [System.Id] ASC`;
		const found = object(
			await request(reader, `/_apis/wit/wiql?api-version=7.1&timePrecision=true&$top=${ITEMS_PER_TURN - processed}`, {
				query,
			}),
		);
		const ids = rows(found, "workItems").map((one) => number(object(one).id));
		if (!ids.length) {
			cursor.work = { ...scan, floor: Math.max(cursor.born, scan.until - OVERLAP), until: reader.now, after: null };
			return;
		}
		const asOf = text(found.asOf);
		for (const id of ids) {
			try {
				const point = await workItem(reader, id, asOf, scan.floor, scan.until);
				if (scan.after && point.date === scan.after.date && point.id <= scan.after.id)
					throw new Error("Azure DevOps did not advance the ordered work-item scan.");
				scan.after = point;
				scan.failure = null;
				delete scan.skipped[id];
			} catch (error) {
				if (reader.signal.aborted) throw error;
				const count = scan.failure?.id === id ? scan.failure.count + 1 : 1;
				scan.failure = { id, count };
				if (count < 3) throw error;
				scan.skipped[id] = scan.until;
				scan.failure = null;
				reader.items.push({
					id: `${reader.prefix}:work:${id}:read-error`,
					source: "ado",
					kind: "read_error",
					conversation: `${reader.prefix}:work#${id}`,
					title: `Couldn't read work item #${id}`,
					actor: null,
					url: `${reader.connection.organization}/_workitems/edit/${id}`,
					excerpt: reason(error),
					at: reader.now,
					direct: true,
				});
			}
			processed += 1;
			if (processed >= ITEMS_PER_TURN || performance.now() >= end) return;
		}
	}
}

async function discoverPulls(reader: Reader, floor: number): Promise<Pull[]> {
	const signal = AbortSignal.any([reader.signal, AbortSignal.timeout(20_000)]);
	const found = new Map<string, Pull>();
	for (const role of ["creatorId", "reviewerId"]) {
		for (const state of ["active", "closed"]) {
			const criteria =
				`searchCriteria.${role}=${encodeURIComponent(reader.me)}&searchCriteria.status=${state === "active" ? "active" : "all"}` +
				(state === "closed"
					? `&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${encodeURIComponent(iso(floor))}`
					: "");
			for (let skip = 0; ; skip += PAGE) {
				const listed = rows(
					await request(
						reader,
						`/_apis/git/pullrequests?api-version=7.1&${criteria}&$top=${PAGE}&$skip=${skip}`,
						undefined,
						signal,
					),
				);
				for (const raw of listed) {
					const pull = parsePull(raw);
					if (reader.connection.projects.includes(pull.repository.project.name)) found.set(pullKey(pull), pull);
				}
				if (listed.length < PAGE) break;
			}
		}
	}
	return [...found.values()].sort((a, b) => a.pullRequestId - b.pullRequestId);
}

async function pullItem(reader: Reader, pull: Pull, floor: number, until: number): Promise<ActivityItem[]> {
	const project = pull.repository.project.id;
	const key = pullKey(pull);
	const root = `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(pull.repository.id)}/pullRequests/${pull.pullRequestId}`;
	const current = parsePull(await request(reader, `${root}?api-version=7.1`));
	const context: EventContext = {
		key: `${reader.prefix}:${key}`,
		conversation: `ado:${reader.prefix.slice(4)}:${project}/${pull.repository.id}#${pull.pullRequestId}`,
		title: `${current.repository.name}!${pull.pullRequestId} ${current.title}`,
		url: `${reader.connection.organization}/${encodeURIComponent(project)}/_git/${encodeURIComponent(pull.repository.id)}/pullrequest/${pull.pullRequestId}`,
		floor,
		until,
		me: reader.me,
	};
	const threads = rows(await request(reader, `${root}/threads?api-version=7.1`));
	const statuses = await pages(reader, `${root}/statuses?api-version=7.1`);
	const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${project}/${pull.pullRequestId}`);
	const policies = await pages(
		reader,
		`/${encodeURIComponent(project)}/_apis/policy/evaluations?api-version=7.1-preview.1&artifactId=${artifact}`,
	);
	const events = [
		...completedPull(context, current),
		...threads.flatMap((one) => pullThread(context, { ...one, id: number(one.id) } as PullThread)),
		...statuses.flatMap((one) => pullStatus(context, { ...one, id: number(one.id) } as PullStatus)),
	];
	const builds = new Set<number>();
	for (const policy of policies) {
		if (policy.configuration?.type?.id !== BUILD_POLICY || typeof policy.context?.buildId !== "number") continue;
		const id = number(policy.context.buildId);
		if (builds.has(id)) continue;
		builds.add(id);
		const build = object(
			await request(reader, `/${encodeURIComponent(project)}/_apis/build/builds/${id}?api-version=7.1`),
		);
		events.push(...failedBuild(context, { ...build, id: number(build.id) }));
	}
	return events;
}

async function readPulls(reader: Reader, cursor: Cursor): Promise<string[]> {
	const scan = cursor.pulls;
	if (scan.pending === null) {
		const listed = await discoverPulls(reader, scan.floor);
		const all = new Map([...scan.retry, ...listed].map((pull) => [pullKey(pull), pull]));
		scan.pending = [...all.values()];
		scan.until = reader.now;
		scan.retry = [];
		const retained = new Set(all.keys());
		scan.floors = Object.fromEntries(Object.entries(scan.floors).filter(([key]) => retained.has(key)));
		for (const key of retained) scan.floors[key] ??= scan.floor;
	}
	const errors: string[] = [];
	const end = performance.now() + TURN_MS;
	for (let processed = 0; scan.pending.length && processed < ITEMS_PER_TURN; processed += 1) {
		const pull = scan.pending[0]!;
		const key = pullKey(pull);
		const floor = scan.floors[key] ?? cursor.born;
		try {
			reader.items.push(...(await pullItem(reader, pull, floor, scan.until)));
			scan.floors[key] = Math.max(cursor.born, scan.until - OVERLAP);
		} catch (error) {
			if (reader.signal.aborted) throw error;
			errors.push(`${pull.repository.name}!${pull.pullRequestId}: ${reason(error)}`);
			scan.retry.push(pull);
		}
		scan.pending.shift();
		if (performance.now() >= end) break;
	}
	if (!scan.pending.length) {
		scan.floor = Math.max(cursor.born, scan.until - OVERLAP);
		scan.pending = null;
	}
	return errors;
}

export async function readAdo(
	connection: AdoConnection | undefined,
	saved: string | undefined,
	now: number,
	signal: AbortSignal,
	client?: AdoClient,
): Promise<SourceRead> {
	if (!connection?.organization || !Array.isArray(connection.projects) || !connection.projects.length)
		throw new Error("Azure DevOps is not configured: set the organization in Workplace Settings.");
	const ado = client ?? openAdo(() => connection);
	const who = await ado.request("/_apis/connectionData?api-version=7.1-preview", { signal });
	if (!who.ok) throw new Error(who.reason);
	const identity = object(who.json);
	const me = text(object(identity.authenticatedUser).id);
	const org = text(identity.instanceId);
	const scope = JSON.stringify([org, me, selection(connection)]);
	const cursor = cursorFrom(saved, scope, now);
	const reader: Reader = { client: ado, connection, prefix: `ado:${org}:${me}`, me, signal, now, items: [] };
	const errors: string[] = [];
	try {
		await readWork(reader, cursor);
	} catch (error) {
		errors.push(`Work items: ${reason(error)}`);
	}
	try {
		errors.push(...(await readPulls(reader, cursor)));
	} catch (error) {
		errors.push(`Pull requests: ${reason(error)}`);
	}
	if (signal.aborted) throw new Error("Azure DevOps polling was cancelled.");
	return {
		items: reader.items,
		cursor: JSON.stringify(cursor),
		...(errors.length ? { error: errors.join("; ").slice(0, 2000) } : {}),
	};
}
