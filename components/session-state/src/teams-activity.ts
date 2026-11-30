import { waitFor } from "../../../apps/agent-workplace/src/backend/integrations/mcp-call.js";
import {
	type McpToolClient,
	openMcpToolClient,
} from "../../../apps/agent-workplace/src/backend/integrations/mcp-connector.js";
import type { ActivityItem } from "./activity.js";
import type { SourceRead } from "./activity-sources.js";

export type { McpToolClient };

const FIRST_LOOK_MS = 24 * 3_600_000;
const EXCERPT_MAX = 280;
const SEARCH_PAGES = 2;
const PAGE_LIMIT = 25;
const CHAT_PAGES = 8;
const MAX_OFFSET = 1000;
const NOTES_CHAT = "48:notes";
const READS = new Set(["get_me", "chat_message_search", "teams_list_chats"]);

type Row = Record<string, unknown>;
interface Range {
	from: number;
	to: number;
	offset: number;
}
interface ListedChat {
	id: string;
	chatType: "oneOnOne" | "group" | "meeting";
	topic?: string;
	members: Person[];
}
interface Pending {
	hits: Row[];
	next?: number;
	chatCursor?: string;
	chats: ListedChat[];
}
interface Stream {
	frontier: number;
	ranges: Range[];
	pending?: Pending;
}
interface Cursor {
	version: 2;
	floor: number;
	scope?: string;
	mentions: Stream;
	addressed: Stream;
}

export function initialTeamsCursor(now: number): string {
	const floor = now - FIRST_LOOK_MS;
	return JSON.stringify(freshCursor(floor, now));
}

function freshCursor(floor: number, now: number): Cursor {
	const stream = (): Stream => ({ frontier: floor, ranges: [{ from: floor, to: now + 1, offset: 0 }] });
	return { version: 2, floor, mentions: stream(), addressed: stream() };
}

function parseCursor(cursor: string | undefined, now: number): Cursor {
	if (!cursor) return freshCursor(now - FIRST_LOOK_MS, now);
	const old = Date.parse(cursor);
	if (Number.isFinite(old)) return freshCursor(Math.min(old, now - FIRST_LOOK_MS), now);
	try {
		const value = JSON.parse(cursor) as Cursor;
		if (value.version !== 2 || !Number.isFinite(value.floor)) throw new Error();
		for (const stream of [value.mentions, value.addressed]) {
			if (!stream || !Number.isFinite(stream.frontier) || !Array.isArray(stream.ranges)) throw new Error();
			for (const range of stream.ranges) {
				if (
					!Number.isFinite(range.from) ||
					!Number.isFinite(range.to) ||
					range.to <= range.from ||
					!Number.isInteger(range.offset) ||
					range.offset < 0
				)
					throw new Error();
			}
			if (stream.pending && (!Array.isArray(stream.pending.hits) || !Array.isArray(stream.pending.chats)))
				throw new Error();
		}
		return value;
	} catch {
		throw new Error("Teams has an unreadable paging cursor; no progress was discarded.");
	}
}

const redact = (reason: string) =>
	reason
		.replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
		.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted]")
		.slice(0, 240);

const excerpt = (value: unknown) => {
	const flat = (text(value) ?? "").replace(/\s+/g, " ").trim();
	return flat ? (flat.length > EXCERPT_MAX ? `${flat.slice(0, EXCERPT_MAX)}\u2026` : flat) : null;
};
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const lower = (value: unknown) => (text(value) ?? "").trim().toLowerCase();
const object = (value: unknown): Row | undefined =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : undefined;

function jsonValues(input: string): unknown[] {
	const values: unknown[] = [];
	let start = 0;
	let depth = 0;
	let quoted = false;
	let escaped = false;
	try {
		for (let i = 0; i < input.length; i += 1) {
			const char = input[i];
			if (!depth && /\s/.test(char!)) {
				start = i + 1;
				continue;
			}
			if (quoted) {
				if (escaped) escaped = false;
				else if (char === "\\") escaped = true;
				else if (char === '"') quoted = false;
			} else if (char === '"') quoted = true;
			else if (char === "{" || char === "[") depth += 1;
			else if (char === "}" || char === "]") {
				depth -= 1;
				if (depth === 0) {
					const parsed = JSON.parse(input.slice(start, i + 1));
					values.push(...(Array.isArray(parsed) ? parsed : [parsed]));
					start = i + 1;
				}
			} else if (!depth) throw new Error();
		}
		if (input.slice(start).trim() || depth || quoted) throw new Error();
		return values;
	} catch {
		throw new Error("Teams returned an unreadable result.");
	}
}

interface Page {
	rows: Row[];
	nextOffset?: number;
	nextCursor?: string;
	more: boolean;
}

