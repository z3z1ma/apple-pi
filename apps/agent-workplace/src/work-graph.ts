export interface WorkNode {
	id: string;
	kind: string;
	label: string;
	status?: string | null;
}

export interface WorkEdge {
	id: string;
	from: string;
	to: string;
	relation: string;
	reason: string | null;
	recordedBy: string;
	inferred: boolean;
	confidence: number | null;
	createdAt: number;
	resolvedAt: number | null;
	resolution: string | null;
}

export interface WorkGraph {
	organization: string;
	nodes: WorkNode[];
	edges: WorkEdge[];
	relations: Record<string, string>;
}

export interface WorkGraphApi {
	graph(request: { organization: string }): Promise<{ ok: true; graph: WorkGraph } | { ok: false; reason: string }>;
}
