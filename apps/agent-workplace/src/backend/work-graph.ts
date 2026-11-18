import { DatabaseSync } from "node:sqlite";
import { type Link, organizationOf, relations } from "../../../../components/session-state/src/links.js";
import { rootOf, taskOrganization } from "../../../../components/session-state/src/tree.js";
import type { WorkGraph, WorkGraphApi, WorkNode } from "../work-graph.js";
import type { WorldSnapshot } from "../world.js";

export function openWorkGraph(path: string, snapshot: () => WorldSnapshot, vocabulary: string | URL): WorkGraphApi {
	return {
		async graph(request) {
			let db: DatabaseSync | undefined;
			try {
				if (typeof request?.organization !== "string" || !request.organization)
					throw new Error("Choose an organization to explore its work.");
				try {
					db = new DatabaseSync(path, { readOnly: true });
				} catch {
					return { ok: false, reason: "The work graph store is unavailable." };
				}
				const store = db;
				store.exec("begin");
				const organization = request.organization;
				if (
					!store
						.prepare(
							"select 1 from sessions where id = ? and kind = 'root' and reports_to is null and retired_at is null",
						)
						.get(organization)
				)
					throw new Error("Choose a current organization root.");
				if (!db.prepare("select 1 from pragma_table_info('links') where name = 'organization'").get())
					throw new Error("Update the session-state runtime to read work links.");
				const graph: WorkGraph = { organization, nodes: [], edges: [], relations: relations(vocabulary) };
				const nodes = new Map<string, WorkNode>();
				const world = snapshot();
				const titles = new Map((world.workplace?.workHistory ?? []).map((task) => [task.id, task]));
				const inside = (kind: string, id: string): boolean => {
					if (kind === "task") return (taskOrganization(store, id) ?? organization) === organization;
					if (kind === "person" || kind === "organization") return rootOf(store, id) === organization;
					return true;
				};
				const add = (kind: string, id: string): string => {
					const key = `${kind}:${id}`;
					if (nodes.has(key)) return key;
					const node: WorkNode = { id: key, kind, label: id };
					if (kind === "task") {
						const task = taskOrganization(store, id) === organization ? titles.get(id) : undefined;
						node.label = task?.title ?? id;
						node.status = task?.status;
					} else if (kind === "person" || kind === "organization") {
						const person = store.prepare("select name from sessions where id = ? and kind = 'root'").get(id) as
							| { name: string | null }
							| undefined;
						node.label = person?.name ?? id;
					}
					nodes.set(key, node);
					return key;
				};
				for (const link of db.prepare("select * from links order by created_at, id").all() as unknown as Link[]) {
					if (
						organizationOf(db, link) !== organization ||
						!inside(link.from_kind, link.from_id) ||
						!inside(link.to_kind, link.to_id)
					)
						continue;
					graph.edges.push({
						id: link.id,
						from: add(link.from_kind, link.from_id),
						to: add(link.to_kind, link.to_id),
						relation: link.relation,
						reason: link.reason,
						recordedBy: inside("person", link.recorded_by)
							? add("person", link.recorded_by)
							: `person:${link.recorded_by}`,
						inferred: link.inferred === 1,
						confidence: link.confidence,
						createdAt: link.created_at,
						resolvedAt: link.resolved_at,
						resolution: link.resolution,
					});
				}
				graph.nodes = [...nodes.values()];
				return { ok: true, graph };
			} catch (error) {
				return { ok: false, reason: error instanceof Error ? error.message : String(error) };
			} finally {
				db?.close();
			}
		},
	};
}
