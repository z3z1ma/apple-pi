import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { appFile, contentType } from "../src/app-files.js";
import type { KnowledgeRequest } from "../src/knowledge.js";
import type { WorkEdge, WorkGraph } from "../src/work-graph.js";
import type { WorldSnapshot } from "../src/world.js";
import { choose, chosen } from "./helpers/select.js";

const APP = fileURLToPath(new URL("..", import.meta.url));
const ORIGIN = "http://localhost";
let browser: Browser;
beforeAll(async () => {
	browser = await chromium.launch({
		executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		headless: true,
	});
});
afterAll(() => browser?.close());

function fixture(): WorkGraph {
	const edge = (id: string, from: string, to: string, relation: string): WorkEdge => ({
		id,
		from,
		to,
		relation,
		reason: `${id} recorded reason`,
		recordedBy: "person:engineer",
		inferred: false,
		confidence: null,
		createdAt: 100,
		resolvedAt: null,
		resolution: null,
	});
	return {
		organization: "atlas",
		nodes: [
			{ id: "task:layout", kind: "task", label: "Layout work", status: "in-progress" },
			{ id: "task:access", kind: "task", label: "Access work", status: "done" },
			{ id: "task:unrelated", kind: "task", label: "Unrelated work" },
			{ id: "check:run", kind: "check", label: "Focused test run" },
			{ id: "file:layout", kind: "file", label: "src/layout.ts" },
			{ id: "person:engineer", kind: "person", label: "Engineer" },
		],
		edges: [
			edge("wait", "task:layout", "task:access", "blocks"),
			{
				...edge("proof", "check:run", "task:layout", "verifies"),
				inferred: true,
				confidence: 0.7,
				resolvedAt: 200,
				resolution: "accepted",
			},
			edge("output", "task:layout", "file:layout", "produced"),
			{ ...edge("elsewhere", "task:unrelated", "file:layout", "produced"), createdAt: 175 },
		],
		relations: {
			blocks: "The first cannot go on until the second is done.",
			verifies: "The first verifies the second.",
			produced: "The first produced the second.",
		},
	};
}

async function openPage(height = 900, graph = fixture()) {
	const page = await browser.newPage({ viewport: { width: 1440, height } });
	page.setDefaultTimeout(10000);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route(`${ORIGIN}/**`, (route) => {
		const file = appFile(APP, new URL(route.request().url()).pathname);
		return file && existsSync(file)
			? route.fulfill({ body: readFileSync(file), contentType: contentType(file) })
			: route.fulfill({ status: 404 });
	});
	await page.addInitScript((graph) => {
		const w = window as any;
		const people = [
			["atlas", "Atlas", null],
			["engineer", "Engineer", "atlas"],
			["beacon", "Beacon", null],
		];
		const snapshot = {
			connected: true,
			headquarters: [],
			characters: people.map(([id, name, reportsTo]) => ({
				id,
				name,
				role: reportsTo ? "worker" : "coordinator",
				place: { kind: "headquarters", headquarters: reportsTo ?? id },
				startedAt: 100,
				facts: {
					run: "idle",
					status: "idle",
					asking: null,
					needsYouSince: null,
					unseen: false,
					seenAt: null,
					settledAt: null,
					tool: null,
					task: null,
					git: null,
					cwd: "/fixture",
					reportsTo,
					title: "Engineer",
					model: null,
					contextTokens: null,
					contextWindow: null,
					cost: 0,
					tmux: null,
				},
			})),
			dormant: [],
			mail: [],
			operatorMail: [],
			workplace: { threads: [], tasks: [], escalations: [] },
		} as WorldSnapshot;
		w.graphCalls = [];
		w.graph = graph;
		w.agentWorkplace = {
			snapshot: async () => snapshot,
			onUpdate: () => () => {},
			feed: async () => [],
			onFeed: () => () => {},
			onReceipt: () => () => {},
			onReply: () => () => {},
			watchReplies: async () => {},
			onNotepad: () => () => {},
			organizationLifetime: async () => ({ ok: false, reason: "fixture" }),
			reviews: {
				states: async () => [],
				queue: async () => ({
					total: 0,
					states: {},
					passes: { running: 0, limit: 1 },
					page: { offset: 0, nextOffset: null, rows: [] },
				}),
			},
			workspace: { repositories: async () => ({ ok: true, roots: ["/fixture"] }) },
			knowledge: {
				graph: async (request: KnowledgeRequest) => ({
					ok: true,
					value: { ...request, nodes: [], edges: [], warnings: [] },
				}),
			},
			workGraph: {
				graph: async ({ organization }: { organization: string }) => {
					w.graphCalls.push(organization);
					const value =
						organization === "atlas"
							? structuredClone(w.graph)
							: {
									organization,
									nodes: [{ id: "task:beacon", kind: "task", label: "Beacon work" }],
									edges: [],
									relations: graph.relations,
								};
					if (w.holdGraph) {
						w.holdGraph = false;
						await new Promise<void>((resolve) => {
							w.releaseGraph = resolve;
						});
					}
					if (w.graphFailure) return { ok: false, reason: "Graph temporarily unavailable" };
					return { ok: true, graph: value };
				},
			},
		};
	}, graph);
	await page.goto(`${ORIGIN}/index.html`);
	await page.getByRole("button", { name: "Chat", exact: true }).waitFor();
	return { page, errors };
}
async function enter(page: Page, name = "Knowledge") {
	const rail = page.getByRole("navigation", { name: "Applications" });
	const button = rail.getByRole("button", { name, exact: true });
	if (await button.count()) await button.click();
	else {
		await rail.getByRole("button", { name: "More apps" }).click();
		await page.getByRole("menuitem", { name, exact: true }).click();
	}
}
async function enterWorkGraph(page: Page) {
	await enter(page);
	await choose(page.getByRole("combobox", { name: "Knowledge mode" }), "work");
}
async function find(page: Page, label: string) {
	await page.getByRole("searchbox", { name: "Find work" }).fill(label);
	await page
		.getByRole("list", { name: "Matching work" })
		.getByRole("button", { name: new RegExp(`^${label}`) })
		.click();
}
const reader = (page: Page) => page.getByRole("complementary", { name: "Work relationship reader" });

