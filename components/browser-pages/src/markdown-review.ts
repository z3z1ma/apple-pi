import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { marked } from "marked";
import { type Static, Type } from "typebox";

import { highlightLines } from "./highlight.js";
import {
	type MarkdownAnnotation,
	type MarkdownBlock,
	type MarkdownLabel,
	type MarkdownResult,
	type MarkdownReviewPage,
	PAGE_DATA_MARKER,
	type TextSpan,
} from "./page-data.js";
import { readTemplate } from "./saved-page.js";

const run = promisify(execFile);

export const SIGN_OFF_DOCUMENT_TOOL_NAME = "sign_off_document";

export const ReviewMarkdownParamsSchema = Type.Object({
	cwd: Type.Optional(
		Type.String({
			description:
				"Target working directory (repository or worktree for git pages). Absolute or relative to the session working directory; defaults to the session working directory.",
		}),
	),
	path: Type.String({ description: "The Markdown file to review, relative to the working directory" }),
	note: Type.Optional(
		Type.String({ description: "One sentence shown above the document: what you need from the reviewer" }),
	),
});

export type ReviewMarkdownParams = Static<typeof ReviewMarkdownParamsSchema>;

export async function repositoryRoot(dir: string): Promise<string | undefined> {
	try {
		return (await run("git", ["rev-parse", "--show-toplevel"], { cwd: dir })).stdout.trim() || undefined;
	} catch {
		return undefined;
	}
}

function inside(root: string, file: string): boolean {
	const path = relative(root, file);
	return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function localImage(href: string, document: string, root: string): Promise<string | undefined> {
	if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) return undefined;
	try {
		const path = resolve(dirname(document), decodeURIComponent(href));
		if (!inside(root, path)) return undefined;
		const file = await realpath(path);
		if (!inside(root, file) || !(await stat(file)).isFile()) return undefined;
		const bytes = await readFile(file);
		const head = bytes.subarray(0, 12);
		const mime =
			head.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
				? "png"
				: head.subarray(0, 3).toString("hex") === "ffd8ff"
					? "jpeg"
					: /^GIF8[79]a/.test(head.toString("ascii"))
						? "gif"
						: head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP"
							? "webp"
							: undefined;
		return mime && `data:image/${mime};base64,${bytes.toString("base64")}`;
	} catch {
		return undefined;
	}
}

export async function blocksOf(source: string): Promise<MarkdownBlock[]> {
	const blocks: MarkdownBlock[] = [];
	let line = 1;
	for (const token of marked.lexer(source)) {
		const start = line;
		line += (token.raw.match(/\n/g) ?? []).length;
		if (token.type === "space") continue;
		const raw = token.raw.replace(/\n+$/, "");
		const block: MarkdownBlock = {
			id: `b${blocks.length + 1}`,
			raw,
			line: start,
			endLine: start + (raw.match(/\n/g) ?? []).length,
		};
		if (token.type === "heading") block.heading = { depth: token.depth, text: token.text };
		if (token.type === "code") {
			const lang = (token.lang ?? "").trim().split(/\s/)[0].toLowerCase();
			if (lang === "mermaid") block.mermaid = true;
			else block.code = { lang, lines: await highlightLines(token.text, `fence.${lang || "txt"}`) };
		}
		blocks.push(block);
	}
	return blocks;
}

export async function buildMarkdownPage(
	params: ReviewMarkdownParams,
	cwd: string,
	token: string,
): Promise<{ page: MarkdownReviewPage; root: string }> {
	cwd = resolve(cwd, params.cwd ?? ".");
	const file = await realpath(isAbsolute(params.path) ? params.path : resolve(cwd, params.path));
	const source = await readFile(file, "utf8");
	const root = (await repositoryRoot(dirname(file))) ?? (await realpath(cwd));
	const inRoot = relative(root, file);
	const blocks = await blocksOf(source);
	const imageRoot = inside(root, file) ? root : dirname(file);
	const images = new Map<string, string | undefined>();
	for (const block of blocks) {
		const hrefs = new Set<string>();
		marked.walkTokens(marked.lexer(block.raw), (token) => {
			if (token.type === "image") hrefs.add(token.href);
		});
		for (const href of hrefs) {
			if (!images.has(href)) images.set(href, await localImage(href, file, imageRoot));
			const src = images.get(href);
			if (src) {
				const blockImages = block.images ?? (Object.create(null) as Record<string, string>);
				blockImages[href] = src;
				block.images = blockImages;
			}
		}
	}
	return {
		page: {
			kind: "markdown-review",
			title: blocks.find((b) => b.heading?.depth === 1)?.heading?.text ?? basename(file),
			path: inRoot && !inRoot.startsWith("..") ? inRoot : file,
			note: params.note?.trim() || undefined,
			createdAt: new Date().toISOString(),
			blocks,
			session: { token, live: true, ask: false },
		},
		root,
	};
}

