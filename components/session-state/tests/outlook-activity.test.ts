import { expect, test } from "vitest";
import type { McpToolClient } from "../../../apps/agent-workplace/src/backend/integrations/mcp-connector.js";
import { OUTSIDE_SOURCES } from "../../../apps/agent-workplace/src/world.js";
import { ACTIVITY_SOURCES } from "../src/activity.js";
import { readOutlook, readOutlookCalendar } from "../src/activity-sources.js";

const NOW = new Date(2026, 10, 2, 15, 0, 0).getTime();
const signal = new AbortController().signal;

function client(answer: (name: string, args: Record<string, unknown>) => unknown[]): McpToolClient {
	return {
		async call(name, args) {
			return {
				ok: true,
				text: answer(name, args)
					.map((row) => JSON.stringify(row))
					.join("\n"),
			};
		},
		close() {},
	};
}

const me = { mail: "ada@example.test", displayName: "Ada" };

test("Outlook mail keeps mail to him and skips his own and automated senders", async () => {
	const since = NOW - 60_000;
	const read = await readOutlook(
		String(since),
		NOW,
		signal,
		client((name) => {
			if (name === "get_me") return [me];
			return [
				{
					id: "mine",
					subject: "Note to self",
					sender: "ada@example.test",
					recipients: ["ada@example.test"],
					receivedDateTime: new Date(NOW - 10_000).toISOString(),
				},
				{
					id: "bot",
					subject: "Build failed",
					sender: "noreply@github.com",
					senderName: "GitHub",
					recipients: ["ada@example.test"],
					receivedDateTime: new Date(NOW - 20_000).toISOString(),
					summary: "main failed",
					webLink: "https://outlook.office365.com/mail/bot",
				},
				{
					id: "ask",
					subject: "Can you review",
					sender: "sam@example.test",
					senderName: "Sam",
					recipients: ["ada@example.test"],
					receivedDateTime: new Date(NOW - 30_000).toISOString(),
					summary: "please look",
					webLink: "https://outlook.office365.com/mail/ask",
				},
				{
					id: "copy",
					subject: "FYI",
					sender: "jo@example.test",
					senderName: "Jo",
					recipients: ["other@example.test"],
					receivedDateTime: new Date(NOW - 40_000).toISOString(),
				},
				{ moreResults: false },
			];
		}),
	);
	expect(read.items.map((item) => [item.id, item.kind, item.direct])).toEqual([
		["outlook:ask", "email", true],
		["outlook:copy", "cc", false],
	]);
	expect(read.items[0]?.actor).toBe("Sam");
	expect(Number(read.cursor)).toBe(NOW - 10_000);
});

test("Outlook calendar baselines the first read and reports only a real later change", async () => {
	const event = {
		id: "evt-1",
		subject: "Standup",
		organizerName: "Sam",
		attendees: ["ada@example.test"],
		start: { dateTime: new Date(NOW + 30 * 60_000).toISOString(), timeZone: "UTC" },
		end: { dateTime: new Date(NOW + 90 * 60_000).toISOString() },
		isOrganizer: false,
		isCancelled: false,
		showAs: "busy",
		webLink: "https://outlook.office365.com/calendar/evt-1",
	};
	const answer = (changed: boolean) => (name: string, args: Record<string, unknown>) => {
		if (name === "get_me") return [me];
		if (args.beforeDateTime === "tomorrow") return [event, { moreResults: false }];
		return [{ ...event, subject: changed ? "Standup moved" : event.subject }, { moreResults: false }];
	};
	const first = await readOutlookCalendar(undefined, NOW, signal, client(answer(false)));
	expect(first.items.map((item) => item.kind).sort()).toEqual(["agenda", "starting_soon"]);
	expect(first.items.find((item) => item.kind === "starting_soon")?.direct).toBe(true);
	const second = await readOutlookCalendar(first.cursor, NOW + 60_000, signal, client(answer(false)));
	expect(second.items.map((item) => item.kind)).toEqual(["starting_soon"]);
	const third = await readOutlookCalendar(second.cursor, NOW + 120_000, signal, client(answer(true)));
	expect(third.items.map((item) => item.kind)).toContain("changed");
	expect(third.items.find((item) => item.kind === "changed")?.direct).toBe(false);
});

test("a signed-out connector fails the read without an item", async () => {
	const signedOut: McpToolClient = {
		async call() {
			return { ok: false, reason: "Microsoft 365 is not signed in.", signIn: "microsoft365" };
		},
		close() {},
	};
	await expect(readOutlook(undefined, NOW, signal, signedOut)).rejects.toThrow(/not signed in/);
});

test("Outlook sources are offered beside the Google ones", () => {
	expect(new Set(OUTSIDE_SOURCES)).toEqual(new Set(ACTIVITY_SOURCES));
	expect(ACTIVITY_SOURCES).toContain("outlook");
	expect(ACTIVITY_SOURCES).toContain("outlook-calendar");
});
