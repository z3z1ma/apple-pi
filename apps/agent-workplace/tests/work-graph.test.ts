import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { recordLink, relations, resolveLink } from "../../../components/session-state/src/links.js";
import { migrate } from "../../../components/session-state/src/schema.js";
import { openWorkGraph } from "../src/backend/work-graph.js";
import type { WorldSnapshot } from "../src/world.js";

let dir: string;
let vocabulary: string;
let db: DatabaseSync;
let graph: ReturnType<typeof openWorkGraph>;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "work-graph-"));
	const path = join(dir, "state.db");
	vocabulary = join(dir, "relations.json");
	writeFileSync(vocabulary, JSON.stringify(relations()));
	db = new DatabaseSync(path);
	migrate(db);
	for (const [id, manager] of [
		["atlas", null],
		["engineer", "atlas"],
		["beacon", null],
	])
		db.prepare(
			"insert into sessions (id, kind, cwd, name, reports_to, run_state, generation, source, updated_at) values (?, 'root', ?, ?, ?, 'idle', 1, 'test', 0)",
		).run(id, dir, `${id} name`, manager);
	for (const [id, organization] of [
		["layout", "atlas"],
		["access", "atlas"],
		["foreign", "beacon"],
	])
		db.prepare(
			"insert into work_tasks (id, bundle, project, organization, ephemeral, thread) values (?, ?, ?, ?, 1, ?)",
		).run(id!, join(dir, id!), dir, organization!, `task:${id}`);
	const world = {
		connected: true,
		headquarters: [],
		characters: [],
		workplace: {
			threads: [],
			tasks: [],
			escalations: [],
			workHistory: [
				{ id: "layout", title: "Layout work", status: "in-progress" },
				{ id: "access", title: "Access work", status: "done" },
				{ id: "foreign", title: "PRIVATE foreign task", status: "done" },
			],
		},
	} as unknown as WorldSnapshot;
	graph = openWorkGraph(path, () => world, vocabulary);
});
afterEach(() => {
	db.close();
	rmSync(dir, { recursive: true, force: true });
});
const entity = (kind: string, id: string) => ({ kind, id });
function link(
	id: string,
	from = entity("task", "layout"),
	to = entity("task", "access"),
	relation = "blocks",
	sender = "engineer",
) {
	recordLink(db, id, sender, { from, to, relation, reason: `${id} reason` }, 100);
}

test("returns distinct records for the same endpoints, with direction, resolution and provenance, without changing them", async () => {
	link("wait");
	link("supersedes", entity("task", "layout"), entity("task", "access"), "supersedes");
	recordLink(
		db,
		"guess",
		"engineer",
		{
			from: entity("check", "test run"),
			to: entity("task", "layout"),
			relation: "verifies",
			inferred: true,
			confidence: 0.7,
			reason: "Reported check",
		},
		110,
	);
	resolveLink(db, "atlas", "wait", "done", 200);
	const before = db.prepare("select * from links order by id").all();
	const result = await graph.graph({ organization: "atlas" });
	if (!result.ok) throw new Error(result.reason);
	expect(result.graph.edges).toHaveLength(3);
	expect(result.graph.edges.find((edge) => edge.id === "wait")).toMatchObject({
		id: "wait",
		from: "task:layout",
		to: "task:access",
		relation: "blocks",
		resolvedAt: 200,
		resolution: "done",
		recordedBy: "person:engineer",
		inferred: false,
	});
	expect(result.graph.edges.find((edge) => edge.id === "supersedes")).toMatchObject({
		from: "task:layout",
		to: "task:access",
		relation: "supersedes",
		resolvedAt: null,
	});
	expect(result.graph.edges.find((edge) => edge.id === "guess")).toMatchObject({
		id: "guess",
		from: "check:test run",
		to: "task:layout",
		inferred: true,
		confidence: 0.7,
		resolvedAt: null,
	});
	expect(result.graph.nodes).toContainEqual({
		id: "task:layout",
		kind: "task",
		label: "Layout work",
		status: "in-progress",
	});
	expect(result.graph.nodes).toContainEqual({ id: "person:engineer", kind: "person", label: "engineer name" });
	expect(result.graph.relations.blocks).toBe(relations().blocks);
	expect(db.prepare("select * from links order by id").all()).toEqual(before);
});

