// @vitest-environment happy-dom
import { Storage } from "happy-dom";
import { type ComponentType, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { CredentialStatus, DescribedWrite, IssueSummary, OutsideWriteIntent } from "../src/integrations.js";
import type { WorldSnapshot } from "../src/world.js";

const { WorkplaceIssues } = await vi.importActual<{
	WorkplaceIssues: ComponentType<{ world: WorldSnapshot; active: boolean; openDM(id: string): void }>;
}>("../web/workplace-issues.js");

const world: WorldSnapshot = { connected: true, headquarters: [], characters: [] };

function fixture(describeWrite?: (intent: OutsideWriteIntent) => Promise<DescribedWrite>) {
	vi.stubGlobal("localStorage", new Storage());
	let organization = "https://dev.azure.com/first";
	let credentials = 0;
	let reads = 0;
	let lists = 0;
	let posted = false;
	let identityError = "";
	let identityHold: Promise<void> | undefined;
	let listHold: Promise<void> | undefined;
	const sent: { intent: OutsideWriteIntent; token: string }[] = [];
	const issue = (): IssueSummary => ({
		key: "42",
		summary: posted ? "Updated title" : organization.endsWith("first") ? "First title" : "Second title",
		project: "Team",
		type: "Bug",
		status: "Active",
		statusCategory: "indeterminate",
		priority: null,
		assignee: null,
		updated: null,
		url: `${organization}/Team/_workitems/edit/42`,
	});
	Object.assign(window, {
		agentWorkplace: {
			credentialStatus: async (): Promise<CredentialStatus> => {
				credentials += 1;
				await identityHold;
				if (identityError) throw new Error(identityError);
				return { atlassian: null, slack: null, ado: { organization, projects: ["Team"] } };
			},
			adoAssigned: async () => {
				lists += 1;
				await listHold;
				return { ok: true, issues: [issue()] };
			},
			describeWrite:
				describeWrite ??
				(async () => ({
					ok: true,
					token: "prepared",
					description: { what: "Comment", where: "42", text: "For Team", url: issue().url },
				})),
			confirmWrite: async (intent: OutsideWriteIntent, token: string) => {
				sent.push({ intent, token });
				posted = true;
				return {
					ok: true,
					entry: {
						at: Date.now(),
						kind: "ado-comment",
						what: "Comment",
						where: "42",
						text: "For Team",
						url: issue().url,
						ok: true,
						line: "Comment sent",
					},
				};
			},
			adoIssue: async () => {
				reads += 1;
				return {
					ok: true,
					detail: {
						issue: issue(),
						descriptionText: `Discussion for ${organization}`,
						comments: posted ? [{ id: "1", text: "For Team", html: null, author: "Operator", created: null }] : [],
						reporter: null,
						created: null,
						descriptionHtml: null,
					},
				};
			},
			onReceipt: () => () => {},
		},
	});
	localStorage.setItem("workplace-issues-source", "ado");
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	const render = (active: boolean) => root.render(createElement(WorkplaceIssues, { world, active, openDM: () => {} }));
	return {
		container,
		render,
		sent,
		get credentials() {
			return credentials;
		},
		get reads() {
			return reads;
		},
		get lists() {
			return lists;
		},
		change() {
			organization = "https://dev.azure.com/second";
			window.dispatchEvent(new Event("workplace-connections-changed"));
		},
		pauseList() {
			let resume = () => {};
			listHold = new Promise<void>((resolve) => {
				resume = resolve;
			});
			return () => {
				listHold = undefined;
				resume();
			};
		},
		pauseIdentity() {
			let resume = () => {};
			identityHold = new Promise<void>((resolve) => {
				resume = resolve;
			});
			return () => {
				identityHold = undefined;
				resume();
			};
		},
		failIdentity() {
			identityError = "Fixture cannot read the ADO connection";
		},
		restoreIdentity() {
			identityError = "";
		},
		close() {
			root.unmount();
			container.remove();
			localStorage.clear();
			vi.unstubAllGlobals();
		},
	};
}

async function submitComment(container: HTMLElement, body: string) {
	const textarea = container.querySelector('[aria-label="Comment on work item"] textarea') as HTMLTextAreaElement;
	Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, body);
	textarea.dispatchEvent(new Event("input", { bubbles: true }));
	textarea.dispatchEvent(new Event("change", { bubbles: true }));
	await vi.waitFor(() =>
		expect((container.querySelector('[aria-label="Comment on work item"] button') as HTMLButtonElement).disabled).toBe(
			false,
		),
	);
	(container.querySelector('[aria-label="Comment on work item"]') as HTMLFormElement).dispatchEvent(
		new Event("submit", { bubbles: true, cancelable: true }),
	);
}

function sendButton(container: HTMLElement): HTMLButtonElement {
	return [...container.querySelectorAll("dialog button")].find(
		(button) => button.textContent === "Send as you",
	) as HTMLButtonElement;
}

test("mounting hidden Issues makes no connection request", async () => {
	const view = fixture();
	try {
		view.render(false);
		await vi.waitFor(() => expect(view.container.querySelector('[aria-label="Issues"]')).not.toBeNull());
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(view.credentials).toBe(0);
		expect(view.reads).toBe(0);
	} finally {
		view.close();
	}
});

