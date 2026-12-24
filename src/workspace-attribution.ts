import { dirname, join } from "node:path";
import type { Host } from "./host.ts";
import { emptyTreeBase } from "./core/workspace-changes.ts";
import { isSideThreadName } from "./core/trajectory-name.ts";
import type {
  AttributionCandidate,
  AttributionEvidence,
  AttributionRecommendation,
  GitAuthorEvidence,
  WorkspaceAttribution,
} from "./core/workspace-attribution.ts";
import {
  selection,
  retainedPatch,
  exactFileRevisions,
  commitAuthor,
  blameSelection,
} from "./workspace-attribution-patch.ts";

import {
  compareCandidates,
  compareEvidence,
  recommendCandidate,
  recommendFallback,
} from "./workspace-attribution-recommendation.ts";

const MAX_RECORDS = 100;
const MAX_COMMANDS = 2000;
const MAX_CANDIDATES = 20;
const MAX_EVIDENCE = 4;
function literalPath(command: string, path: string) {
  const quoted = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const token = `(?:^|[\\s'"(=;<>])${quoted}(?=$|[\\s'"\\);,:<>])`;
  return new RegExp(token).test(command);
}

function editHint(command: string, path: string) {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Deliberately conservative syntax hints; a shell program can contain comments, examples, or unused branches.
  const literal = `(?:["']${escaped}["']|${escaped})(?=$|[\\s;])`;
  return new RegExp(`(?:^|[^<])>>?\\s*${literal}|^\\*\\*\\* (?:Update|Add|Delete) File: ${escaped}$`, "m").test(
    command,
  );
}

type Capture = Awaited<ReturnType<typeof retainedPatch>>;
type Picked = ReturnType<typeof selection>;
type QueryHost = Pick<Host, "call">;
type AddEvidence = (id: string, name: string, retired: string | null, evidence: AttributionEvidence) => void;

function endpointAuthor(capture: Capture, pick: Picked) {
  const { base, target } = capture.revisions!;
  return commitAuthor(capture, pick?.side === "old" && base !== emptyTreeBase ? base : target);
}
async function gitFacts(capture: Capture, pick: Picked, limitations: string[]) {
  let authors: GitAuthorEvidence[] = [];
  let scope: WorkspaceAttribution["scope"] = "file";
  if (!capture.revisions) {
    limitations.push(
      "Working-tree comparisons do not pin commits for both sides; no Git blame is inferred from current HEAD or index.",
    );
  } else {
    try {
      const blamed = pick && (await blameSelection(capture, pick));
      if (blamed) {
        authors = blamed;
        scope = "lines";
      } else {
        authors = [await endpointAuthor(capture, pick)];
      }
    } catch {
      limitations.push("Pinned Git author metadata was unavailable or exceeded the read limit.");
    }
    if (scope === "file")
      limitations.push(
        "Commit metadata describes the comparison endpoint, not necessarily the selected file's editor or the author of any particular line.",
      );
  }
  if (pick && scope === "file")
    limitations.push(
      "The selected lines could not be verified against a pinned Git blame result; agent evidence is file-level only.",
    );
  return { authors, scope };
}

