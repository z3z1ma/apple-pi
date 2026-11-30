import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { AdoClient, AdoInit } from "../../../apps/agent-workplace/src/backend/integrations/ado.js";
import { activityHealth, activityPage, recordActivity } from "../src/activity.js";
import { ActivityPoller } from "../src/activity-poller.js";
import { readAdo } from "../src/ado-activity.js";
import { migrate } from "../src/schema.js";

const NOW = Date.parse("2026-11-25T12:00:00Z");
const ORG = "https://dev.azure.com/contoso";
const ME = "11111111-1111-1111-1111-111111111111";
const ANA = "22222222-2222-2222-2222-222222222222";
const PROJECT = "33333333-3333-3333-3333-333333333333";
const REPO = "44444444-4444-4444-4444-444444444444";
const stamp = (offset = -1000) => new Date(NOW + offset).toISOString();

class Service implements AdoClient {
	me = ME;
	instance = "org-1";
	now = NOW;
	fail = "";
	badPage = "";
	work: any[] = [];
	pulls: any[] = [];
	organization = () => ORG;
	projects = () => ["Platform"];
	async request(path: string, init?: AdoInit) {
		if (this.fail && path.includes(this.fail)) return { ok: false as const, reason: "unavailable" };
		if (this.badPage && path.includes(this.badPage)) return { ok: true as const, json: null };
		return { ok: true as const, json: this.answer(path, init) };
	}
	answer(path: string, init?: AdoInit): any {
		const url = new URL(ORG + path);
		const page = (values: any[]) => {
			const skip = Number(url.searchParams.get("$skip") ?? 0);
			const top = Number(url.searchParams.get("$top") ?? 100);
			return { value: values.slice(skip, skip + top) };
		};
		if (path.startsWith("/_apis/connectionData"))
			return { instanceId: this.instance, authenticatedUser: { id: this.me } };
		if (path.startsWith("/_apis/projects/")) return { id: PROJECT, name: "Platform" };
		if (path.includes("/wiql")) {
			const query = String((init?.body as { query?: string })?.query);
			const dates = [...query.matchAll(/\[System.ChangedDate\]\s*(>=|<=|>|=)\s*'([^']+)'/g)];
			const floor = Date.parse(dates.find((m) => m[1] === ">=")?.[2] ?? "2026-11-24T00:00:00Z");
			const until = Date.parse(dates.find((m) => m[1] === "<=")?.[2] ?? stamp(10_000_000));
			const after = dates.find((m) => m[1] === ">");
			const afterTime = after ? Date.parse(after[2]!) : 0;
			const afterId = Number(/\[System.Id\] > (\d+)/.exec(query)?.[1] ?? 0);
			const skipped = [...query.matchAll(/\[System.Id\] <> (\d+) OR \[System.ChangedDate\] > '([^']+)'/g)];
			const assignedOnly = query.includes("[System.AssignedTo] = @Me");
			const values = this.work
				.filter((one) => {
					const time = Date.parse(one.date);
					return (
						(!assignedOnly || one.assigned) &&
						time >= floor &&
						time <= until &&
						(!afterId || time > afterTime || (time === afterTime && one.id > afterId)) &&
						skipped.every((match) => one.id !== Number(match[1]) || time > Date.parse(match[2]!))
					);
				})
				.sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.id - b.id);
			return {
				asOf: new Date(this.now).toISOString(),
				workItems: values.slice(0, Number(url.searchParams.get("$top") ?? 50)).map((one) => ({ id: one.id })),
			};
		}
		const workId = /\/workitems\/(\d+)/i.exec(path)?.[1];
		if (workId) {
			const work = this.work.find((one) => one.id === Number(workId));
			if (!work) throw new Error("fixture has no work item");
			if (path.includes("/comments")) {
				const start = Number(url.searchParams.get("continuationToken") ?? 0);
				return {
					comments: work.comments.slice(start, start + 100),
					...(work.comments.length > start + 100 ? { continuationToken: String(start + 100) } : {}),
				};
			}
			if (path.includes("/updates")) return page(work.updates);
			return {
				id: work.id,
				fields: {
					"System.Title": `Work ${work.id}`,
					"System.TeamProject": "Platform",
					"System.ChangedDate": work.date,
				},
			};
		}
		if (path.includes("/pullrequests?")) {
			const role = url.searchParams.has("searchCriteria.creatorId")
				? "author"
				: url.searchParams.has("searchCriteria.reviewerId")
					? "reviewer"
					: undefined;
			const requestedIdentity = role
				? url.searchParams.get(`searchCriteria.${role === "author" ? "creatorId" : "reviewerId"}`)
				: null;
			const closed = url.searchParams.get("searchCriteria.queryTimeRangeType")?.toLowerCase() === "closed";
			const min = Date.parse(url.searchParams.get("searchCriteria.minTime") ?? stamp(-86_400_000));
			return page(
				this.pulls.filter(
					(pull) =>
						(!role || (requestedIdentity === this.me && pull[role])) &&
						(closed ? pull.status !== "active" && Date.parse(pull.closedDate) >= min : pull.status === "active"),
				),
			);
		}
		const pullId = /\/pullRequests\/(\d+)/i.exec(path)?.[1];
		if (pullId) {
			const pull = this.pulls.find((one) => one.pullRequestId === Number(pullId));
			if (!pull) throw new Error("fixture has no pull");
			if (path.includes("/threads")) return { value: pull.threads };
			if (path.includes("/statuses")) return page(pull.statuses);
			return pull;
		}
		if (path.includes("/policy/evaluations")) return page(this.pulls.flatMap((pull) => pull.policy ?? []));
		if (path.includes("/build/builds/"))
			return { id: 9, result: "failed", finishTime: stamp(), definition: { name: "Native build" } };
		throw new Error(`Unexpected fixture request: ${path}`);
	}
}

