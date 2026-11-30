import { expect, test } from "vitest";
import { placeOf } from "../src/activity.js";
import { type McpToolClient, readTeams } from "../src/teams-activity.js";

const NOW = Date.parse("2026-11-25T21:00:00.000Z");
const SINCE = "2026-11-24T21:00:00.000Z";
const signal = new AbortController().signal;

const me = {
	id: "me",
	displayName: "Alex Example",
	mail: "alex@acme.test",
	userPrincipalName: "alex@acme.test",
};

const hit = (fields: Record<string, unknown>) => ({
	id: "m1",
	chatId: "19:dm",
	createdDateTime: "2026-11-25T20:00:00.000Z",
	from: { displayName: "Ana", email: "ana@acme.test" },
	summary: "hello",
	webUrl: "https://teams.microsoft.com/l/message/19:dm/m1",
	...fields,
});

const chat = (fields: Record<string, unknown>) => ({
	id: "19:dm",
	chatType: "oneOnOne",
	members: [
		{ displayName: "Alex Example", email: "alex@acme.test" },
		{ displayName: "Ana", email: "ana@acme.test" },
	],
	...fields,
});

const textOf = (...values: unknown[]) => values.map((value) => JSON.stringify(value)).join("");

function fake(handler: (name: string, args: Record<string, unknown>) => string) {
	const calls: { name: string; args: Record<string, unknown> }[] = [];
	const client: McpToolClient = {
		async call(name, args) {
			calls.push({ name, args });
			return { ok: true, text: handler(name, args) };
		},
		close() {},
	};
	return { calls, client };
}

const quietChats = () => textOf({ id: "other", chatType: "group" });

test("signed out stops before any search", async () => {
	const calls: string[] = [];
	const client: McpToolClient = {
		async call(name) {
			calls.push(name);
			return { ok: false, reason: "signed out", signIn: "microsoft365" };
		},
		close() {},
	};
	await expect(readTeams(undefined, NOW, signal, client)).rejects.toThrow(/sign in to the microsoft365 connector/);
	expect(calls).toEqual(["get_me"]);
});

test("a failed read keeps the reason and strips a token", async () => {
	const { client } = fake((name) => (name === "get_me" ? textOf(me) : ""));
	const failing: McpToolClient = {
		async call(name, args) {
			if (name === "get_me") return client.call(name, args);
			return { ok: false, reason: "nope Bearer secret.token eyJhbGciOi.payload.signature" };
		},
		close() {},
	};
	const read = await readTeams(undefined, NOW, signal, failing);
	expect(read.error).toMatch(/Teams read failed: nope Bearer \[redacted\] \[redacted\]/);
	expect(read.items).toEqual([]);
});