async function query(host: QueryHost, sql: string, params: string[]) {
  const result = await host.call(null, "introspect", { query: sql, params }, AbortSignal.timeout(5000), true);
  return result.rows as unknown[][];
}
function linkRows(host: QueryHost, capture: Capture, filePath: string) {
  // Recognize a small explicit vocabulary of authorship *assertions*. The claimant may be a peer
  // or the human, not the named agent; a citation or arbitrary relation is only contextual.
  return query(
    host,
    `WITH relevant AS (
    SELECT l.*,
      CASE
        WHEN l.to_kind='file' AND l.from_kind IN ('trajectory','entry') AND lower(l.relation) IN ('authored','wrote','created','edited','modified') THEN l.from_agent
        WHEN l.from_kind='file' AND l.to_kind IN ('trajectory','entry') AND lower(l.relation) IN ('authored-by','written-by','created-by','edited-by','modified-by') THEN l.to_agent
      END AS claimed_author
    FROM links l WHERE (l.from_kind='file' AND l.from_key IN (?,?)) OR (l.to_kind='file' AND l.to_key IN (?,?))
    ORDER BY l.id DESC LIMIT ${MAX_RECORDS + 1}
  ) SELECT l.id,t.id,t.name,t.retired_at,l.relation,l.from_kind,l.from_key,l.from_revision,l.to_kind,l.to_key,l.to_revision,l.author_id,l.source_entry_id,l.claimed_author,l.created_at
    FROM relevant l JOIN trajectories t ON t.id=coalesce(l.claimed_author,l.author_id) AND t.id!='workspace' ORDER BY l.id DESC`,
    [filePath, capture.path, filePath, capture.path],
  );
}
function commandRows(host: QueryHost, capture: Capture, filePath: string) {
  // Pin the command window before touching transcript JSON. Visit each matching
  // agent's assistant entries once, even for paths named by many commands.
  // CROSS JOIN fixes loop order; SQLite takes entry_id from the min(seq)
  // row if a call ID repeats. Unmatched commands still count toward truncation.
  return query(
    host,
    `WITH recent AS (SELECT id FROM commands ORDER BY id DESC LIMIT ${MAX_COMMANDS}),
    matched AS MATERIALIZED (
      SELECT c.id,c.trajectory_id,c.call_id,c.command,c.exit_code,c.state,c.queued_at,c.ended_at,t.name,t.retired_at,t.cwd
      FROM recent r JOIN commands c ON c.id=r.id JOIN trajectories t ON t.id=c.trajectory_id
      WHERE t.id!='workspace' AND length(c.command)<=32768 AND (instr(c.command,?)>0 OR (t.cwd=? AND instr(c.command,?)>0))
      ORDER BY c.id DESC LIMIT ${MAX_RECORDS + 1}
    ), origins AS (
      SELECT c.id,e.id AS entry_id,min(e.seq) AS first_seq FROM (SELECT DISTINCT trajectory_id FROM matched) a
      CROSS JOIN entries e CROSS JOIN json_each(e.entry,'$.message.content') b CROSS JOIN matched c
      WHERE e.trajectory_id=a.trajectory_id AND e.role='assistant' AND json_extract(b.value,'$.type')='toolCall'
        AND c.trajectory_id=e.trajectory_id AND c.call_id=json_extract(b.value,'$.id') GROUP BY c.id
    )
    SELECT c.id,c.trajectory_id,c.name,c.retired_at,c.cwd,c.command,c.exit_code,c.state,o.entry_id,coalesce(c.ended_at,c.queued_at)
    FROM matched c LEFT JOIN origins o ON o.id=c.id ORDER BY c.id DESC`,
    [filePath, capture.root, capture.file],
  );
}
function agentRows(host: QueryHost) {
  return query(
    host,
    `SELECT id,name,retired_at,created_at FROM trajectories WHERE id!='workspace' ORDER BY created_at DESC LIMIT 1001`,
    [],
  );
}