const comment = (id: number, text: string, date = stamp()) => ({
	id,
	text,
	content: text,
	createdDate: date,
	publishedDate: date,
	createdBy: { id: ANA, displayName: "Ana" },
	author: { id: ANA, displayName: "Ana" },
});
function work(id: number) {
	return { id, assigned: true, date: stamp(-2000), comments: [comment(1, `work comment ${id}`)], updates: [] as any[] };
}
function pull(id: number) {
	return {
		pullRequestId: id,
		title: `Pull ${id}`,
		status: "active",
		author: true,
		reviewer: true,
		repository: { id: REPO, name: "Repo", project: { id: PROJECT, name: "Platform" } },
		threads: [{ id: 1, comments: [comment(1, `pull comment ${id}`)] }],
		statuses: [] as any[],
		policy: [] as any[],
		closedDate: undefined as string | undefined,
		closedBy: undefined as { id: string; displayName: string } | undefined,
	};
}
function harness(service: Service) {
	const db = new DatabaseSync(":memory:");
	migrate(db);
	let saved: string | undefined;
	const tick = async (now = service.now) => {
		const read = await readAdo(
			{ organization: ORG, projects: ["Platform"] },
			saved,
			now,
			new AbortController().signal,
			service,
		);
		saved = read.cursor;
		recordActivity(db, read.items, now);
		return read;
	};
	return { db, tick, items: () => activityPage(db, { limit: 2000 }) };
}

test("tied work-item keys and a PR backlog eventually reach every item, using the real query predicate", async () => {
	const service = new Service();
	service.work = Array.from({ length: 51 }, (_, i) => work(i + 1));
	service.pulls = Array.from({ length: 51 }, (_, i) => pull(i + 1));
	const h = harness(service);
	for (let i = 0; i < 10; i += 1) await h.tick();
	expect(new Set(h.items().map((item) => item.excerpt)).size).toBe(102);
	expect(h.items()).toHaveLength(102);
});

test("in-scope structured, Markdown and HTML mentions are direct, plain names are not, and own comments stay out", async () => {
	const service = new Service();
	const ticket = work(1);
	ticket.comments = [
		{ ...comment(1, "structured"), mentions: [{ targetId: ME }] },
		comment(2, `@<${ME}> please review`),
		comment(3, `<a data-vss-mention="version:2.0,${ME}">Operator</a> please decide`),
		comment(4, "Operator please review"),
		{ ...comment(5, `@<${ME}>`), createdBy: { id: ME, displayName: "Operator" } },
	] as any;
	service.work = [ticket];
	const h = harness(service);
	await h.tick();
	expect(h.items()).toHaveLength(4);
	expect(h.items().filter((item) => item.direct)).toHaveLength(3);
	expect(h.items().find((item) => item.excerpt === "Operator please review")?.direct).toBe(false);
	expect(h.items().some((item) => item.direct && item.excerpt?.includes("please review"))).toBe(true);
});

