import { useEffect, useMemo, useState } from "react";
import type { WorkGraph, WorkNode } from "../src/work-graph.js";
import { KnowledgeGraphView } from "./knowledge-graph.js";
import { Select } from "./workplace-fields.js";
import "./workplace-work-graph.css";

type Perspective = "overall" | "task" | "person" | "activity";
const activityKinds = new Set(["thread", "message", "commit", "pr", "file", "check"]);
const date = (at: number) => new Date(at).toLocaleString();

function byRecency(graph: WorkGraph) {
	const latest = new Map<string, number>();
	for (const edge of graph.edges) {
		const at = Math.max(edge.createdAt, edge.resolvedAt ?? edge.createdAt);
		for (const id of [edge.from, edge.to, edge.recordedBy]) latest.set(id, Math.max(latest.get(id) ?? at, at));
	}
	const recency = (id: string) => latest.get(id) ?? Number.NEGATIVE_INFINITY;
	return [...graph.nodes].sort(
		(a, b) => recency(b.id) - recency(a.id) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id),
	);
}

function WorkGraphBody({ graph, active }: { graph: WorkGraph; active: boolean }) {
	const [perspective, setPerspective] = useState<Perspective>("overall");
	const [anchorId, setAnchor] = useState<string>();
	const [selected, setSelected] = useState<string>();
	const [search, setSearch] = useState("");
	const [relationFilter, setRelation] = useState("all");
	const [status, setStatus] = useState("all");
	const [evidence, setEvidence] = useState("all");
	const nodes = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph]);
	const anchor = anchorId && nodes.has(anchorId) ? anchorId : undefined;
	const recent = useMemo(() => byRecency(graph), [graph]);
	const relationNames = useMemo(
		() => [...new Set([...Object.keys(graph.relations), ...graph.edges.map((edge) => edge.relation)])],
		[graph],
	);
	const relation = relationNames.includes(relationFilter) ? relationFilter : "all";
	if (relationFilter !== relation) setRelation(relation);
	const edges = useMemo(
		() =>
			graph.edges.filter(
				(edge) =>
					(relation === "all" || edge.relation === relation) &&
					(status === "all" || (status === "resolved") === (edge.resolvedAt !== null)) &&
					(evidence === "all" || (evidence === "inferred") === edge.inferred) &&
					(!anchor ||
						edge.from === anchor ||
						edge.to === anchor ||
						(perspective === "person" && edge.recordedBy === anchor)),
			),
		[graph, relation, status, evidence, anchor, perspective],
	);
	const shown = useMemo(() => {
		const ids = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
		if (anchor) ids.add(anchor);
		if (!anchor && relation === "all" && status === "all" && evidence === "all")
			for (const node of graph.nodes) ids.add(node.id);
		return {
			nodes: graph.nodes
				.filter((node) => ids.has(node.id))
				.map((node) => ({ ...node, path: node.id, group: node.kind })),
			edges: edges.map((edge) => ({
				from: edge.from,
				to: edge.to,
				kind: edge.relation,
				inferred: edge.inferred,
				resolved: edge.resolvedAt !== null,
			})),
		};
	}, [graph, edges, anchor, relation, status, evidence]);
	const current = shown.nodes.find((node) => node.id === selected);
	const links = current
		? edges.filter(
				(edge) =>
					edge.from === current.id ||
					edge.to === current.id ||
					(current.kind === "person" && edge.recordedBy === current.id),
			)
		: [];
	const matches = recent.filter(
		(node) =>
			(perspective === "overall" ||
				(perspective === "activity" ? activityKinds.has(node.kind) : node.kind === perspective)) &&
			`${node.id} ${node.label}`.toLowerCase().includes(search.trim().toLowerCase()),
	);
	const explore = (node: WorkNode) => {
		setPerspective(
			node.kind === "task" || node.kind === "person"
				? node.kind
				: activityKinds.has(node.kind)
					? "activity"
					: "overall",
		);
		setAnchor(node.id);
		setSelected(node.id);
		setSearch("");
	};
	return (
		<>
			<div className="wp-work-graph-filters">
				<Select
					label="Work perspective"
					value={perspective}
					options={[
						{ value: "overall", label: "Overall" },
						{ value: "task", label: "Task" },
						{ value: "person", label: "Person" },
						{ value: "activity", label: "Activity / evidence" },
					]}
					onChange={(value) => {
						setPerspective(value as Perspective);
						setAnchor(undefined);
						setSelected(undefined);
						setSearch("");
					}}
				/>
				<Select
					label="Work relation"
					value={relation}
					options={[
						{ value: "all", label: "All relations" },
						...relationNames.map((value) => ({ value, label: value.replaceAll("_", " ") })),
					]}
					onChange={setRelation}
				/>
				<Select
					label="Link status"
					value={status}
					options={[
						{ value: "all", label: "All statuses" },
						{ value: "open", label: "Unresolved" },
						{ value: "resolved", label: "Resolved" },
					]}
					onChange={setStatus}
				/>
				<Select
					label="Link evidence"
					value={evidence}
					options={[
						{ value: "all", label: "Explicit + inferred" },
						{ value: "explicit", label: "Explicit" },
						{ value: "inferred", label: "Inferred" },
					]}
					onChange={setEvidence}
				/>
				{anchor && (
					<button
						type="button"
						onClick={() => {
							setAnchor(undefined);
							setSelected(undefined);
						}}
					>
						Clear focus: {nodes.get(anchor)?.label}
					</button>
				)}
				<span>
					{shown.nodes.length} nodes / {edges.length} links
				</span>
				{!edges.length && <span>No recorded links match this view.</span>}
			</div>
			<div className={`wp-knowledge-body${current ? " has-detail" : ""}`}>
				<div className="wp-knowledge-map">
					<div className="wp-knowledge-search">
						<input
							type="search"
							aria-label="Find work"
							placeholder={`Find ${perspective === "overall" ? "a task, person or artifact" : perspective}...`}
							value={search}
							onChange={(event) => setSearch(event.target.value)}
						/>
						<ul aria-label="Matching work">
							{matches.map((node) => (
								<li key={node.id}>
									<button
										type="button"
										onClick={() => {
											if (
												perspective !== "overall" ||
												anchor ||
												!shown.nodes.some((visible) => visible.id === node.id)
											) {
												explore(node);
												return;
											}
											setSelected(node.id);
											setSearch("");
										}}
									>
										{node.label}
										<small>{node.id}</small>
									</button>
								</li>
							))}
							{!matches.length && <li>No matching recorded nodes</li>}
						</ul>
					</div>
					<KnowledgeGraphView
						graph={shown}
						active={active}
						selected={current?.id}
						onSelect={setSelected}
						label="Work graph"
						colourLabel="entity kind"
						highlightSelection={!anchor || current?.id !== anchor}
						directed
					/>
				</div>
				{current && (
					<aside className="wp-knowledge-detail" aria-label="Work relationship reader">
						<header>
							<h2>{current.label}</h2>
							<button type="button" aria-label="Close work reader" onClick={() => setSelected(undefined)}>
								Close
							</button>
						</header>
						<code>{current.id}</code>
						{current.status && <p>Task status: {current.status}</p>}
						<p>
							<button type="button" onClick={() => explore(current)}>
								Explore from here
							</button>
						</p>
						<h3>{links.length} recorded links</h3>
						<ul className="wp-work-links">
							{links.map((edge) => (
								<li key={edge.id}>
									<div className="wp-work-link-path">
										<button type="button" onClick={() => explore(nodes.get(edge.from)!)}>
											{nodes.get(edge.from)?.label ?? edge.from}
										</button>
										<strong>→ {edge.relation.replaceAll("_", " ")} →</strong>
										<button type="button" onClick={() => explore(nodes.get(edge.to)!)}>
											{nodes.get(edge.to)?.label ?? edge.to}
										</button>
									</div>
									{Object.hasOwn(graph.relations, edge.relation) && <p>{graph.relations[edge.relation]}</p>}
									<p>
										{edge.resolvedAt === null ? "Unresolved" : `Resolved: ${edge.resolution ?? "no resolution text"}`} ·{" "}
										{edge.inferred
											? `Inferred (${edge.confidence === null ? "unknown confidence" : `${Math.round(edge.confidence * 100)}% confidence`})`
											: "Explicit"}
									</p>
									{edge.reason && <p>{edge.reason}</p>}
									<small>
										Recorded by {nodes.get(edge.recordedBy)?.label ?? edge.recordedBy} · {date(edge.createdAt)}
										{edge.resolvedAt !== null ? ` · Resolved ${date(edge.resolvedAt)}` : ""}
									</small>
									<code>{edge.id}</code>
								</li>
							))}
						</ul>
					</aside>
				)}
			</div>
		</>
	);
}

