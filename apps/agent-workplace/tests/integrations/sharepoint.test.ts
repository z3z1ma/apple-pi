import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { delegationText } from "../../src/backend/integrations/delegation.js";
import { openIntegrations } from "../../src/backend/integrations/index.js";
import type { McpToolClient } from "../../src/backend/integrations/mcp-connector.js";
import * as connector from "../../src/backend/integrations/mcp-connector.js";
import { openSharePoint } from "../../src/backend/integrations/sharepoint.js";

const calls: { name: string; args: Record<string, unknown> }[] = [];
const answers = new Map<string, { ok: true; text: string } | { ok: false; reason: string; signIn?: "microsoft365" }>();

function tools(): McpToolClient {
	return {
		async call(name, args) {
			calls.push({ name, args });
			return answers.get(name) ?? { ok: false, reason: "not stubbed" };
		},
		close() {},
	};
}

let stateDir = "";
afterEach(() => {
	calls.length = 0;
	answers.clear();
	vi.restoreAllMocks();
	if (stateDir) rmSync(stateDir, { recursive: true, force: true });
});

const PAGE_URI = "page:///sites/site-1/pages/page-1";
const FILE_URI = "file:///drive/item-1";
const SEARCH = [
	JSON.stringify({
		uri: PAGE_URI,
		name: null,
		summary: "<ddd/><c0>Runbook</c0> heat then quench<ddd/>",
		webUrl: "https://contoso.sharepoint.com/sites/Engineering/SitePages/Runbook.aspx",
		lastModifiedDateTime: "2026-10-01T00:00:00.000Z",
	}),
	JSON.stringify({
		uri: FILE_URI,
		name: "Holiday Policy.pdf",
		summary: "observed holidays",
		webUrl: "https://contoso.sharepoint.com/sites/HR/Shared Documents/Holiday Policy.pdf",
		lastModifiedDateTime: "2026-06-02T12:01:44.000Z",
	}),
	JSON.stringify({ moreResults: true, nextOffset: 25, totalResultCount: 40 }),
].join("\n");

const PAGE = JSON.stringify({
	title: "Release runbook",
	name: "Runbook.aspx",
	webUrl: "https://contoso.sharepoint.com/sites/Engineering/SitePages/Runbook.aspx",
	description: "Heat, then quench.",
	lastModifiedDateTime: "2026-10-01T00:00:00.000Z",
	canvasLayout: {
		horizontalSections: [
			{
				columns: [
					{
						webparts: [
							{ innerHtml: "<h1>Runbook</h1><p>Heat, then quench.</p><script>window.pwned=1</script>" },
							{
								serverProcessedContent: {
									htmlStrings: [{ value: "<h2>Steps</h2>" }],
								},
							},
						],
					},
				],
			},
		],
	},
});

test("search finds pages and documents, and a page read joins the recent shelf", async () => {
	stateDir = mkdtempSync(join(tmpdir(), "aw-sharepoint-"));
	answers.set("sharepoint_search", { ok: true, text: SEARCH });
	answers.set("read_resource", { ok: true, text: PAGE });
	const api = openIntegrations({
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false, reason: "no runtime" }), close() {} },
		sharePoint: tools,
		now: () => 1_700_000_000_000,
	});

	expect(await api.sharepointSearch("  ")).toEqual({ ok: true, pages: [], more: false });
	expect(calls).toEqual([]);

	const found = await api.sharepointSearch("runbook");
	expect(found.ok && found.more).toBe(true);
	expect(found.ok && found.pages).toEqual([
		{
			id: PAGE_URI,
			title: "Runbook",
			space: "Engineering",
			url: "https://contoso.sharepoint.com/sites/Engineering/SitePages/Runbook.aspx",
			excerpt: "…Runbook heat then quench…",
			lastModified: "2026-10-01T00:00:00.000Z",
			source: "sharepoint",
			form: "page",
		},
		{
			id: FILE_URI,
			title: "Holiday Policy",
			space: "HR",
			url: "https://contoso.sharepoint.com/sites/HR/Shared%20Documents/Holiday%20Policy.pdf",
			excerpt: "observed holidays",
			lastModified: "2026-06-02T12:01:44.000Z",
			source: "sharepoint",
			form: "document",
		},
	]);
	expect(calls[0]?.args.query).toBe("runbook");

	expect(await api.sharepointPage("mail:///messages/1")).toMatchObject({
		ok: false,
		reason: "That is not a SharePoint page or document.",
	});
	expect(calls.map((call) => call.name)).toEqual(["sharepoint_search"]);

	const page = await api.sharepointPage(PAGE_URI);
	expect(page.ok && page.page.html).toContain("<h1>Runbook</h1>");
	expect(page.ok && page.page.html).toContain("<h2>Steps</h2>");
	expect(page.ok && page.page.html).toContain("Heat, then quench.");
	expect(page.ok && page.page.page).toMatchObject({
		id: PAGE_URI,
		title: "Release runbook",
		source: "sharepoint",
		form: "page",
	});
	expect(api.libraryRecent().map((recent) => recent.id)).toEqual([PAGE_URI]);
	expect(statSync(join(stateDir, "agent-workplace-sharepoint-recent.json")).mode & 0o777).toBe(0o600);
	expect(calls.map((call) => [call.name, call.args.uri ?? call.args.query])).toEqual([
		["sharepoint_search", "runbook"],
		["read_resource", PAGE_URI],
	]);
	api.close();
});