function split(input: string): Page {
	const page: Page = { rows: [], more: false };
	for (const value of jsonValues(input)) {
		const row = object(value);
		if (!row) throw new Error("Teams returned an unreadable result.");
		if ("moreResults" in row || "nextOffset" in row || "nextCursor" in row) {
			if (row.moreResults !== undefined && typeof row.moreResults !== "boolean")
				throw new Error("Teams returned invalid paging metadata.");
			page.more = row.moreResults === true || row.nextOffset !== undefined || row.nextCursor !== undefined;
			if (row.nextOffset !== undefined) {
				if (!Number.isInteger(row.nextOffset) || Number(row.nextOffset) < 0)
					throw new Error("Teams returned invalid paging offset.");
				page.nextOffset = Number(row.nextOffset);
			}
			if (row.nextCursor !== undefined) {
				if (!text(row.nextCursor)?.trim()) throw new Error("Teams returned invalid chat continuation.");
				page.nextCursor = text(row.nextCursor);
			}
		} else page.rows.push(row);
	}
	return page;
}

function cancelled(signal: AbortSignal) {
	if (signal.aborted) throw new Error("Teams read was cancelled.");
}

async function tool(client: McpToolClient, name: string, args: Row, signal: AbortSignal): Promise<Page> {
	if (!READS.has(name)) throw new Error(`Teams reader does not call ${name}.`);
	cancelled(signal);
	const result = await waitFor(client.call(name, args, { signal }), signal);
	cancelled(signal);
	if (!result.ok) {
		if (result.signIn) throw new Error("Teams is not signed in: sign in to the microsoft365 connector in Pi.");
		throw new Error(`Teams read failed: ${redact(result.reason)}`);
	}
	return split(result.text);
}

interface Person {
	id?: string;
	displayName?: string;
	mail?: string;
	userPrincipalName?: string;
	email?: string;
}
const addresses = (who: Person) => [who.email, who.mail, who.userPrincipalName].map(lower).filter(Boolean);
const samePerson = (who: Person, me: Person) =>
	Boolean(lower(who.id) && lower(who.id) === lower(me.id)) ||
	addresses(who).some((email) => addresses(me).includes(email));
const person = (value: unknown) => object(value) as Person | undefined;
const channelConversation = (hit: Row) => {
	const raw = text(hit.channelUri) ?? text(hit.uri) ?? "";
	let decoded = raw;
	try {
		decoded = decodeURIComponent(raw);
	} catch {}
	const match = /\/teams\/([^/]+)\/channels\/([^/]+)/.exec(decoded);
	return match ? `teams:channel:${match[1]}/${match[2]}` : undefined;
};

function incoming(hit: Row, me: Person): boolean {
	const from = person(hit.from);
	if (!from || hit.chatId === NOTES_CHAT) return false;
	if (!lower(from.id) && !addresses(from).length) throw new Error("Teams returned an indeterminate sender identity.");
	return !samePerson(from, me);
}

function activity(hit: Row, kind: "mention" | "dm", chats: ListedChat[], me: Person): ActivityItem | undefined {
	const at = Date.parse(text(hit.createdDateTime) ?? "");
	const id = text(hit.id);
	if (!id || !Number.isFinite(at)) throw new Error("Teams returned an invalid message identity or date.");
	if (!incoming(hit, me)) return undefined;
	const channel = channelConversation(hit);
	const chatId = text(hit.chatId);
	const chat = chats.find((row) => row.id === chatId);
	if (kind === "dm" && (channel || chat?.chatType !== "oneOnOne")) return undefined;
	if (chat?.chatType === "oneOnOne" && chat.members.length === 1 && samePerson(chat.members[0]!, me)) return undefined;
	const conversation = channel ?? (chatId ? `teams:chat:${chatId}` : undefined);
	if (!conversation) throw new Error("Teams returned a message without a conversation.");
	const other = chat?.members.find((who) => !samePerson(who, me));
	return {
		id: `${conversation}:${id}`,
		source: "teams",
		kind,
		conversation,
		title: channel
			? text(hit.subject) || "Teams channel"
			: kind === "dm"
				? other?.displayName || person(hit.from)?.displayName || "Direct message"
				: chat?.topic || "Teams chat",
		actor: person(hit.from)?.displayName ?? null,
		url: text(hit.webUrl) ?? null,
		excerpt: excerpt(hit.summary),
		at,
		direct: true,
	};
}

