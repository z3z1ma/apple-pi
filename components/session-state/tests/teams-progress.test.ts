import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test, vi } from "vitest";
import * as connector from "../../../apps/agent-workplace/src/backend/integrations/mcp-connector.js";
import { activityHealth, activityPage, recordActivity, triageActivity } from "../src/activity.js";
import { ActivityPoller } from "../src/activity-poller.js";
import { migrate } from "../src/schema.js";
import { type McpToolClient, readTeams } from "../src/teams-activity.js";

const NOW = Date.parse("2026-11-25T21:00:00Z");
const FLOOR = NOW - 86_400_000;
const signal = new AbortController().signal;
const me = { id: "me", mail: "me@example.test", userPrincipalName: "me@example.test" };
const message = (id: string, at = NOW - 1000, extra = {}) => ({
	id,
	chatId: "c",
	createdDateTime: new Date(at).toISOString(),
	from: { id: "other", displayName: "Other" },
	summary: id,
	...extra,
});
const chat = { id: "c", chatType: "oneOnOne", members: [{ id: "me" }, { id: "other", displayName: "Other" }] };
const text = (...rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join("\n");

afterEach(() => vi.restoreAllMocks());

function fixture() {
	const calls: { name: string; args: Record<string, unknown> }[] = [];
	let mentions: ReturnType<typeof message>[] = [];
	let addressed: ReturnType<typeof message>[] = [];
	let profile: unknown = me;
	let chats: (args: Record<string, unknown>) => string = () => text(chat);
	const client: McpToolClient = {
		async call(name, args) {
			calls.push({ name, args });
			if (name === "get_me") return { ok: true, text: text(profile) };
			if (name === "teams_list_chats") {
				if (Number(args.limit) > 25) return { ok: false, reason: "limit must be <= 25" };
				return { ok: true, text: chats(args) };
			}
			if (Number(args.offset) > 1000) return { ok: false, reason: "offset must be <= 1000" };
			const rows = (args.query === "*" ? addressed : mentions).filter((row) => {
				const at = Date.parse(row.createdDateTime);
				return (
					at >= Date.parse(String(args.afterDateTime)) &&
					(!args.beforeDateTime || at < Date.parse(String(args.beforeDateTime)))
				);
			});
			const offset = Number(args.offset ?? 0);
			const end = offset + 25;
			return {
				ok: true,
				text: text(...rows.slice(offset, end), ...(rows.length > end ? [{ nextOffset: end, moreResults: true }] : [])),
			};
		},
		close: vi.fn(),
	};
	return {
		client,
		calls,
		mentions: (rows: typeof mentions) => {
			mentions = rows;
		},
		addressed: (rows: typeof addressed) => {
			addressed = rows;
		},
		profile: (row: unknown) => {
			profile = row;
		},
		chats: (handler: typeof chats) => {
			chats = handler;
		},
	};
}

test("chat-list-limit: an enforcing connector accepts a mixed DM and mention poll", async () => {
	const f = fixture();
	f.mentions([message("mention")]);
	f.addressed([message("dm")]);
	const read = await readTeams(undefined, NOW, signal, f.client);
	expect(read.items.map((item) => item.id)).toEqual(
		expect.arrayContaining(["teams:chat:c:dm", "teams:chat:c:mention"]),
	);
});

test("unsafe-search-frontier: all messages survive bounded polls using a saved cursor", async () => {
	const f = fixture();
	f.mentions([message("newest", NOW - 1)]);
	f.addressed(Array.from({ length: 60 }, (_, i) => message(`dm-${i}`, NOW - (i + 1) * 1000)));
	let cursor: string | undefined;
	const seen = new Set<string>();
	for (let poll = 0; poll < 4; poll += 1) {
		const read = await readTeams(cursor, NOW + poll, signal, f.client);
		cursor = read.cursor;
		for (const item of read.items) seen.add(item.id);
	}
	expect(seen.size).toBe(61);
	expect(seen.has("teams:chat:c:dm-59")).toBe(true);
});

test("messages beyond the connector's offset cap are eventually delivered", async () => {
	const f = fixture();
	f.mentions(Array.from({ length: 1100 }, (_, i) => message(`dense-${i}`, FLOOR + 1 + i * 70_000)));
	let cursor: string | undefined;
	const seen = new Set<string>();
	for (let poll = 0; poll < 70; poll += 1) {
		const read = await readTeams(cursor, NOW + poll, signal, f.client);
		expect(read.error).toBeUndefined();
		cursor = read.cursor;
		for (const item of read.items) seen.add(item.id);
	}
	expect(seen.size).toBe(1100);
});

test("a failed mention search does not block DMs or lose unread mentions", async () => {
	const f = fixture();
	f.mentions(Array.from({ length: 40 }, (_, i) => message(`mention-${i}`, NOW - (i + 1) * 1000)));
	f.addressed([message("dm")]);
	let fail = true;
	const client: McpToolClient = {
		async call(name, args) {
			if (fail && args.query === "isMentioned:true" && args.offset === 25)
				return { ok: false, reason: "temporary search failure" };
			return f.client.call(name, args);
		},
		close() {},
	};
	const first = await readTeams(undefined, NOW, signal, client);
	expect(first.items.map((item) => item.id)).toContain("teams:chat:c:dm");
	expect(first.error).toMatch(/temporary search failure/);
	fail = false;
	const next = await readTeams(first.cursor, NOW + 1, signal, client);
	const deliveredMentions = new Set(
		[...first.items, ...next.items].filter((item) => item.kind === "mention").map((item) => item.id),
	);
	expect(deliveredMentions.size).toBe(40);
	expect(next.error).toBeUndefined();
});

test("late-or-tied-arrival: reconciliation delivers unseen ids and storage retains the old decision", async () => {
	const f = fixture();
	f.mentions([message("known")]);
	const db = new DatabaseSync(":memory:");
	migrate(db);
	try {
		const first = await readTeams(undefined, NOW, signal, f.client);
		recordActivity(db, first.items, NOW);
		triageActivity(db, "desk", [first.items[0]!.id], { action: "pass", note: "already read" }, NOW);
		f.mentions([message("known"), message("tie"), message("late", NOW - 2000)]);
		let cursor = first.cursor;
		for (let poll = 0; poll < 4; poll += 1) {
			const read = await readTeams(cursor, NOW + 60_000 + poll, signal, f.client);
			cursor = read.cursor;
			recordActivity(db, read.items, NOW + poll);
		}
		const rows = activityPage(db, { source: "teams", limit: 10 });
		expect(rows.map((row) => row.id).sort()).toEqual(["teams:chat:c:known", "teams:chat:c:late", "teams:chat:c:tie"]);
		expect(rows.find((row) => row.id.endsWith(":known"))?.triage?.note).toBe("already read");
	} finally {
		db.close();
	}
});

test("reconciliation is bounded to 24 hours behind the completed frontier, without expiring unread downtime", async () => {
	const f = fixture();
	f.mentions([message("known")]);
	const first = await readTeams(undefined, NOW, signal, f.client);
	const afterDowntime = NOW + 2 * 86_400_000;
	f.mentions([message("during-downtime", NOW + 60_000)]);
	const catchup = await readTeams(first.cursor, afterDowntime, signal, f.client);
	expect(catchup.items.map((item) => item.id)).toContain("teams:chat:c:during-downtime");
	f.mentions([message("too-late", NOW), message("within-overlap", afterDowntime - 1000)]);
	const next = await readTeams(catchup.cursor, afterDowntime + 60_000, signal, f.client);
	expect(next.items.map((item) => item.id)).toContain("teams:chat:c:within-overlap");
	const latestMention = f.calls.filter((call) => call.args.query === "isMentioned:true").at(-1)!;
	expect(Date.parse(String(latestMention.args.afterDateTime))).toBeGreaterThanOrEqual(afterDowntime - 86_400_000);
});

test("chat-list-starvation: a ninth chat page is reached across polls with the saved pending page", async () => {
	const f = fixture();
	f.addressed([message("dm")]);
	f.chats((args) => {
		const page = Number(args.cursor ?? 0);
		return page === 8
			? text(chat)
			: text({ id: `group-${page}`, chatType: "group" }, { nextCursor: String(page + 1), moreResults: true });
	});
	let cursor: string | undefined;
	const ids = new Set<string>();
	for (let poll = 0; poll < 4; poll += 1) {
		const read = await readTeams(cursor, NOW + poll, signal, f.client);
		cursor = read.cursor;
		for (const item of read.items) ids.add(item.id);
	}
	expect(ids.has("teams:chat:c:dm")).toBe(true);
});

test("self-sender-identity: stable ids and email aliases exclude outgoing messages", async () => {
	const f = fixture();
	f.mentions([message("self-id", undefined, { from: { id: "me", displayName: "Me" } })]);
	f.addressed([
		message("self-upn", undefined, { from: { userPrincipalName: "ME@EXAMPLE.TEST" } }),
		message("incoming"),
	]);
	const read = await readTeams(undefined, NOW, signal, f.client);
	expect(read.error).toBeUndefined();
	expect(read.items.map((item) => item.id)).toEqual(["teams:chat:c:incoming"]);
});

test("incomplete-profile: missing recipient identity fails and repairing it recovers both message streams", async () => {
	const f = fixture();
	f.profile({ id: "me", mail: "  " });
	f.mentions([message("mention")]);
	f.addressed([message("dm", NOW - 5000)]);
	await expect(readTeams(undefined, NOW, signal, f.client)).rejects.toThrow(/recipient|profile|identity/i);
	f.profile(me);
	const recovered = await readTeams(undefined, NOW + 60_000, signal, f.client);
	expect(recovered.error).toBeUndefined();
	expect(recovered.items.map((item) => item.id).sort()).toEqual(["teams:chat:c:dm", "teams:chat:c:mention"]);
});

test.each([text({ id: "c" }), text({ moreResults: true }), text({ nextCursor: "same", moreResults: true })])(
	"invalid-classification-success: malformed classification or paging is an explicit retryable failure (%s)",
	async (response) => {
		const f = fixture();
		f.addressed([message("dm")]);
		f.chats(() => response);
		const failed = await readTeams(undefined, NOW, signal, f.client);
		expect(failed).toMatchObject({ error: expect.stringMatching(/chat|paging|continuation/i), items: [] });
		f.chats(() => text(chat));
		const retried = await readTeams(failed.cursor, NOW + 60_000, signal, f.client);
		expect(retried.error).toBeUndefined();
		expect(retried.items.map((item) => item.id)).toContain("teams:chat:c:dm");
	},
);

test("bootstrap-failure-window: a failed first read retains the original lower bound", async () => {
	const f = fixture();
	f.mentions([message("early", FLOOR + 1000)]);
	let fail = true;
	const client: McpToolClient = {
		async call(name, args) {
			if (fail && name === "chat_message_search") return { ok: false, reason: "temporary outage" };
			return f.client.call(name, args);
		},
		close() {},
	};
	const db = new DatabaseSync(":memory:");
	migrate(db);
	db.prepare("insert into preferences (key,value,updated_at) values ('activity-triage',?,0)").run(
		JSON.stringify({ teams: "list" }),
	);
	vi.spyOn(Date, "now").mockReturnValue(NOW);
	const poller = new ActivityPoller(
		db,
		(write) => write(() => {}),
		(_source, cursor, now, abort) => readTeams(cursor, now, abort, client),
	);
	try {
		await poller.poll();
		expect(activityHealth(db).find((row) => row.source === "teams")?.error).toMatch(/temporary outage/);
		fail = false;
		vi.spyOn(Date, "now").mockReturnValue(NOW + 60_000);
		await poller.poll();
		expect(activityPage(db, { source: "teams", limit: 10 }).map((row) => row.id)).toContain("teams:chat:c:early");
		expect(activityHealth(db).find((row) => row.source === "teams")?.error).toBeNull();
	} finally {
		db.close();
	}
});

test("inflight-cancel: a borrowed native connector cancels its session but remains usable", async () => {
	let started!: () => void;
	const starting = new Promise<void>((resolve) => {
		started = resolve;
	});
	const closed = vi.fn(async () => {});
	let stalled = true;
	const client = connector.openMcpToolClient("microsoft365", {
		serverUrl: () => "https://microsoft365.example.test/mcp",
		inspect: () => ({ status: "present" }),
		tokens: async () => ({ accessToken: "synthetic-private-token" }),
		connect: async () => ({
			callTool: async () => {
				if (!stalled) return { content: [{ type: "text", text: text(me) }] };
				started();
				return new Promise(() => {});
			},
			close: closed,
		}),
	});
	const abort = new AbortController();
	const read = readTeams(undefined, NOW, abort.signal, client);
	const checked = expect(read).rejects.toThrow(/cancel|abort/i);
	try {
		await starting;
		abort.abort();
		await checked;
		await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1), { timeout: 100 });
		stalled = false;
		expect(await client.call("get_me", {})).toMatchObject({ ok: true });
	} finally {
		client.close();
		await read.catch(() => {});
	}
});

test.each([true, false])(
	"inflight-cancel: the wait settles promptly and closes only an owned client (%s)",
	async (owned) => {
		const abort = new AbortController();
		let release!: () => void;
		const client: McpToolClient = {
			call: () =>
				new Promise((resolve) => {
					release = () => resolve({ ok: true, text: text(me) });
				}),
			close: vi.fn(),
		};
		vi.spyOn(connector, "openMcpToolClient").mockReturnValue(client);
		const read = readTeams(undefined, NOW, abort.signal, owned ? undefined : client);
		const checked = expect(read).rejects.toThrow(/cancel|abort/i);
		abort.abort();
		try {
			await Promise.race([
				checked,
				new Promise((_, reject) => setTimeout(() => reject(new Error("cancel did not settle")), 100)),
			]);
			expect(client.close).toHaveBeenCalledTimes(owned ? 1 : 0);
		} finally {
			release();
			await read.catch(() => {});
		}
	},
);
