import { existsSync, readFileSync } from "node:fs";
import type { ConfluencePage, ConfluencePageRef, Outcome, RecentPage } from "../../integrations.js";
import { writePrivate } from "./credentials.js";
import type { McpToolClient } from "./mcp-connector.js";

const SEARCH_MAX = 25;
const RECENT_MAX = 30;
const BODY_MAX = 100_000;
const EXCERPT_MAX = 180;

export interface SharePoint {
	search(text: string): Promise<Outcome<{ pages: ConfluencePageRef[]; more: boolean }>>;
	page(uri: string): Promise<Outcome<{ page: ConfluencePage }>>;
	recent(): RecentPage[];
}

export function openSharePoint(
	tools: () => Promise<McpToolClient> | McpToolClient,
	recentFile: string,
	now: () => number = Date.now,
): SharePoint {
	const found = new Map<string, ConfluencePageRef>();
	let searchVersion = 0;
	const recent = (): RecentPage[] => {
		if (!existsSync(recentFile)) return [];
		try {
			const value = JSON.parse(readFileSync(recentFile, "utf8")) as unknown;
			if (!Array.isArray(value)) return [];
			return value.flatMap((raw): RecentPage[] => {
				const page = raw as Partial<RecentPage>;
				if (typeof page.id !== "string" || typeof page.openedAt !== "number") return [];
				return [
					{
						...page,
						id: page.id,
						title: page.title ?? "",
						space: page.space ?? null,
						url: page.url ?? "",
						openedAt: page.openedAt,
						source: "sharepoint",
					},
				];
			});
		} catch {
			return [];
		}
	};

	const remember = (ref: ConfluencePageRef) => {
		writePrivate(
			recentFile,
			`${JSON.stringify([{ ...ref, source: "sharepoint", openedAt: now() }, ...recent().filter((page) => page.id !== ref.id)].slice(0, RECENT_MAX))}\n`,
		);
	};

	return {
		async search(text) {
			const version = ++searchVersion;
			const query = text.trim();
			if (!query) return { ok: true, pages: [], more: false };
			const answer = await (await tools()).call("sharepoint_search", { query, limit: SEARCH_MAX, offset: 0 });
			if (!answer.ok) return answer;
			const result = pagesFromSearch(answer.text);
			if (version === searchVersion) {
				for (const page of result.pages) found.set(page.id, page);
			}
			return { ok: true, ...result };
		},
		async page(given) {
			const uri = String(given ?? "").trim();
			if (!resourceUri(uri)) return { ok: false, reason: "That is not a SharePoint page or document." };
			const answer = await (await tools()).call("read_resource", { uri });
			if (!answer.ok) return answer;
			const ref = found.get(uri) ?? recent().find((page) => page.id === uri);
			const read = bodyFromRead(uri, answer.text, ref);
			remember(read.page);
			return { ok: true, page: read };
		},
		recent,
	};
}

export function resourceUri(uri: string): boolean {
	return uri.length > 0 && uri.length < 2000 && /^(page|file):\/\/\/\S+$/.test(uri);
}

export function pagesFromSearch(text: string): { pages: ConfluencePageRef[]; more: boolean } {
	const pages: ConfluencePageRef[] = [];
	let more = false;
	for (const value of jsonValues(text)) {
		if (!value || typeof value !== "object") continue;
		const raw = value as Record<string, unknown>;
		if (raw.moreResults === true || (typeof raw.nextOffset === "number" && typeof raw.uri !== "string")) {
			more = true;
			continue;
		}
		const page = hit(raw);
		if (page) pages.push(page);
	}
	return { pages, more };
}

export function bodyFromRead(uri: string, text: string, known?: ConfluencePageRef): ConfluencePage {
	const payload = jsonValues(text).find(isPagePayload);
	if (payload) {
		const html = pageHtml(payload);
		const ref = refFrom(uri, payload);
		return {
			page: { ...ref, id: uri, source: "sharepoint", form: "page" },
			html,
			...(html ? {} : { text: "This page has no text to show here." }),
		};
	}
	const clipped =
		text.length > BODY_MAX
			? `${text.slice(0, BODY_MAX)}\n\n[The rest of this document was not loaded into the library.]`
			: text;
	return {
		page: {
			id: uri,
			title: "Untitled",
			space: null,
			url: "",
			...known,
			source: "sharepoint",
			form: "document",
		},
		html: "",
		text: clipped,
	};
}

function hit(raw: Record<string, unknown>): ConfluencePageRef | undefined {
	const uri = typeof raw.uri === "string" ? raw.uri : "";
	const url = webLink(raw.webUrl);
	const id = resourceUri(uri) ? uri : "";
	if (!id && !url) return undefined;
	const name = typeof raw.name === "string" ? raw.name : typeof raw.title === "string" ? raw.title : null;
	const form = uri.startsWith("page:///") || (!uri && typeof raw.canvasLayout === "object") ? "page" : "document";
	const summary = typeof raw.summary === "string" ? raw.summary : typeof raw.content === "string" ? raw.content : "";
	return {
		id: id || url,
		title: titleFrom(name, url),
		space: siteOf(url),
		url,
		excerpt: plain(summary).slice(0, EXCERPT_MAX),
		lastModified: typeof raw.lastModifiedDateTime === "string" ? raw.lastModifiedDateTime : null,
		source: "sharepoint",
		form,
	};
}