async function classify(
	client: McpToolClient,
	pending: Pending,
	me: Person,
	signal: AbortSignal,
	budget: { left: number },
): Promise<boolean> {
	const wanted = new Set(
		pending.hits.filter((hit) => incoming(hit, me) && !channelConversation(hit)).map((hit) => text(hit.chatId)),
	);
	if (wanted.has(undefined)) throw new Error("Teams returned a chat message without a chat id.");
	const unknown = () => [...wanted].some((id) => !pending.chats.some((chat) => chat.id === id));
	while (unknown() && budget.left > 0) {
		budget.left -= 1;
		const page = await tool(
			client,
			"teams_list_chats",
			{ limit: PAGE_LIMIT, ...(pending.chatCursor ? { cursor: pending.chatCursor } : {}) },
			signal,
		);
		const chats: ListedChat[] = [];
		for (const row of page.rows) {
			if (!text(row.id) || !["oneOnOne", "group", "meeting"].includes(String(row.chatType)))
				throw new Error("Teams returned malformed chat classification.");
			if (wanted.has(text(row.id)))
				chats.push({
					id: text(row.id)!,
					chatType: row.chatType as ListedChat["chatType"],
					topic: text(row.topic),
					members: Array.isArray(row.members)
						? row.members.map(person).filter((who): who is Person => Boolean(who))
						: [],
				});
		}
		if (page.more && (!page.nextCursor || page.nextCursor === pending.chatCursor))
			throw new Error("Teams chat continuation did not progress.");
		pending.chats.push(...chats);
		if (!page.more && unknown()) {
			pending.chatCursor = undefined;
			throw new Error("Teams chat classification is incomplete; retrying discovery.");
		}
		pending.chatCursor = page.nextCursor;
	}
	return !unknown();
}

async function readStream(
	client: McpToolClient,
	stream: Stream,
	floor: number,
	now: number,
	me: Person,
	kind: "mention" | "dm",
	signal: AbortSignal,
): Promise<ActivityItem[]> {
	if (!stream.ranges.length)
		stream.ranges.push({
			from: Math.max(floor, stream.frontier - FIRST_LOOK_MS),
			to: Math.max(now + 1, stream.frontier),
			offset: 0,
		});
	const items: ActivityItem[] = [];
	const budget = { left: CHAT_PAGES };
	for (let calls = 0; calls < SEARCH_PAGES; ) {
		const range = stream.ranges[0];
		if (!range) break;
		if (!stream.pending) {
			if (range.offset > MAX_OFFSET) {
				if (range.to - range.from <= 1)
					throw new Error("Teams search offset cap exceeded in one millisecond; progress is retained.");
				const mid = Math.floor((range.from + range.to) / 2);
				stream.ranges.splice(0, 1, { from: range.from, to: mid, offset: 0 }, { from: mid, to: range.to, offset: 0 });
				continue;
			}
			calls += 1;
			const page = await tool(
				client,
				"chat_message_search",
				{
					query: kind === "mention" ? "isMentioned:true" : "*",
					...(kind === "dm" ? { recipient: addresses(me)[0] } : {}),
					afterDateTime: new Date(range.from).toISOString(),
					beforeDateTime: new Date(range.to).toISOString(),
					offset: range.offset,
					limit: PAGE_LIMIT,
				},
				signal,
			);
			if (page.more && (page.nextOffset === undefined || page.nextOffset <= range.offset))
				throw new Error("Teams search continuation did not progress.");
			for (const hit of page.rows) {
				const at = Date.parse(text(hit.createdDateTime) ?? "");
				if (!text(hit.id) || !Number.isFinite(at) || at < range.from || at >= range.to)
					throw new Error("Teams returned a message outside the search interval.");
			}
			stream.pending = { hits: page.rows, next: page.nextOffset, chats: [] };
		}
		const pending = stream.pending;
		if (kind === "dm" && !(await classify(client, pending, me, signal, budget))) break;
		const batch = pending.hits
			.map((hit) => activity(hit, kind, pending.chats, me))
			.filter((item): item is ActivityItem => Boolean(item));
		items.push(...batch);
		if (pending.next === undefined) {
			stream.frontier = Math.max(stream.frontier, range.to);
			stream.ranges.shift();
		} else range.offset = pending.next;
		delete stream.pending;
	}
	return items;
}

export async function readTeams(
	cursor: string | undefined,
	now: number,
	signal: AbortSignal,
	client?: McpToolClient,
): Promise<SourceRead> {
	cancelled(signal);
	const state = parseCursor(cursor, now);
	const using = client ?? openMcpToolClient("microsoft365");
	try {
		const profile = await tool(using, "get_me", {}, signal);
		const me = person(profile.rows[0]);
		if (!me || !addresses(me).length) throw new Error("Teams profile has no usable recipient identity.");
		const scope = lower(me.id) || addresses(me)[0]!;
		if (state.scope && state.scope !== scope)
			throw new Error("Teams account changed; saved paging belongs to another identity.");
		state.scope = scope;
		const items: ActivityItem[] = [];
		const errors: string[] = [];
		for (const [key, kind] of [
			["mentions", "mention"],
			["addressed", "dm"],
		] as const) {
			const checkpoint = structuredClone(state[key]);
			try {
				items.push(...(await readStream(using, state[key], state.floor, now, me, kind, signal)));
			} catch (error) {
				cancelled(signal);
				state[key] = checkpoint;
				errors.push(redact((error as Error).message));
			}
		}
		const unique = new Map<string, ActivityItem>();
		for (const item of items) if (!unique.has(item.id)) unique.set(item.id, item);
		return {
			items: [...unique.values()],
			cursor: JSON.stringify(state),
			...(errors.length ? { error: errors.join("; ") } : {}),
		};
	} finally {
		if (!client) using.close();
	}
}