test("a successful comment rereads the detail and the assigned list", async () => {
	const view = fixture();
	try {
		view.render(true);
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 First title"]')).not.toBeNull(),
		);
		(view.container.querySelector('[aria-label="Read issue: 42 First title"]') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(view.container.querySelector('[aria-label="Comment on work item"]')).not.toBeNull());
		await submitComment(view.container, "For Team");
		await vi.waitFor(() => expect(view.container.querySelector("dialog[open]")).not.toBeNull());
		const send = sendButton(view.container);
		const before = { lists: view.lists, reads: view.reads };
		send.click();
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 Updated title"]')).not.toBeNull(),
		);
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Issue comments"] article')?.textContent).toContain("For Team"),
		);
		expect(view.reads).toBeGreaterThan(before.reads);
		expect(view.lists).toBeGreaterThan(before.lists);
	} finally {
		view.close();
	}
});

test("returning to Issues never confirms an abandoned comment instead of the new draft", async () => {
	const pending: ((result: DescribedWrite) => void)[] = [];
	const view = fixture(() => new Promise((resolve) => pending.push(resolve)));
	try {
		view.render(true);
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 First title"]')).not.toBeNull(),
		);
		(view.container.querySelector('[aria-label="Read issue: 42 First title"]') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(view.container.querySelector('[aria-label="Comment on work item"]')).not.toBeNull());
		await submitComment(view.container, "Abandoned text");
		await vi.waitFor(() => expect(pending).toHaveLength(1));
		view.render(false);
		await vi.waitFor(() =>
			expect((view.container.querySelector('[aria-label="Issue detail"]') as HTMLElement).hidden).toBe(true),
		);
		view.render(true);
		await vi.waitFor(() =>
			expect((view.container.querySelector('[aria-label="Issue detail"]') as HTMLElement).hidden).toBe(false),
		);
		await submitComment(view.container, "New intended text");
		await vi.waitFor(() => expect(pending).toHaveLength(2));
		pending[0]!({
			ok: true,
			token: "old",
			description: {
				what: "Comment",
				where: "42",
				text: "Abandoned text",
				url: "https://dev.azure.com/first/Team/_workitems/edit/42",
			},
		});
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(view.container.querySelector("dialog[open]")).toBeNull();
		pending[1]!({
			ok: true,
			token: "new",
			description: {
				what: "Comment",
				where: "42",
				text: "New intended text",
				url: "https://dev.azure.com/first/Team/_workitems/edit/42",
			},
		});
		await vi.waitFor(() =>
			expect(view.container.querySelector("dialog[open]")?.textContent).toContain("New intended text"),
		);
		sendButton(view.container).click();
		await vi.waitFor(() =>
			expect(view.sent).toEqual([
				{ intent: { kind: "ado-comment", key: "42", body: "New intended text" }, token: "new" },
			]),
		);
	} finally {
		view.close();
	}
});

test("replacement list rows cannot advertise the old organization while new results are pending", async () => {
	const view = fixture();
	try {
		view.render(true);
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 First title"]')).not.toBeNull(),
		);
		const release = view.pauseList();
		const before = view.lists;
		view.change();
		await vi.waitFor(() => expect(view.lists).toBeGreaterThan(before));
		expect(view.container.querySelector('[aria-label="Read issue: 42 First title"]')).toBeNull();
		release();
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 Second title"]')).not.toBeNull(),
		);
	} finally {
		view.close();
	}
});

test("unresolved and failed identity checks disable old rows, and Refresh retries identity", async () => {
	const view = fixture();
	try {
		view.render(true);
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 First title"]')).not.toBeNull(),
		);
		const release = view.pauseIdentity();
		const before = view.credentials;
		view.failIdentity();
		view.change();
		await vi.waitFor(() => expect(view.credentials).toBeGreaterThan(before));
		const row = view.container.querySelector('[aria-label="Read issue: 42 First title"]') as HTMLButtonElement;
		await vi.waitFor(() => expect(row.disabled).toBe(true));
		row.click();
		expect(view.reads).toBe(0);
		release();
		await vi.waitFor(() => expect(view.container.textContent).toContain("Fixture cannot read the ADO connection"));
		row.click();
		expect(view.reads).toBe(0);
		view.restoreIdentity();
		(
			view.container.querySelector('.wp-issues:not([hidden]) [aria-label="Refresh issues"]') as HTMLButtonElement
		).click();
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 Second title"]')).not.toBeNull(),
		);
		(view.container.querySelector('[aria-label="Read issue: 42 Second title"]') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(view.container.textContent).toContain("Discussion for https://dev.azure.com/second"));
	} finally {
		view.close();
	}
});

test("Refresh recovers a failed ADO identity lookup without visiting Settings", async () => {
	const view = fixture();
	try {
		view.failIdentity();
		view.render(true);
		await vi.waitFor(() => expect(view.container.textContent).toContain("Fixture cannot read the ADO connection"));
		view.restoreIdentity();
		(
			view.container.querySelector('.wp-issues:not([hidden]) [aria-label="Refresh issues"]') as HTMLButtonElement
		).click();
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 First title"]')).not.toBeNull(),
		);
	} finally {
		view.close();
	}
});

test("changing the ADO connection discards opened details before the same numeric id can be reopened", async () => {
	const view = fixture();
	try {
		view.render(true);
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 First title"]')).not.toBeNull(),
		);
		(view.container.querySelector('[aria-label="Read issue: 42 First title"]') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(view.container.textContent).toContain("Discussion for https://dev.azure.com/first"));
		view.change();
		await vi.waitFor(() =>
			expect(view.container.querySelector('[aria-label="Read issue: 42 Second title"]')).not.toBeNull(),
		);
		expect(view.container.textContent).not.toContain("Discussion for https://dev.azure.com/first");
		(view.container.querySelector('[aria-label="Read issue: 42 Second title"]') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(view.container.textContent).toContain("Discussion for https://dev.azure.com/second"));
	} finally {
		view.close();
	}
});