test("Knowledge's mode picker opens the work graph and explores task, person and activity neighborhoods with direction and evidence", async () => {
	const { page, errors } = await openPage();
	try {
		await enter(page);
		const mode = page.getByRole("combobox", { name: "Knowledge mode" });
		await page.getByText("No .context files in this repository.").waitFor();
		expect(await page.evaluate(() => (window as any).graphCalls)).toEqual([]);
		await choose(mode, "work");
		await page.getByRole("img", { name: "Work graph", exact: true }).waitFor();
		expect(new URL(page.url()).search).toBe("?workplace=knowledge");
		expect(
			await page
				.getByRole("navigation", { name: "Applications" })
				.getByRole("button", { name: "Work graph", exact: true })
				.count(),
		).toBe(0);
		expect(await page.getByRole("combobox", { name: "Knowledge repository" }).count()).toBe(0);
		expect(await mode.textContent()).toBe("work");
		expect(await page.getByText("Recorded relationships only.", { exact: false }).count()).toBe(0);
		const input = page.getByRole("searchbox", { name: "Find work" });
		const options = page.getByRole("list", { name: "Matching work" }).getByRole("button");
		expect(await input.inputValue()).toBe("");
		expect(await options.allTextContents()).toEqual([
			"Engineerperson:engineer",
			"Focused test runcheck:run",
			"Layout worktask:layout",
			"src/layout.tsfile:layout",
			"Unrelated worktask:unrelated",
			"Access worktask:access",
		]);
		await input.fill("work");
		expect(await options.allTextContents()).toEqual([
			"Layout worktask:layout",
			"Unrelated worktask:unrelated",
			"Access worktask:access",
		]);
		await input.fill("");
		expect(await options.count()).toBe(6);
		expect(await page.getByRole("group", { name: "Graph nodes" }).getByRole("button").count()).toBe(6);
		const relation = page.getByRole("combobox", { name: "Work relation" });
		const perspective = page.getByRole("combobox", { name: "Work perspective" });
		await choose(relation, "blocks");
		await find(page, "Engineer");
		expect(await chosen(perspective)).toBe("person");
		expect(await reader(page).textContent()).toContain("wait recorded reason");
		await choose(perspective, "overall");
		await choose(relation, "all");
		await find(page, "Layout work");
		expect(await reader(page).textContent()).toContain("The first cannot go on until the second is done.");
		expect(await reader(page).textContent()).toContain("Inferred (70% confidence)");
		expect(await reader(page).textContent()).toContain("Resolved: accepted");
		expect(await reader(page).textContent()).toContain("Recorded by Engineer");
		expect(await reader(page).locator(".wp-work-link-path").first().textContent()).toBe(
			"Layout work→ blocks →Access work",
		);
		await reader(page).getByRole("button", { name: "Explore from here" }).click();
		expect(
			await page
				.getByRole("group", { name: "Graph nodes" })
				.getByRole("button", { name: "Read task:unrelated", exact: true })
				.count(),
		).toBe(0);
		await reader(page).getByRole("button", { name: "Access work", exact: true }).click();
		expect(await reader(page).getByRole("heading", { name: "Access work", exact: true }).count()).toBe(1);
		expect(await page.getByRole("group", { name: "Graph nodes" }).getByRole("button").count()).toBe(2);
		await choose(page.getByRole("combobox", { name: "Work perspective" }), "person");
		await find(page, "Engineer");
		expect(await reader(page).textContent()).toContain("4 recorded links");
		await choose(page.getByRole("combobox", { name: "Work perspective" }), "activity");
		await find(page, "Focused test run");
		expect(await reader(page).textContent()).toContain("1 recorded links");
		await choose(page.getByRole("combobox", { name: "Link status" }), "open");
		await page.getByText("No recorded links match this view.", { exact: false }).waitFor();
		await choose(page.getByRole("combobox", { name: "Link status" }), "all");
		await choose(page.getByRole("combobox", { name: "Link evidence" }), "explicit");
		expect(await page.getByRole("group", { name: "Graph nodes" }).getByRole("button").count()).toBe(1);
		await choose(mode, "wiki");
		await page.getByText("No .wiki pages in this repository.").waitFor();
		expect(await reader(page).count()).toBe(0);
		expect(await page.getByRole("combobox", { name: "Knowledge repository" }).count()).toBe(1);
		await choose(mode, "work");
		await reader(page).getByRole("heading", { name: "Focused test run" }).waitFor();
		expect(await page.evaluate(() => (window as any).graphCalls)).toEqual(["atlas"]);
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
});

test("short-window Knowledge navigation, workspace changes and held refreshes cannot display another organization's graph", async () => {
	const { page, errors } = await openPage(540);
	try {
		await enterWorkGraph(page);
		await find(page, "Layout work");
		await page.evaluate(() => {
			(window as any).holdGraph = true;
		});
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await page.waitForFunction(() => typeof (window as any).releaseGraph === "function");
		await page.getByRole("button", { name: "Workspace: Atlas organization. Switch workspace" }).click();
		await page.getByRole("menuitem", { name: "Beacon organization", exact: true }).click();
		await page.getByRole("searchbox", { name: "Find work" }).waitFor();
		await find(page, "Beacon work");
		await page.evaluate(() => (window as any).releaseGraph());
		await page.waitForTimeout(100);
		expect(await reader(page).textContent()).toContain("Beacon work");
		expect(await reader(page).textContent()).not.toContain("Layout work");
		const bounds = (await page.getByRole("region", { name: "Organization work graph" }).boundingBox())!;
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(540);
		expect((await page.getByRole("button", { name: "Fit graph", exact: true }).boundingBox())!.y).toBeLessThan(540);
		await enter(page, "Chat");
		await enter(page);
		expect(await reader(page).textContent()).toContain("Beacon work");
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
});

test("same-workspace refresh keeps perspective, filters, and detail and rejects a late older result", async () => {
	const { page, errors } = await openPage();
	try {
		await enterWorkGraph(page);
		const perspective = page.getByRole("combobox", { name: "Work perspective" });
		const relation = page.getByRole("combobox", { name: "Work relation" });
		await choose(perspective, "task");
		await find(page, "Layout work");
		await choose(relation, "blocks");
		await page.evaluate(() => {
			(window as any).holdGraph = true;
		});
		const refresh = page.getByRole("button", { name: "Refresh", exact: true });
		await refresh.click();
		await page.waitForFunction(() => typeof (window as any).releaseGraph === "function");
		await page.getByText("Refreshing work graph...").waitFor();
		await reader(page).getByText("wait recorded reason", { exact: true }).waitFor();
		await page.evaluate(() => {
			const edge = (window as any).graph.edges[0];
			edge.resolvedAt = 300;
			edge.resolution = "review complete";
		});
		await refresh.click();
		await reader(page).getByText("Resolved: review complete", { exact: false }).waitFor();
		await page.evaluate(() => (window as any).releaseGraph());
		await page.evaluate(
			() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
		);
		expect(await chosen(perspective)).toBe("task");
		expect(await chosen(relation)).toBe("blocks");
		expect(await reader(page).textContent()).toContain("Resolved: review complete");
		await page.evaluate(() => {
			(window as any).graphFailure = true;
		});
		await refresh.click();
		await page.getByRole("alert").getByText("Showing the last read", { exact: false }).waitFor();
		expect(await reader(page).textContent()).toContain("Resolved: review complete");
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
});

test("an old preload shows a relaunch message without breaking Chat or repository Knowledge", async () => {
	const { page, errors } = await openPage();
	try {
		await page.evaluate(() => {
			delete (window as any).agentWorkplace.workGraph;
		});
		await enterWorkGraph(page);
		await page
			.getByRole("alert")
			.getByText("Quit and relaunch Workplace to use the work graph.", { exact: false })
			.waitFor();
		await choose(page.getByRole("combobox", { name: "Knowledge mode" }), "wiki");
		await page.getByText("No .wiki pages in this repository.").waitFor();
		await enter(page, "Chat");
		expect(new URL(page.url()).search).toBe("?workplace=chat");
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
});

test("an organization endpoint stays under Overall and an unsupported historical relation remains filterable", async () => {
	const graph = fixture();
	graph.nodes.push({ id: "organization:atlas", kind: "organization", label: "Atlas org" });
	graph.edges.push({ ...graph.edges[0]!, id: "legacy", relation: "old_relation", to: "organization:atlas" });
	const { page, errors } = await openPage(900, graph);
	try {
		await enterWorkGraph(page);
		await find(page, "Layout work");
		await reader(page).getByRole("button", { name: "Atlas org", exact: true }).click();
		await reader(page).getByRole("heading", { name: "Atlas org", exact: true }).waitFor();
		expect(await chosen(page.getByRole("combobox", { name: "Work perspective" }))).toBe("overall");
		const relation = page.getByRole("combobox", { name: "Work relation" });
		await choose(relation, "old_relation");
		expect(await reader(page).textContent()).toContain("old relation");
		await page.evaluate(() => {
			const graph = (window as any).graph as WorkGraph;
			const legacy = graph.edges.find((edge) => edge.id === "legacy")!;
			graph.edges = graph.edges.filter((edge) => edge.id !== "legacy");
			graph.edges.push({ ...legacy, id: "replacement", relation: "produced", reason: "replacement recorded reason" });
		});
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await reader(page).getByText("replacement recorded reason", { exact: true }).waitFor();
		expect(await chosen(relation)).toBe("all");
		expect(await reader(page).textContent()).not.toContain("old relation");
		await choose(page.getByRole("combobox", { name: "Work perspective" }), "activity");
		expect(await page.getByRole("list", { name: "Matching work" }).getByText("Atlas org").count()).toBe(0);
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
});

test("read errors stay visible and explicit refresh recovers; an empty graph is not a missing dependency claim", async () => {
	const { page, errors } = await openPage();
	try {
		await page.evaluate(() => {
			(window as any).graphFailure = true;
		});
		await enterWorkGraph(page);
		await page.getByRole("alert").getByText("Graph temporarily unavailable").waitFor();
		await page.evaluate(() => {
			(window as any).graphFailure = false;
			(window as any).graph.edges = [];
			(window as any).graph.nodes = [];
		});
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await page.getByText("No recorded links match this view.", { exact: false }).waitFor();
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
});

test.runIf(!!process.env.AGENT_WORK_GRAPH_FIXTURE)(
	"renders anonymized real topology with the production canvas in light and dark",
	async () => {
		const graph = JSON.parse(readFileSync(process.env.AGENT_WORK_GRAPH_FIXTURE!, "utf8")) as WorkGraph;
		const { page, errors } = await openPage(900, graph);
		try {
			await enterWorkGraph(page);
			await page.getByRole("img", { name: "Work graph", exact: true }).waitFor();
			expect(await page.getByRole("group", { name: "Graph nodes" }).getByRole("button").count()).toBe(
				graph.nodes.length,
			);
			await page.waitForTimeout(3000);
			const folder = process.env.AGENT_WORLD_SHOTS;
			if (folder) {
				mkdirSync(folder, { recursive: true });
				await page.screenshot({ path: `${folder}/work-graph-light.png` });
			}
			if ((await page.getByRole("button", { name: "Theme: dark mode" }).getAttribute("aria-pressed")) !== "true")
				await page.getByRole("button", { name: "Theme: dark mode" }).click();
			await page.waitForTimeout(100);
			if (folder) await page.screenshot({ path: `${folder}/work-graph-dark.png` });
			expect(errors).toEqual([]);
		} finally {
			await page.close();
		}
	},
);