const MERMAID = fileURLToPath(new URL("../dist/mermaid.min.js", import.meta.url));

export async function withDiagrams(template: string, blocks: MarkdownBlock[]): Promise<string> {
	if (!blocks.some((b) => b.mermaid)) return template;
	const mermaid = (await readFile(MERMAID, "utf8")).replace(/<\/script/gi, "<\\/script");
	return template.replace(PAGE_DATA_MARKER, () => `<script>${mermaid}</script>${PAGE_DATA_MARKER}`);
}

export async function markdownTemplate(page: MarkdownReviewPage): Promise<string> {
	return withDiagrams(await readTemplate("markdown-review"), page.blocks);
}

const TYPES = new Set(["comment", "delete", "suggest", "label", "ask"]);
const LABELS = new Set(["good", "clarify"]);
const VERDICTS = new Set(["approve", "approve_notes", "changes", "dismissed"]);
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
export const optionalString = (v: unknown): v is string | undefined => v === undefined || typeof v === "string";
export const isVerdict = (v: unknown): v is MarkdownResult["verdict"] => VERDICTS.has(v as string);
const hasBlockIn = (blocks: MarkdownBlock[]) => (id: string) => blocks.some((b) => b.id === id);

export function parseSpans(value: unknown, hasBlock: (block: string) => boolean): TextSpan[] | undefined {
	if (!Array.isArray(value) || value.length === 0) return undefined;
	const spans: TextSpan[] = [];
	for (const span of value) {
		if (!isObject(span) || typeof span.block !== "string" || !hasBlock(span.block)) return undefined;
		const whole = span.start === undefined && span.end === undefined;
		const start = span.start as number;
		const end = span.end as number;
		const range = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start;
		if (!whole && !range) return undefined;
		spans.push(whole ? { block: span.block as string } : { block: span.block as string, start, end });
	}
	return spans;
}

export function parseMarkdownQuestion(body: unknown, page: MarkdownReviewPage) {
	if (!isObject(body) || typeof body.question !== "string" || !body.question.trim()) return undefined;
	const spans = parseSpans(body.spans, hasBlockIn(page.blocks));
	if (!spans || !optionalString(body.quote)) return undefined;
	return { spans, quote: body.quote?.trim() || undefined, question: body.question.trim() };
}

export function parseAnnotation(a: unknown, hasBlock: (block: string) => boolean): MarkdownAnnotation | undefined {
	if (!isObject(a) || !TYPES.has(a.type as string)) return undefined;
	const spans = parseSpans(a.spans, hasBlock);
	if (!spans || !optionalString(a.quote) || !optionalString(a.text) || !optionalString(a.answer)) return undefined;
	if (a.type === "suggest" && typeof a.replacement !== "string") return undefined;
	if (a.type === "label" && !LABELS.has(a.label as string)) return undefined;
	return {
		type: a.type as MarkdownAnnotation["type"],
		spans,
		quote: a.quote?.trim() || undefined,
		text: a.text?.trim() || undefined,
		replacement: a.type === "suggest" ? (a.replacement as string) : undefined,
		label: a.type === "label" ? (a.label as MarkdownLabel) : undefined,
		answer: a.type === "ask" ? a.answer : undefined,
	};
}