test("future comments are deferred, then delivered once when their time arrives", async () => {
	const service = new Service();
	const ticket = work(1);
	ticket.comments = [comment(1, "future comment", stamp(60_000))];
	service.work = [ticket];
	const h = harness(service);
	await h.tick();
	expect(h.items()).toEqual([]);
	service.now += 120_000;
	for (let i = 0; i < 3; i += 1) await h.tick();
	expect(h.items().filter((item) => item.excerpt === "future comment")).toHaveLength(1);
});

test("own review actions identified through the thread identity map are not triaged", async () => {
	const service = new Service();
	const pr = pull(1);
	pr.threads.push({
		id: 2,
		publishedDate: stamp(),
		identities: { "1": { id: ME }, "2": { id: ME } },
		properties: {
			CodeReviewThreadType: { $value: "ReviewersUpdate" },
			CodeReviewReviewersUpdatedAddedTfId: { $value: "1" },
			CodeReviewReviewersUpdatedByTfId: { $value: "2" },
		},
		comments: [],
	} as any);
	service.pulls = [pr];
	const h = harness(service);
	await h.tick();
	expect(h.items().map((item) => [item.kind, item.actor])).toEqual([["comment", "Ana"]]);
});

test("nested comments and update 201 finish before acknowledging a work item", async () => {
	const service = new Service();
	const ticket = work(1);
	ticket.comments = Array.from({ length: 101 }, (_, i) => comment(i + 1, `comment ${i + 1}`));
	ticket.updates = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, fields: {} }));
	ticket.updates.push({
		id: 201,
		revisedDate: "9999-01-01T00:00:00Z",
		revisedBy: { id: ANA, displayName: "Ana" },
		fields: { "System.ChangedDate": { newValue: stamp() }, "System.AssignedTo": { newValue: { id: ME } } },
	});
	service.work = [ticket];
	const h = harness(service);
	await h.tick();
	expect(h.items()).toHaveLength(102);
	expect(h.items().filter((item) => item.kind === "assigned")).toHaveLength(1);
	ticket.date = stamp(60_000);
	ticket.comments.push(comment(102, "after sentinel", stamp(60_000)));
	service.now += 120_000;
	for (let i = 0; i < 3; i += 1) await h.tick();
	expect(h.items().map((item) => item.excerpt)).toContain("after sentinel");
});

test("invalid or failed details retain their work checkpoint but do not stop healthy PRs", async () => {
	const service = new Service();
	service.work = [work(1)];
	service.pulls = [pull(1)];
	service.badPage = "/comments";
	const h = harness(service);
	expect((await h.tick()).error).toBeTruthy();
	expect(h.items().map((item) => item.excerpt)).toContain("pull comment 1");
	expect(h.items().map((item) => item.excerpt)).not.toContain("work comment 1");
	service.badPage = "";
	service.now += 60_000;
	await h.tick();
	expect(h.items().map((item) => item.excerpt)).toContain("work comment 1");
});

test("three consecutive work-item failures produce one direct error and allow later work through", async () => {
	const service = new Service();
	service.work = [work(1), work(2)];
	service.fail = "/wit/workitems/1?";
	const h = harness(service);
	for (let i = 0; i < 5; i += 1) await h.tick();
	expect(h.items().map((item) => item.excerpt)).toContain("work comment 2");
	const errors = h.items().filter((item) => item.kind === "read_error");
	expect(errors).toHaveLength(1);
	expect(errors[0]).toMatchObject({ direct: true, title: "Couldn't read work item #1", excerpt: "unavailable" });
});