function revisionMatches(
  path: string,
  rev: string | null,
  filePath: string,
  patchPath: string,
  revision: string,
  files: Set<string>,
) {
  return (path === patchPath && rev === revision) || (path === filePath && !!rev && files.has(rev));
}
function linkEvidence(rows: unknown[][], add: AddEvidence, capture: Capture, revision: string, files: Set<string>) {
  const filePath = join(capture.root, capture.file);
  for (const row of rows.slice(0, MAX_RECORDS)) {
    const [
      id,
      actor,
      name,
      retired,
      relation,
      fromKind,
      from,
      fromRev,
      toKind,
      to,
      toRev,
      author,
      entry,
      claim,
      recordedAt,
    ] = row as [
      number,
      string,
      string,
      string | null,
      string,
      string,
      string,
      string | null,
      string,
      string,
      string | null,
      string | null,
      string | null,
      string | null,
      string,
    ];
    const match = (kind: string, path: string, rev: string | null) =>
      kind === "file" && revisionMatches(path, rev, filePath, capture.path, revision, files);
    const exact = match(fromKind, from, fromRev) || match(toKind, to, toRev);
    const scope = exact ? "references exact captured content" : "names this path, not a verified matching revision";
    const detail = claim
      ? "an authorship assertion, not a verified write."
      : "its author may have read, not written, it.";
    add(actor, name, retired, {
      kind: exact ? "revision-link" : "path-link",
      ref: author && entry ? `entry:${author}/${entry}` : `link:${id}`,
      reason: `Recorded link #${id} (${relation}) ${scope}; ${detail}`,
      assertsAuthorship: claim !== null,
      recordedAt,
    });
  }
}
function commandEvidence(rows: unknown[][], add: AddEvidence, capture: Capture) {
  const filePath = join(capture.root, capture.file);
  for (const row of rows.slice(0, MAX_RECORDS)) {
    const [id, actor, name, retired, cwd, command, exit, state, entry, recordedAt] = row as [
      number,
      string,
      string,
      string | null,
      string,
      string,
      number | null,
      string,
      string | null,
      string,
    ];
    if (!entry) continue;
    const paths = cwd === capture.root ? [filePath, capture.file, `./${capture.file}`] : [filePath];
    if (!paths.some((path) => literalPath(command, path))) continue;
    const edit = state === "exited" && exit === 0 && paths.some((path) => editHint(command, path));
    add(actor, name, retired, {
      kind: edit ? "write-command" : "path-command",
      ref: `entry:${actor}/${entry}`,
      recordedAt,
      reason: edit
        ? `Successful recorded command #${id} has edit-like syntax naming this path. It does not prove a write or matching bytes.`
        : `Recorded command #${id} explicitly mentions this path; it may only have read or discussed it.`,
    });
  }
}
function existedAtCommit(created: string, retired: string | null, author: GitAuthorEvidence) {
  const at = Date.parse(author.date);
  return Date.parse(created) < at + 1000 && (!retired || Date.parse(retired) >= at);
}
function nameEvidence(
  rows: unknown[][],
  add: AddEvidence,
  authors: GitAuthorEvidence[],
  capture: Capture,
  revision: string,
) {
  if (!authors.length) return;
  const byName = Map.groupBy(authors, (author) => author.name.toLowerCase());
  for (const row of rows.slice(0, 1000)) {
    const [id, name, retired, created] = row as [string, string, string | null, string];
    for (const author of byName.get(name.toLowerCase()) ?? []) {
      if (!existedAtCommit(created, retired, author)) continue;
      add(id, name, retired, {
        kind: "git-name",
        ref: `file:${capture.path}@${revision}`,
        reason: `Git author name on ${author.commit.slice(0, 12)} exactly matches this agent's name; the agent existed on the author date. This is only a name match.`,
      });
    }
  }
}
function collectCandidates() {
  const candidates = new Map<string, AttributionCandidate>();
  const add: AddEvidence = (id, name, retired, evidence) => {
    // A generated side thread explores an earlier answer; never recursively recommend it as author context.
    if (isSideThreadName(name)) return;
    const candidate = candidates.get(id) ?? { agentId: id, agentName: name, retired: retired !== null, evidence: [] };
    if (!candidate.evidence.some((e) => e.ref === evidence.ref && e.kind === evidence.kind))
      candidate.evidence.push(evidence);
    candidates.set(id, candidate);
  };
  const ranked = () => {
    let truncated = candidates.size > MAX_CANDIDATES;
    const values = [...candidates.values()]
      .map((candidate) => {
        candidate.evidence.sort(compareEvidence);
        if (candidate.evidence.length > MAX_EVIDENCE) truncated = true;
        return { ...candidate, evidence: candidate.evidence.slice(0, MAX_EVIDENCE) };
      })
      .sort(compareCandidates)
      .slice(0, MAX_CANDIDATES);
    return { values, truncated };
  };
  return { add, ranked };
}