export function parseMarkdownResult(body: unknown, page: MarkdownReviewPage): MarkdownResult | undefined {
	if (!isObject(body) || !isVerdict(body.verdict) || !optionalString(body.overall)) return undefined;
	if (!Array.isArray(body.annotations) || !Array.isArray(body.edits)) return undefined;
	const annotations: MarkdownAnnotation[] = [];
	for (const a of body.annotations) {
		const annotation = parseAnnotation(a, hasBlockIn(page.blocks));
		if (!annotation) return undefined;
		annotations.push(annotation);
	}
	const edits: MarkdownResult["edits"] = [];
	for (const e of body.edits) {
		if (!isObject(e) || typeof e.after !== "string" || !page.blocks.some((b) => b.id === e.block)) return undefined;
		edits.push({ block: e.block as string, after: e.after });
	}
	return {
		verdict: body.verdict as MarkdownResult["verdict"],
		overall: body.overall?.trim() || undefined,
		annotations,
		edits,
		submittedAt: new Date().toISOString(),
	};
}

export function linesOf(path: string, blocks: MarkdownBlock[], spans: TextSpan[]): string {
	const touched = blocks.filter((b) => spans.some((s) => s.block === b.id));
	const from = Math.min(...touched.map((b) => b.line));
	const to = Math.max(...touched.map((b) => b.endLine));
	return `${path}:${from}${to > from ? `-${to}` : ""}`;
}

export function markdownPassage(path: string, blocks: MarkdownBlock[], spans: TextSpan[], quote: string | undefined) {
	const whole = blocks.filter((b) => spans.some((s) => s.block === b.id)).map((b) => b.raw);
	return { where: linesOf(path, blocks, spans), excerpt: quote ?? whole.join("\n\n") };
}

const VERDICT_TEXT: Record<MarkdownResult["verdict"], string> = {
	approve: "approved the document",
	approve_notes: "approved the document with notes: apply the annotations",
	changes: "requested changes: revise the document, then ask for review again",
	dismissed: "closed the review without a verdict",
};
const LABEL_TEXT: Record<MarkdownLabel, string> = { good: "👍 looks good", clarify: "❓ clarify this" };
const quoted = (text: string | undefined) => (text ? ` “${text.replace(/\s*\n\s*/g, " / ")}”` : "");

export function annotationLines(a: MarkdownAnnotation, where: string): string[] {
	const whole = a.spans.every((s) => s.start === undefined);
	if (a.type === "comment")
		return [`- comment · ${where}${whole ? " (whole block)" : quoted(a.quote)}: ${a.text ?? ""}`];
	if (a.type === "delete") return [`- delete · ${where}${quoted(a.quote)}`];
	if (a.type === "suggest")
		return [`- replace · ${where}${quoted(a.quote)} with “${a.replacement}”${a.text ? ` (${a.text})` : ""}`];
	if (a.type === "label") return [`- ${LABEL_TEXT[a.label ?? "good"]} · ${where}${quoted(a.quote)}`];
	const answer = a.answer ? a.answer.split("\n").map((line) => `  > ${line}`) : [];
	return [`- asked · ${where}${quoted(a.quote)}: ${a.text ?? ""}`, ...answer];
}

export function rewriteLines(where: string, before: string, after: string): string[] {
	return [
		`- ${where}`,
		"  before:",
		...before.split("\n").map((l) => `  | ${l}`),
		"  after:",
		...after.split("\n").map((l) => `  | ${l}`),
	];
}

export const REWRITES_HEADING =
	"Blocks the reviewer rewrote in the page (the file is unchanged; apply these or say why not):";

export function formatMarkdownResult(page: MarkdownReviewPage, result: MarkdownResult, savedPath?: string): string {
	const out = [`The reviewer ${VERDICT_TEXT[result.verdict]} (${page.path}).`];
	if (result.overall) out.push("", `Overall: ${result.overall}`);
	if (result.annotations.length > 0) {
		out.push("", `Annotations (${result.annotations.length}), each with the passage it marks:`);
		for (const a of result.annotations) out.push(...annotationLines(a, linesOf(page.path, page.blocks, a.spans)));
	}
	if (result.edits.length > 0) {
		out.push("", REWRITES_HEADING);
		for (const edit of result.edits) {
			const block = page.blocks.find((b) => b.id === edit.block)!;
			out.push(...rewriteLines(linesOf(page.path, page.blocks, [{ block: block.id }]), block.raw, edit.after));
		}
	}
	if (savedPath) out.push("", `Saved page: ${savedPath}`);
	return out.join("\n");
}