export function WorkplaceWorkGraph({
	active,
	visible,
	organization,
	refresh,
}: {
	active: boolean;
	visible: boolean;
	organization?: string;
	refresh: number;
}) {
	const [loaded, setLoaded] = useState<{ key: string; graph: WorkGraph }>();
	const [error, setError] = useState<{ key: string; reason: string }>();
	const key = JSON.stringify([organization, refresh]);
	useEffect(() => {
		if (!active || !visible || !organization || loaded?.key === key) return;
		let live = true;
		setError(undefined);
		const read = async () => {
			const api = window.agentWorkplace.workGraph;
			if (typeof api?.graph !== "function") throw new Error("Quit and relaunch Workplace to use the work graph.");
			return api.graph({ organization });
		};
		void read()
			.then((result) => {
				if (!live) return;
				if (result.ok) setLoaded({ key, graph: result.graph });
				else setError({ key, reason: result.reason });
			})
			.catch((reason) => {
				if (live) setError({ key, reason: String(reason) });
			});
		return () => {
			live = false;
		};
	}, [active, visible, organization, key, loaded?.key]);
	const graph = loaded?.graph;
	const failure = error?.key === key ? error.reason : undefined;
	return (
		<section className="wp-work-graph-view" hidden={!visible} aria-label="Organization work graph">
			{!organization && <p className="wp-knowledge-empty">Choose an organization to explore its work.</p>}
			{failure && (
				<p className="wp-knowledge-error" role="alert">
					{graph ? `Refresh failed. Showing the last read. ${failure}` : failure}
				</p>
			)}
			{organization && !failure && loaded?.key !== key && (
				<p className="wp-knowledge-loading" role="status">
					{graph ? "Refreshing work graph..." : "Loading work graph..."}
				</p>
			)}
			{graph && <WorkGraphBody graph={graph} active={active && visible} />}
		</section>
	);
}