test("closing one library connection ends its pending read without stopping another connection's searches", async () => {
	stateDir = mkdtempSync(join(tmpdir(), "aw-sharepoint-"));
	let endRead: (result: { ok: false; reason: string }) => void = () => {};
	let started: () => void = () => {};
	const reading = new Promise<void>((resolve) => {
		started = resolve;
	});
	const first: McpToolClient = {
		call: () =>
			new Promise((resolve) => {
				endRead = resolve;
				started();
			}),
		close: () => endRead({ ok: false, reason: "Microsoft 365 connector closed." }),
	};
	const second: McpToolClient = { call: async () => ({ ok: true, text: SEARCH }), close() {} };
	vi.spyOn(connector, "openMcpToolClient").mockReturnValue(second).mockReturnValueOnce(first);
	const options = {
		stateDir,
		snapshot: () => ({ connected: true, headquarters: [], characters: [] }),
		commands: { send: async () => ({ ok: false as const, reason: "no runtime" }), close() {} },
	};
	const a = openIntegrations(options);
	const b = openIntegrations(options);
	const pending = a.sharepointSearch("policy");
	await reading;
	expect(await b.sharepointSearch("runbook")).toMatchObject({ ok: true, pages: [{ id: PAGE_URI }, { id: FILE_URI }] });
	a.close();
	expect(await pending).toEqual({ ok: false, reason: "Microsoft 365 connector closed." });
	expect(await b.sharepointSearch("holiday")).toMatchObject({ ok: true, pages: [{ id: PAGE_URI }, { id: FILE_URI }] });
	b.close();
});

test("a document keeps its title and browser URL on the recent shelf and after reopening", async () => {
	stateDir = mkdtempSync(join(tmpdir(), "aw-sharepoint-"));
	const recentFile = join(stateDir, "recent.json");
	const sharepoint = openSharePoint(tools, recentFile, () => 5);
	answers.set("sharepoint_search", { ok: true, text: SEARCH });
	answers.set("read_resource", { ok: true, text: "Holiday list\nNew Year" });
	await sharepoint.search("holiday");
	const document = await sharepoint.page(FILE_URI);
	const ref = {
		id: FILE_URI,
		title: "Holiday Policy",
		url: "https://contoso.sharepoint.com/sites/HR/Shared%20Documents/Holiday%20Policy.pdf",
		space: "HR",
		source: "sharepoint",
		form: "document",
	};
	expect(document.ok && document.page.page).toMatchObject(ref);
	expect(sharepoint.recent()).toEqual([expect.objectContaining({ ...ref, openedAt: 5 })]);
	const reopened = openSharePoint(tools, recentFile, () => 10);
	const readAgain = await reopened.page(FILE_URI);
	expect(readAgain.ok && readAgain.page.page).toMatchObject(ref);
	expect(reopened.recent()).toEqual([expect.objectContaining({ ...ref, openedAt: 10 })]);
});