test("one-to-one chats are addressed, group chatter is not, and mentions are", async () => {
	const { client } = fake((name, args) => {
		if (name === "get_me") return textOf(me);
		if (name === "chat_message_search" && args.offset === 25) return textOf();
		if (name === "chat_message_search" && args.query === "isMentioned:true") {
			return textOf(
				hit({
					id: "mention",
					chatId: "19:group",
					summary: "Alex please look",
					createdDateTime: "2026-11-25T18:00:00.000Z",
				}),
				hit({
					id: "channel",
					chatId: undefined,
					channelUri: "teams:///teams/team%3A1/channels/chan%3A2/messages/channel",
					subject: "Ops",
					summary: "Alex the channel needs you",
					createdDateTime: "2026-11-25T19:00:00.000Z",
					webUrl: "https://teams.microsoft.com/l/message/channel",
				}),
				{ nextOffset: 25, moreResults: true },
			);
		}
		if (name === "chat_message_search") {
			expect(args.recipient).toBe("alex@acme.test");
			expect(args.afterDateTime).toBe(SINCE);
			return textOf(
				hit({ id: "dm", createdDateTime: "2026-11-25T20:00:00.000Z" }),
				hit({ id: "mine", from: { displayName: "Alex Example", email: "Alex@Acme.test" } }),
				hit({ id: "group", chatId: "19:group", summary: "happy thanksgiving everyone" }),
				hit({ id: "notes", chatId: "48:notes", summary: "note to self from someone" }),
				hit({ id: "system", from: null }),
				hit({ id: "boundary", createdDateTime: SINCE }),
			);
		}
		return textOf(chat({}), chat({ id: "19:group", chatType: "group", topic: "Ops chat", members: [] }));
	});
	const read = await readTeams(undefined, NOW, signal, client);
	expect(read.items.map((item) => [item.kind, item.conversation, item.title, item.direct])).toEqual([
		["mention", "teams:chat:19:group", "Teams chat", true],
		["mention", "teams:channel:team:1/chan:2", "Ops", true],
		["dm", "teams:chat:19:dm", "Ana", true],
		["dm", "teams:chat:19:dm", "Ana", true],
	]);
	expect(read.items[2]).toMatchObject({
		id: "teams:chat:19:dm:dm",
		actor: "Ana",
		url: "https://teams.microsoft.com/l/message/19:dm/m1",
		excerpt: "hello",
		at: Date.parse("2026-11-25T20:00:00.000Z"),
		source: "teams",
	});
	expect(read.error).toBeUndefined();
	expect(placeOf("teams:chat:19:group")).toBe("teams:chat:19:group");
	expect(placeOf("teams:channel:team:1/chan:2")).toBe("teams:channel:team:1/chan:2");
});

test("an unlisted chat reports an error and its message is recovered when discovery is repaired", async () => {
	let repaired = false;
	const done = fake((name, args) => {
		if (name === "get_me") return textOf(me);
		if (name === "chat_message_search" && args.query === "*")
			return textOf(hit({ id: "later", chatId: "19:missing", createdDateTime: "2026-11-25T20:30:00.000Z" }));
		if (name === "teams_list_chats") return repaired ? textOf(chat({ id: "19:missing" })) : quietChats();
		return "";
	});
	const failed = await readTeams(undefined, NOW, signal, done.client);
	expect(failed.items).toEqual([]);
	expect(failed.error).toMatch(/classification is incomplete/);
	repaired = true;
	const retried = await readTeams(failed.cursor, NOW + 60_000, signal, done.client);
	expect(retried.error).toBeUndefined();
	expect(retried.items.map((item) => item.id)).toContain("teams:chat:19:missing:later");
});

test("the legacy timestamp cursor replays its boundary for identity-based storage deduplication", async () => {
	const { client } = fake((name, args) => {
		if (name === "get_me") return textOf(me);
		if (name === "chat_message_search" && args.query === "*")
			return textOf(
				hit({ createdDateTime: "2026-11-25T20:00:00.000Z" }),
				hit({ id: "new", createdDateTime: "2026-11-25T20:05:00.000Z" }),
			);
		if (name === "teams_list_chats") return textOf(chat({}));
		return "";
	});
	const read = await readTeams("2026-11-25T20:00:00.000Z", NOW, signal, client);
	expect(read.items.map((item) => item.id)).toEqual(["teams:chat:19:dm:m1", "teams:chat:19:dm:new"]);
	expect(read.error).toBeUndefined();
});

test("a long excerpt is shortened and an unreadable body fails closed", async () => {
	const long = fake((name, args) => {
		if (name === "get_me") return textOf(me);
		if (name === "chat_message_search" && args.query === "*")
			return textOf(hit({ summary: `${"word ".repeat(80)}tail` }));
		if (name === "teams_list_chats") return textOf(chat({}));
		return "";
	});
	const read = await readTeams(undefined, NOW, signal, long.client);
	expect(read.items[0]?.excerpt?.endsWith("\u2026")).toBe(true);
	expect(read.items[0]?.excerpt?.includes("tail")).toBe(false);
	const broken: McpToolClient = {
		async call() {
			return { ok: true, text: "not-json" };
		},
		close() {},
	};
	await expect(readTeams(undefined, NOW, signal, broken)).rejects.toThrow(/unreadable/);
});
