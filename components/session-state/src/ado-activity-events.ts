import type { ActivityItem } from "./activity.js";

export interface Identity {
	id?: string;
	displayName?: string;
}

export interface EventContext {
	key: string;
	conversation: string;
	title: string;
	url: string;
	me: string;
	floor: number;
	until: number;
}

export const sameIdentity = (a: string | undefined, b: string | undefined) =>
	Boolean(a && b && a.replace(/-/g, "").toLowerCase() === b.replace(/-/g, "").toLowerCase());

export function eventTime(value: unknown): number {
	return typeof value === "string" ? Date.parse(value) : Number.NaN;
}

function inWindow(context: EventContext, value: unknown): number | undefined {
	const time = eventTime(value);
	return Number.isFinite(time) && time >= context.floor && time <= context.until ? time : undefined;
}

function hasMention(
	text: string,
	mentions: { targetId?: string; artifactId?: string }[] | undefined,
	me: string,
): boolean {
	if (mentions?.some((one) => sameIdentity(one.targetId, me) || sameIdentity(one.artifactId, me))) return true;
	const markdown = [...text.matchAll(/@<([^>]+)>/g)];
	if (markdown.some((match) => sameIdentity(match[1], me))) return true;
	return [...text.matchAll(/data-vss-mention=["']([^"']+)["']/gi)].some((match) =>
		sameIdentity(match[1]?.split(",").at(-1), me),
	);
}

function excerpt(text: string): string | null {
	const plain = text
		.replace(/@<[^>]+>/g, "@mentioned user")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return plain ? (plain.length > 280 ? `${plain.slice(0, 280)}\u2026` : plain) : null;
}

function item(
	context: EventContext,
	id: string,
	kind: string,
	at: number,
	actor: string | null,
	text: string,
	direct = false,
): ActivityItem {
	return {
		id: `${context.key}:${id}`,
		source: "ado",
		kind,
		conversation: context.conversation,
		title: context.title,
		url: context.url,
		at,
		actor,
		excerpt: excerpt(text),
		direct,
	};
}

export interface WorkComment {
	id: number;
	text?: string;
	version?: number;
	createdDate?: string;
	createdBy?: Identity;
	modifiedDate?: string;
	modifiedBy?: Identity;
	mentions?: { targetId?: string; artifactId?: string }[];
}

export function workComment(context: EventContext, comment: WorkComment): ActivityItem[] {
	const direct = hasMention(comment.text ?? "", comment.mentions, context.me);
	const editedMention = direct && (comment.version ?? 1) > 1;
	const at = inWindow(context, editedMention ? comment.modifiedDate : comment.createdDate);
	const by = editedMention ? comment.modifiedBy : comment.createdBy;
	if (at === undefined || sameIdentity(by?.id, context.me)) return [];
	const key = `comment:${comment.id}${editedMention ? `:version:${comment.version}` : ""}`;
	return [item(context, key, direct ? "mention" : "comment", at, by?.displayName ?? null, comment.text ?? "", direct)];
}

export interface WorkUpdate {
	id: number;
	revisedBy?: Identity;
	fields?: Record<string, { newValue?: unknown; oldValue?: unknown }>;
}

export function workUpdate(context: EventContext, update: WorkUpdate): ActivityItem[] {
	const fields = update.fields ?? {};
	const assignment = fields["System.AssignedTo"];
	const status = fields["System.State"];
	if ((!assignment && !status) || sameIdentity(update.revisedBy?.id, context.me)) return [];
	const at = inWindow(context, fields["System.ChangedDate"]?.newValue);
	if (at === undefined) return [];
	const assignee = assignment?.newValue as Identity | undefined;
	const direct = Boolean(assignment && sameIdentity(assignee?.id, context.me));
	const description = [
		assignment ? (direct ? "Assigned to you" : `Assigned to ${assignee?.displayName ?? "nobody"}`) : "",
		status ? `State: ${String(status.newValue ?? "cleared")}` : "",
	]
		.filter(Boolean)
		.join("; ");
	return [
		item(
			context,
			`update:${update.id}`,
			direct ? "assigned" : status ? "status" : "changed",
			at,
			update.revisedBy?.displayName ?? null,
			description,
			direct,
		),
	];
}