test.each([
	{ kind: "empty", text: "[]" },
	{
		kind: "outdated metadata for the same URI",
		text: JSON.stringify({
			uri: FILE_URI,
			name: "Outdated Policy.pdf",
			webUrl: "https://contoso.sharepoint.com/sites/HR/Outdated.pdf",
		}),
	},
])("an obsolete $kind search cannot replace a displayed document's metadata", async ({ text }) => {
	stateDir = mkdtempSync(join(tmpdir(), "aw-sharepoint-"));
	let finishOlder = (_result: { ok: true; text: string }) => {};
	const older = new Promise<{ ok: true; text: string }>((resolve) => {
		finishOlder = resolve;
	});
	const client: McpToolClient = {
		async call(name, args) {
			if (name === "read_resource") return { ok: true, text: "Holiday list" };
			if (args.query === "older") return older;
			return { ok: true, text: SEARCH };
		},
		close() {},
	};
	const recentFile = join(stateDir, "recent.json");
	const sharepoint = openSharePoint(() => client, recentFile);
	const pending = sharepoint.search("older");
	const displayed = await sharepoint.search("holiday");
	expect(displayed.ok && displayed.pages.some((page) => page.id === FILE_URI)).toBe(true);
	finishOlder({ ok: true, text });
	await pending;
	const ref = {
		id: FILE_URI,
		title: "Holiday Policy",
		url: "https://contoso.sharepoint.com/sites/HR/Shared%20Documents/Holiday%20Policy.pdf",
	};
	const opened = await sharepoint.page(FILE_URI);
	expect(opened.ok && opened.page.page).toMatchObject(ref);
	expect(sharepoint.recent()[0]).toMatchObject(ref);
	const reopened = openSharePoint(() => client, recentFile);
	const readAgain = await reopened.page(FILE_URI);
	expect(readAgain.ok && readAgain.page.page).toMatchObject(ref);
});

test("a new search updates metadata for a document already on the recent shelf", async () => {
	stateDir = mkdtempSync(join(tmpdir(), "aw-sharepoint-"));
	const sharepoint = openSharePoint(tools, join(stateDir, "recent.json"));
	answers.set("sharepoint_search", { ok: true, text: SEARCH });
	answers.set("read_resource", { ok: true, text: "Holiday list" });
	await sharepoint.search("holiday");
	await sharepoint.page(FILE_URI);
	answers.set("sharepoint_search", {
		ok: true,
		text: JSON.stringify({
			uri: FILE_URI,
			name: "Updated Policy.pdf",
			webUrl: "https://contoso.sharepoint.com/sites/HR/Updated.pdf",
		}),
	});
	await sharepoint.search("updated");
	const opened = await sharepoint.page(FILE_URI);
	const ref = { id: FILE_URI, title: "Updated Policy", url: "https://contoso.sharepoint.com/sites/HR/Updated.pdf" };
	expect(opened.ok && opened.page.page).toMatchObject(ref);
	expect(sharepoint.recent()[0]).toMatchObject(ref);
});

test("a document reads as text, and a signed-out connector is refused", async () => {
	stateDir = mkdtempSync(join(tmpdir(), "aw-sharepoint-"));
	const sharepoint = openSharePoint(tools, join(stateDir, "recent.json"), () => 5);
	answers.set("read_resource", { ok: true, text: "Holiday list\nNew Year" });
	const doc = await sharepoint.page(FILE_URI);
	expect(doc.ok && doc.page).toMatchObject({
		page: { id: FILE_URI, form: "document", source: "sharepoint" },
		html: "",
		text: "Holiday list\nNew Year",
	});

	answers.set("sharepoint_search", {
		ok: false,
		reason: "Sign in to the Microsoft 365 connector in Pi, then search again.",
		signIn: "microsoft365",
	});
	expect(await sharepoint.search("holiday")).toMatchObject({ ok: false, signIn: "microsoft365" });
	expect(calls.map((call) => call.name)).toEqual(["read_resource", "sharepoint_search"]);
});

test("an instruction about a SharePoint document names SharePoint, and a Confluence page stays Confluence", () => {
	expect(
		delegationText({
			to: "scribe",
			item: {
				kind: "page",
				id: FILE_URI,
				title: "Holiday Policy",
				url: "https://contoso.sharepoint.com/sites/HR/Holiday.pdf",
				source: "sharepoint",
				form: "document",
			},
			ask: "summarise",
		}),
	).toContain('the SharePoint document "Holiday Policy"');
	expect(
		delegationText({
			to: "scribe",
			item: { kind: "page", id: "11", title: "Runbook", url: "https://acme.atlassian.net/wiki/pages/11" },
			ask: "summarise",
		}),
	).toContain('the Confluence page "Runbook"');
});