test("one failed PR does not prevent the rest of its snapshot or later discoveries", async () => {
	const service = new Service();
	service.pulls = [pull(1), pull(2)];
	service.fail = "/pullRequests/1/threads";
	const h = harness(service);
	expect((await h.tick()).error).toContain("unavailable");
	expect(h.items().map((item) => item.excerpt)).toEqual(["pull comment 2"]);
	service.pulls.push(pull(3));
	await h.tick();
	expect(h.items().map((item) => item.excerpt)).toContain("pull comment 3");
	service.fail = "";
	await h.tick();
	expect(h.items().map((item) => item.excerpt)).toContain("pull comment 1");
});

test("PR snapshot resumes after names, membership and list offsets change", async () => {
	const service = new Service();
	service.pulls = Array.from({ length: 101 }, (_, i) => pull(i + 1));
	const h = harness(service);
	await h.tick();
	service.pulls[0]!.status = "completed";
	service.pulls[0]!.closedDate = stamp();
	for (const pr of service.pulls) pr.repository.name = "Renamed";
	for (let i = 0; i < 15; i += 1) await h.tick();
	expect(h.items().filter((item) => item.kind === "comment")).toHaveLength(101);
});

test("an edited mention is delivered once, with directness specific to the signed-in account", async () => {
	const service = new Service();
	const ticket = work(1);
	ticket.comments = [comment(1, "ordinary", stamp(-86_400_000))];
	service.work = [ticket];
	const h = harness(service);
	await h.tick();
	ticket.comments = [
		{
			...comment(1, `@<${ME}> newly addressed`, stamp(-86_400_000)),
			version: 2,
			modifiedDate: stamp(),
			modifiedBy: { id: ANA, displayName: "Ana" },
		} as any,
	];
	ticket.comments.push({
		...comment(2, `@<${ANA}>`, stamp()),
		createdBy: { id: "bo", displayName: "Bo" },
		author: { id: "bo", displayName: "Bo" },
	});
	await h.tick();
	await h.tick();
	expect(h.items().filter((item) => item.direct)).toHaveLength(1);
	service.me = ANA;
	await h.tick();
	expect(h.items().filter((item) => item.direct)).toHaveLength(2);
});

test("another organization cannot suppress an event with the same local item and comment numbers", async () => {
	const service = new Service();
	service.work = [work(1)];
	const h = harness(service);
	await h.tick();
	service.instance = "org-2";
	await h.tick();
	expect(h.items().filter((item) => item.excerpt === "work comment 1")).toHaveLength(2);
});

test("authored-only and reviewed-only PRs both reach the desk, but unrelated PRs do not", async () => {
	const service = new Service();
	const authored = pull(1);
	authored.reviewer = false;
	const reviewed = pull(2);
	reviewed.author = false;
	const unrelated = pull(3);
	unrelated.author = false;
	unrelated.reviewer = false;
	service.pulls = [authored, reviewed, unrelated];
	const h = harness(service);
	await h.tick();
	expect(
		h
			.items()
			.map((item) => item.excerpt)
			.sort(),
	).toEqual(["pull comment 1", "pull comment 2"]);
});

test("dated review requests and repeated votes are kept once each", async () => {
	const service = new Service();
	const pr = pull(1);
	const props = (values: Record<string, string>) =>
		Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { $value: value }]));
	pr.threads = [
		{
			id: 1,
			publishedDate: stamp(),
			properties: props({
				CodeReviewThreadType: "ReviewersUpdate",
				CodeReviewReviewersUpdatedAddedTfId: ME.replace(/-/g, ""),
				CodeReviewReviewersUpdatedByTfId: ANA,
				CodeReviewReviewersUpdatedByDisplayname: "Ana",
			}),
			comments: [],
		},
		...Array.from({ length: 2 }, (_, i) => ({
			id: i + 2,
			publishedDate: stamp(),
			properties: props({
				CodeReviewThreadType: "VoteUpdate",
				CodeReviewVotedByTfId: ANA,
				CodeReviewVotedByDisplayName: "Ana",
				CodeReviewVoteResult: "10",
			}),
			comments: [],
		})),
	] as any;
	service.pulls = [pr];
	const h = harness(service);
	await h.tick();
	await h.tick();
	expect(h.items().filter((item) => item.kind === "review_requested" && item.direct)).toHaveLength(1);
	expect(h.items().filter((item) => item.kind === "vote")).toHaveLength(2);
});