export interface PullThread {
	id: number;
	isDeleted?: boolean;
	publishedDate?: string;
	identities?: Record<string, Identity>;
	properties?: Record<string, { $value?: unknown }>;
	comments?: {
		id: number;
		isDeleted?: boolean;
		content?: string;
		commentType?: string;
		publishedDate?: string;
		lastContentUpdatedDate?: string;
		author?: Identity;
	}[];
}

export function pullThread(context: EventContext, thread: PullThread): ActivityItem[] {
	if (thread.isDeleted) return [];
	const value = (name: string) => String(thread.properties?.[name]?.$value ?? "");
	const identity = (name: string) => {
		const id = value(name);
		return thread.identities?.[id]?.id ?? id;
	};
	const result: ActivityItem[] = [];
	const kind = value("CodeReviewThreadType");
	const at = inWindow(context, thread.publishedDate ?? thread.comments?.[0]?.publishedDate);
	if (
		at !== undefined &&
		kind === "ReviewersUpdate" &&
		sameIdentity(identity("CodeReviewReviewersUpdatedAddedTfId"), context.me) &&
		!sameIdentity(identity("CodeReviewReviewersUpdatedByTfId"), context.me)
	) {
		result.push(
			item(
				context,
				`review:${thread.id}`,
				"review_requested",
				at,
				value("CodeReviewReviewersUpdatedByDisplayname") || null,
				"Review requested",
				true,
			),
		);
	}
	if (at !== undefined && kind === "VoteUpdate" && !sameIdentity(identity("CodeReviewVotedByTfId"), context.me)) {
		const labels: Record<string, string> = {
			"10": "Approved",
			"5": "Approved with suggestions",
			"0": "Vote reset",
			"-5": "Waiting for the author",
			"-10": "Rejected",
		};
		const vote = labels[value("CodeReviewVoteResult")];
		if (vote)
			result.push(item(context, `vote:${thread.id}`, "vote", at, value("CodeReviewVotedByDisplayName") || null, vote));
	}
	for (const comment of thread.comments ?? []) {
		if (
			comment.isDeleted ||
			comment.commentType === "system" ||
			!comment.content ||
			sameIdentity(comment.author?.id, context.me)
		)
			continue;
		const direct = hasMention(comment.content, undefined, context.me);
		const time = inWindow(
			context,
			direct ? (comment.lastContentUpdatedDate ?? comment.publishedDate) : comment.publishedDate,
		);
		if (time === undefined) continue;
		const version = direct && comment.lastContentUpdatedDate ? `:${comment.lastContentUpdatedDate}` : "";
		result.push(
			item(
				context,
				`thread:${thread.id}:comment:${comment.id}${version}`,
				direct ? "mention" : "comment",
				time,
				comment.author?.displayName ?? null,
				comment.content,
				direct,
			),
		);
	}
	return result;
}

export interface PullStatus {
	id: number;
	state?: string;
	updatedDate?: string;
	creationDate?: string;
	description?: string;
	createdBy?: Identity;
	context?: { name?: string };
}

export function pullStatus(context: EventContext, status: PullStatus): ActivityItem[] {
	if ((status.state !== "failed" && status.state !== "error") || sameIdentity(status.createdBy?.id, context.me))
		return [];
	const at = inWindow(context, status.updatedDate ?? status.creationDate);
	return at === undefined
		? []
		: [
				item(
					context,
					`check:${status.id}:${at}`,
					"check_failed",
					at,
					status.createdBy?.displayName ?? null,
					[status.context?.name, status.description].filter(Boolean).join(": "),
				),
			];
}

export function completedPull(
	context: EventContext,
	pull: { status?: string; closedDate?: string; closedBy?: Identity },
): ActivityItem[] {
	const at = inWindow(context, pull.closedDate);
	return at === undefined || pull.status !== "completed" || sameIdentity(pull.closedBy?.id, context.me)
		? []
		: [item(context, "completed", "completed", at, pull.closedBy?.displayName ?? null, "Completed")];
}

export function failedBuild(
	context: EventContext,
	build: { id: number; result?: string; finishTime?: string; definition?: { name?: string } },
): ActivityItem[] {
	const at = inWindow(context, build.finishTime);
	return at === undefined || build.result !== "failed"
		? []
		: [item(context, `build:${build.id}`, "build_failed", at, null, `${build.definition?.name ?? "Build"} failed`)];
}