function refFrom(uri: string, raw: Record<string, unknown>): ConfluencePageRef {
	const url = webLink(raw.webUrl);
	const name = typeof raw.title === "string" ? raw.title : typeof raw.name === "string" ? raw.name : null;
	return {
		id: uri,
		title: titleFrom(name, url),
		space: siteOf(url),
		url,
		lastModified: typeof raw.lastModifiedDateTime === "string" ? raw.lastModifiedDateTime : null,
		source: "sharepoint",
		form: "page",
	};
}

function isPagePayload(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const raw = value as Record<string, unknown>;
	return (
		"canvasLayout" in raw ||
		(typeof raw.title === "string" && typeof raw.webUrl === "string" && typeof raw.uri !== "string")
	);
}

function pageHtml(raw: Record<string, unknown>): string {
	const parts: string[] = [];
	if (typeof raw.description === "string" && raw.description.trim())
		parts.push(`<p>${escapeText(raw.description.trim())}</p>`);
	collectHtml(raw.canvasLayout, parts);
	return parts.join("\n");
}

function collectHtml(node: unknown, parts: string[]): void {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const item of node) collectHtml(item, parts);
		return;
	}
	const record = node as Record<string, unknown>;
	if (typeof record.innerHtml === "string" && record.innerHtml.trim()) parts.push(record.innerHtml);
	const processed = record.serverProcessedContent;
	if (processed && typeof processed === "object" && !Array.isArray(processed)) {
		const strings = (processed as { htmlStrings?: unknown }).htmlStrings;
		if (Array.isArray(strings)) {
			for (const item of strings) {
				const value = (item as { value?: unknown }).value;
				if (typeof value === "string" && value.trim()) parts.push(value);
			}
		}
	}
	for (const value of Object.values(record)) {
		if (value && typeof value === "object") collectHtml(value, parts);
	}
}

function titleFrom(name: string | null, url: string): string {
	const named = (name ?? "").trim();
	if (named) return named.replace(/\.(aspx|pdf|docx|xlsx|pptx|txt|md|html)$/i, "") || named;
	try {
		const last = decodeURIComponent(new URL(url.replace(/ /g, "%20")).pathname.split("/").filter(Boolean).pop() ?? "");
		const title = last.replace(/\.(aspx|pdf|docx|xlsx|pptx|txt|md|html)$/i, "");
		return title || "Untitled";
	} catch {
		return "Untitled";
	}
}

function siteOf(url: string): string | null {
	if (!url) return null;
	try {
		const parsed = new URL(url.replace(/ /g, "%20"));
		const sites = parsed.pathname.match(/\/sites\/([^/]+)/);
		if (sites?.[1]) return decodeURIComponent(sites[1]);
		return parsed.hostname.replace(/\.sharepoint\.com$/i, "") || null;
	} catch {
		return null;
	}
}

function webLink(value: unknown): string {
	if (typeof value !== "string" || !value.trim()) return "";
	try {
		const url = new URL(value.trim().replace(/ /g, "%20"));
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
	} catch {
		return "";
	}
}

function plain(value: string): string {
	return value
		.replace(/<ddd\/>/g, "…")
		.replace(/<\/?c0>/g, "")
		.replace(/<[^>]+>/g, "")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/\s+/g, " ")
		.trim();
}

function escapeText(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function jsonValues(text: string): unknown[] {
	const source = text.trim();
	if (!source) return [];
	try {
		const one = JSON.parse(source) as unknown;
		return Array.isArray(one) ? one : [one];
	} catch {
		return scanJson(source);
	}
}

function scanJson(source: string): unknown[] {
	const values: unknown[] = [];
	let index = 0;
	while (index < source.length) {
		while (index < source.length && /\s/.test(source[index] ?? "")) index += 1;
		if (index >= source.length) break;
		const start = source[index];
		if (start !== "{" && start !== "[") return values;
		const end = jsonEnd(source, index);
		if (end < 0) return values;
		try {
			values.push(JSON.parse(source.slice(index, end)));
		} catch {
			return values;
		}
		index = end;
	}
	return values;
}

function jsonEnd(source: string, start: number): number {
	const stack: string[] = [];
	let quote = false;
	let escaped = false;
	for (let index = start; index < source.length; index += 1) {
		const char = source[index] ?? "";
		if (quote) {
			if (escaped) escaped = false;
			else if (char === "\\") escaped = true;
			else if (char === '"') quote = false;
			continue;
		}
		if (char === '"') quote = true;
		else if (char === "{" || char === "[") stack.push(char);
		else if (char === "}" || char === "]") {
			stack.pop();
			if (stack.length === 0) return index + 1;
		}
	}
	return -1;
}