// Check only bounded recent commands mentioning a directory, not shell substring similarity. This is
// context for fallback, not evidence of authorship of the file itself.
async function directoryMentions(host: QueryHost, capture: Capture) {
  const dir = dirname(capture.file);
  if (dir === ".") return new Set<string>();
  const absolute = join(capture.root, dir);
  const rows = await query(
    host,
    `WITH recent AS (SELECT trajectory_id,command FROM commands ORDER BY id DESC LIMIT ${MAX_COMMANDS})
    SELECT c.trajectory_id,c.command,t.cwd FROM recent c JOIN trajectories t ON t.id=c.trajectory_id
    WHERE t.retired_at IS NULL AND length(c.command)<=32768 AND (instr(c.command,?)>0 OR (t.cwd=? AND instr(c.command,?)>0)) LIMIT ${MAX_RECORDS}`,
    [absolute, capture.root, dir],
  );
  const ids = new Set<string>();
  for (const [id, command, cwd] of rows as [string, string, string][]) {
    if (directoryPath(command, absolute) || (cwd === capture.root && directoryPath(command, dir))) ids.add(id);
  }
  return ids;
}
function directoryPath(command: string, dir: string) {
  const escaped = dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return literalPath(command, dir) || new RegExp(`(?:^|[\\s'"(=;<>])(?:\\./)?${escaped}/`).test(command);
}
async function fallbackAgent(host: QueryHost, capture: Capture) {
  const [rows, mentions] = await Promise.all([
    query(
      host,
      `WITH local AS (SELECT id,name,cwd FROM trajectories WHERE id!='workspace' AND retired_at IS NULL AND (cwd=? OR substr(cwd,1,length(?)+1)=?||'/') ORDER BY created_at DESC,id LIMIT 1000)
      SELECT id,name,cwd,(SELECT at FROM entry_times WHERE trajectory_id=local.id AND role='assistant' ORDER BY at DESC LIMIT 1) FROM local`,
      [capture.root, capture.root, capture.root],
    ),
    directoryMentions(host, capture),
  ]);
  const agents = (rows as [string, string, string, string | null][]).flatMap(([id, name, cwd, recent]) =>
    recent && !isSideThreadName(name) ? [{ id, name, cwd, recent, directoryMention: mentions.has(id) }] : [],
  );
  return recommendFallback(agents, capture.root, capture.file);
}
async function recommendedAgent(
  host: QueryHost,
  capture: Capture,
  candidates: AttributionCandidate[],
): Promise<AttributionRecommendation | null> {
  const recommendation = recommendCandidate(candidates) ?? (await fallbackAgent(host, capture));
  if (!recommendation) return null;
  // Pin the latest committed transcript cut as of this recommendation; it is context, not a claimed
  // historical authored edit entry (the actual edit could be earlier or outside the host record).
  const rows = await query(host, `SELECT entry_id FROM transcript WHERE trajectory_id=? ORDER BY seq DESC LIMIT 1`, [
    recommendation.agentId,
  ]);
  const entry = rows[0]?.[0];
  return typeof entry === "string" ? { ...recommendation, entry } : recommendation;
}
export async function workspaceAttribution(
  host: Pick<Host, "sharedRoot" | "call">,
  cwd: string,
  params: URLSearchParams,
): Promise<WorkspaceAttribution> {
  const revision = params.get("revision") ?? "";
  const capture = await retainedPatch({ cwd, sharedRoot: host.sharedRoot }, revision),
    pick = selection(params),
    filePath = join(capture.root, capture.file);
  const limitations = [
    "The host records commands and assertions, not authenticated filesystem writes. Candidates are people to ask, not proven authors.",
    "Git author metadata is self-reported; an exact agent-name match alone is not proof of identity.",
    "Generated side-thread trajectories are excluded from attribution candidates and contextual fallback.",
    `Command evidence looks at the latest ${MAX_COMMANDS} recorded launches only. Relative paths require the agent's recorded cwd to equal the repository root; shell programs may change directories or write indirectly.`,
  ];
  const [{ authors, scope }, fileRevisions, links, commands, agents] = await Promise.all([
    gitFacts(capture, pick, limitations),
    exactFileRevisions(capture),
    linkRows(host, capture, filePath),
    commandRows(host, capture, filePath),
    agentRows(host),
  ]);
  const { add, ranked } = collectCandidates();
  linkEvidence(links, add, capture, revision, fileRevisions);
  commandEvidence(commands, add, capture);
  nameEvidence(agents, add, authors, capture, revision);
  const { values: candidates, truncated } = ranked();
  const recommended = await recommendedAgent(host, capture, candidates);
  return {
    revision,
    file: capture.file,
    source: capture.source,
    scope,
    gitAuthors: authors,
    candidates,
    recommended,
    status: candidates.length ? "candidates" : "no-match",
    limitations,
    truncated: truncated || links.length > MAX_RECORDS || commands.length > MAX_RECORDS || agents.length > 1000,
  };
}