test("native build failures are authoritative; arbitrary failed checks stay checks, and own actions are skipped", async () => {
	const service = new Service();
	const pr = pull(1);
	pr.statuses = ["unit-tests", "financial-approval"].map((name, i) => ({
		id: i + 1,
		state: "failed",
		context: { name },
		updatedDate: stamp(),
		createdBy: { id: ANA },
	}));
	pr.statuses.push({ id: 3, state: "failed", context: { name: "CI" }, updatedDate: stamp(), createdBy: { id: ME } });
	pr.policy = [{ configuration: { type: { id: "0609b952-1397-4640-95ec-e00a01b2c241" } }, context: { buildId: 9 } }];
	pr.status = "completed";
	pr.closedDate = stamp();
	pr.closedBy = { id: ME, displayName: "Operator" };
	service.pulls = [pr];
	const h = harness(service);
	await h.tick();
	expect(h.items().filter((item) => item.kind === "check_failed")).toHaveLength(2);
	expect(h.items().filter((item) => item.kind === "build_failed")).toHaveLength(1);
	expect(h.items().filter((item) => item.kind === "completed")).toHaveLength(0);
});

test("the lower boundary is inclusive and a late-visible event is kept once", async () => {
	const service = new Service();
	const ticket = work(1);
	ticket.comments = [];
	service.work = [ticket];
	const h = harness(service);
	await h.tick();
	ticket.date = stamp(0);
	ticket.comments = [comment(1, "late boundary", stamp(0))];
	service.now += 60_000;
	await h.tick();
	await h.tick();
	expect(h.items().filter((item) => item.excerpt === "late boundary")).toHaveLength(1);
});

test("unassigned mention-only work items are intentionally outside v1 discovery", async () => {
	const service = new Service();
	const ticket = work(1);
	ticket.assigned = false;
	ticket.comments = [comment(1, `@<${ME}>`)];
	service.work = [ticket];
	const h = harness(service);
	await h.tick();
	expect(h.items()).toEqual([]);
});

test("a PR completed between enumerations is found with a closed-range query", async () => {
	const service = new Service();
	const pr = pull(1);
	service.pulls = [pr];
	const h = harness(service);
	await h.tick();
	pr.status = "completed";
	pr.closedDate = stamp(30_000);
	pr.closedBy = { id: ANA, displayName: "Ana" };
	service.now += 60_000;
	await h.tick();
	expect(h.items().filter((item) => item.kind === "completed")).toHaveLength(1);
});

test("initial failure and partial errors go through the real poller, with health and no historical-review flood", async () => {
	const service = new Service();
	service.work = [work(1)];
	const pr = pull(1);
	pr.threads = [
		{
			id: 1,
			publishedDate: stamp(-2 * 86_400_000),
			properties: {
				CodeReviewThreadType: { $value: "ReviewersUpdate" },
				CodeReviewReviewersUpdatedAddedTfId: { $value: ME },
				CodeReviewReviewersUpdatedByTfId: { $value: ANA },
				CodeReviewReviewersUpdatedByDisplayname: { $value: "Ana" },
			},
			comments: [],
		},
		...pr.threads,
	] as any;
	service.pulls = [pr];
	const db = new DatabaseSync(":memory:");
	migrate(db);
	db.prepare("insert into preferences (key,value,updated_at) values ('activity-triage', ?, 0)").run(
		JSON.stringify({ ado: "all" }),
	);
	let fail = true;
	const poller = new ActivityPoller(
		db,
		(write) => {
			db.exec("begin");
			write(() => {});
			db.exec("commit");
		},
		async (_source, saved) => {
			if (fail) throw new Error("not connected");
			return readAdo({ organization: ORG, projects: ["Platform"] }, saved, NOW, new AbortController().signal, service);
		},
	);
	await poller.poll();
	fail = false;
	service.fail = "/comments";
	await poller.poll();
	expect(activityHealth(db)[0]?.error).toContain("unavailable");
	expect(activityPage(db, { limit: 10 }).map((item) => item.excerpt)).toContain("pull comment 1");
	service.fail = "";
	await poller.poll();
	expect(activityPage(db, { limit: 10 }).some((item) => item.kind === "review_requested")).toBe(false);
});
