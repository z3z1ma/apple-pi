import { expect, test } from "vitest";
import type { McpToolClient } from "../../../apps/agent-workplace/src/backend/integrations/mcp-connector.js";
import { readOutlook, readOutlookCalendar } from "../src/activity-sources.js";
import { outlookStart } from "../src/outlook-time.js";

const NOW = Date.parse("2026-11-02T15:00:00Z");
function client(
	answer: (name: string, args: Record<string, unknown>) => unknown[] | Promise<unknown[]>,
): McpToolClient {
	return {
		call: async (name, args) => ({
			ok: true,
			text: (await answer(name, args)).map((row) => JSON.stringify(row)).join("\n"),
		}),
		close() {},
	};
}
const signal = new AbortController().signal;
const profile = { mail: "ada@example.test" };
function message(i: number, at = NOW - i * 1000) {
	return {
		id: `m${i}`,
		sender: "sam@example.test",
		recipients: [profile.mail],
		receivedDateTime: new Date(at).toISOString(),
	};
}

test("mail drains all pages before advancing the watermark", async () => {
	const all = Array.from({ length: 60 }, (_, i) => message(i));
	const fake = client((name, args) => {
		if (name === "get_me") return [profile];
		const offset = Number(args.offset ?? 0);
		return [...all.slice(offset, offset + 25), { moreResults: offset + 25 < all.length, nextOffset: offset + 25 }];
	});
	const read = await readOutlook(undefined, NOW, signal, fake);
	expect(new Set(read.items.map((row) => row.id)).size).toBe(60);
});

test("mail retains a bounded overlap for equal timestamps and later indexing", async () => {
	let delayed = false;
	const fake = client((name, args) => {
		if (name === "get_me") return [profile];
		const after = Date.parse(String(args.afterDateTime));
		return [message(1, NOW - 10_000), ...(delayed ? [message(2, NOW - 10_000), message(3, NOW - 20_000)] : [])].filter(
			(row) => Date.parse(row.receivedDateTime) > after,
		);
	});
	const first = await readOutlook(undefined, NOW, signal, fake);
	delayed = true;
	const next = await readOutlook(first.cursor, NOW + 1000, signal, fake);
	expect(next.items.map((row) => row.id)).toContain("outlook:m2");
	expect(next.items.map((row) => row.id)).toContain("outlook:m3");
});

test("an empty successful profile cannot advance mail progress", async () => {
	let searches = 0;
	const fake = client((name) => {
		if (name === "get_me") return [{}];
		searches++;
		return [message(1)];
	});
	await expect(readOutlook(undefined, NOW, signal, fake)).rejects.toThrow(/identity/);
	expect(searches).toBe(0);
});

test.each(["mail", "calendar"])("cancellation during profile prevents subsequent searches: %s", async (source) => {
	const reader = source === "mail" ? readOutlook : readOutlookCalendar;
	let entered!: () => void;
	const started = new Promise<void>((resolve) => {
		entered = resolve;
	});
	let release!: (value: unknown[]) => void;
	let searches = 0;
	const fake = client(async (name) => {
		if (name === "get_me") {
			entered();
			return new Promise((resolve) => {
				release = resolve;
			});
		}
		searches++;
		return [];
	});
	const abort = new AbortController();
	const read = reader(undefined, NOW, abort.signal, fake);
	await started;
	abort.abort();
	release([profile]);
	await expect(read).rejects.toThrow();
	expect(searches).toBe(0);
});

const meeting = {
	id: "meeting",
	subject: "Schedule",
	summary: "Original agenda",
	attendees: [profile.mail],
	showAs: "busy",
	start: { dateTime: "2026-11-02T10:30:00.0000000", timeZone: "Eastern Standard Time" },
	end: { dateTime: "2026-11-02T11:30:00.0000000", timeZone: "Eastern Standard Time" },
};

test("a long meeting beginning in 30 minutes is reminded using its Windows time zone", async () => {
	const read = await readOutlookCalendar(
		undefined,
		NOW,
		signal,
		client((name, args) =>
			name === "get_me"
				? [profile]
				: (args.beforeDateTime === "in 1 hour" ? NOW + 60 * 60_000 : Date.parse(String(args.beforeDateTime))) <
						NOW + 90 * 60_000
					? []
					: [meeting],
		),
	);
	expect(read.items.filter((row) => row.kind === "starting_soon")).toHaveLength(1);
});

test("calendar summary changes and a return to a previous state have distinct transition ids", async () => {
	let summary = "A";
	const fake = client((name) => (name === "get_me" ? [profile] : [{ ...meeting, summary }]));
	const first = await readOutlookCalendar(undefined, NOW, signal, fake);
	const ids: string[] = [];
	let cursor = first.cursor;
	for (const text of ["B", "C", "B"]) {
		summary = text;
		const next = await readOutlookCalendar(cursor, NOW, signal, fake);
		const changed = next.items.filter((row) => row.kind === "changed");
		expect(changed).toHaveLength(1);
		ids.push(changed[0]!.id);
		cursor = next.cursor;
	}
	expect(new Set(ids).size).toBe(3);
});

test("an old meeting entering a rolling range is first observed, not claimed newly added", async () => {
	let show = false;
	const fake = client((name) =>
		name === "get_me"
			? [profile]
			: show
				? [{ ...meeting, start: { dateTime: "2026-11-09T15:30:00Z", timeZone: "UTC" } }]
				: [],
	);
	const first = await readOutlookCalendar(undefined, NOW, signal, fake);
	show = true;
	const next = await readOutlookCalendar(first.cursor, NOW + 60_000, signal, fake);
	expect(next.items.find((row) => row.kind === "first_seen")?.direct).toBe(false);
	expect(next.items.some((row) => row.kind === "added")).toBe(false);
});

test("Outlook local time conversion handles IANA, Windows, explicit offsets and DST", () => {
	expect(outlookStart(meeting.start)).toBe(NOW + 30 * 60_000);
	expect(outlookStart({ dateTime: "2026-07-02T10:30:00", timeZone: "America/New_York" })).toBe(
		Date.parse("2026-07-02T14:30:00Z"),
	);
	expect(outlookStart({ dateTime: "2026-07-02T10:30:00-04:00" })).toBe(Date.parse("2026-07-02T14:30:00Z"));
});