test("scopes anchored and legacy links and suppresses foreign task/person/organization endpoints", async () => {
	link("local");
	link("foreign", entity("task", "foreign"), entity("file", "PRIVATE foreign.ts"), "produced", "beacon");
	link("legacy");
	db.prepare("update links set organization = null, recorded_by = 'deleted' where id = 'legacy'").run();
	for (const [id, kind, target] of [
		["old-task", "task", "foreign"],
		["old-person", "person", "beacon"],
		["old-org", "organization", "beacon"],
	]) {
		link(id!);
		db.prepare("update links set to_kind = ?, to_id = ?, reason = 'PRIVATE legacy reason' where id = ?").run(
			kind!,
			target!,
			id!,
		);
	}
	const result = await graph.graph({ organization: "atlas" });
	if (!result.ok) throw new Error(result.reason);
	expect(result.graph.edges.map((edge) => edge.id)).toEqual(["legacy", "local"]);
	expect(JSON.stringify(result)).not.toContain("PRIVATE");
	const other = await graph.graph({ organization: "beacon" });
	if (!other.ok) throw new Error(other.reason);
	expect(other.graph.edges.map((edge) => edge.id)).toEqual(["foreign"]);
});

test("follows merged organizational anchors and preserves links after recorder removal", async () => {
	link("retained");
	db.prepare("delete from sessions where id = 'engineer'").run();
	db.prepare("update sessions set reports_to = 'beacon' where id = 'atlas'").run();
	expect(await graph.graph({ organization: "atlas" })).toMatchObject({ ok: false });
	const result = await graph.graph({ organization: "beacon" });
	if (!result.ok) throw new Error(result.reason);
	expect(result.graph.edges).toHaveLength(1);
	expect(result.graph.edges[0]!.recordedBy).toBe("person:engineer");
	expect(result.graph.nodes.find((node) => node.id === "person:engineer")).toBeUndefined();
});

test("refuses a retired workspace before physical cleanup while it was readable before retirement", async () => {
	link("before-retirement");
	expect(await graph.graph({ organization: "atlas" })).toMatchObject({
		ok: true,
		graph: { edges: [{ id: "before-retirement" }] },
	});
	db.prepare("update sessions set retired_at = 300 where id = 'atlas'").run();
	expect(await graph.graph({ organization: "atlas" })).toEqual({
		ok: false,
		reason: "Choose a current organization root.",
	});
	expect(db.prepare("select id from sessions where id = 'atlas'").get()).toEqual({ id: "atlas" });
});

test("refresh reads changed definitions and retains historical relations without a definition", async () => {
	link("wait");
	const before = await graph.graph({ organization: "atlas" });
	if (!before.ok) throw new Error(before.reason);
	expect(before.graph.relations).not.toHaveProperty("mentors");
	writeFileSync(vocabulary, JSON.stringify({ mentors: "The first mentors the second." }));
	const after = await graph.graph({ organization: "atlas" });
	if (!after.ok) throw new Error(after.reason);
	expect(after.graph.relations).toEqual({ mentors: "The first mentors the second." });
	expect(after.graph.edges[0]).toMatchObject({ id: "wait", relation: "blocks" });
});

test("keeps unknown artifact references literal and returns empty versus unavailable distinctly", async () => {
	expect(await graph.graph({ organization: "atlas" })).toMatchObject({ ok: true, graph: { nodes: [], edges: [] } });
	link("named", entity("check", "command and time"), entity("commit", "named hash"), "verifies");
	const result = await graph.graph({ organization: "atlas" });
	if (!result.ok) throw new Error(result.reason);
	expect(result.graph.nodes).toContainEqual({ id: "commit:named hash", kind: "commit", label: "named hash" });
	expect(await graph.graph({ organization: "engineer" })).toMatchObject({ ok: false });
	expect(await graph.graph({ organization: "missing" })).toMatchObject({ ok: false });
	const absent = join(dir, "absent.db");
	const unavailable = openWorkGraph(
		absent,
		() => {
			throw new Error("unused");
		},
		vocabulary,
	);
	expect(await unavailable.graph({ organization: "atlas" })).toMatchObject({
		ok: false,
		reason: "The work graph store is unavailable.",
	});
	expect(existsSync(absent)).toBe(false);
});
