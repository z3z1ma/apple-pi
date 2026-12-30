// Read-only GitHub REST helper for the GitHub Workbench app. Reads one JSON request on stdin and prints one compact JSON
// object: {at, viewer, ...fields, warnings} or {error}. Every network request is `gh api --hostname github.com --method GET` with
// an argv array (no shell) and a path built only from validated, percent-encoded components (no gh {placeholders}).
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";

const HOST = "github.com";
const OUTPUT_LIMIT = 1_000_000; // bytes of stdout; keeps applePi.run payloads and page rendering responsive
const CALL_TIMEOUT_MS = 25_000;
const CALL_BUFFER = 32 * 1024 * 1024;
const LIST_BODY = 1000;
const DETAIL_BODY = 20_000;
const COMMENT_BODY = 8000;
const PATCH_LIMIT = 48_000;
const PATCH_TOTAL = 600_000;
const TEXT_BYTES = 800_000;
const TREE_LIMIT = 3000;
const ISSUE_LIMIT = 50;

const SHA = /^[0-9a-f]{40}$/;
const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
const NAME = /^(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const REF = /^(?![-./])(?!.*\.\.)(?!.*\/\/)(?!.*\/\.)(?!.*@\{)(?!.*\.lock$)(?!.*[./]$)[A-Za-z0-9._/+-]{1,250}$/;
const SAFE_PATH = /^[A-Za-z0-9._~%/?=&-]+$/;
const GENERATED =
  /(^|\/)(node_modules|vendor|third_party|dist|build|out|target|coverage|\.next|__pycache__|Pods)\/|\.min\.(js|css)$|\.map$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|go\.sum|poetry\.lock|composer\.lock|Gemfile\.lock)$|\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|eot|mp4|mov|jar|so|dylib|dll|exe|bin)$/i;

class Fail extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const clip = (value, limit) =>
  typeof value === "string" && value.length > limit ? `${value.slice(0, limit)}…` : (value ?? null);
// oxlint-disable-next-line no-control-regex
const safeText = (value, limit = 200) => clip(String(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ""), limit);
const pick = (object, keys) =>
  Object.fromEntries(keys.filter((key) => object?.[key] !== undefined).map((key) => [key, object[key]]));
const user = (u) => (u ? pick(u, ["login"]) : null);
const labels = (list) => (list ?? []).map((label) => pick(label, ["name"]));

function ghEnv() {
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1", GH_PAGER: "cat" };
  for (const key of ["GH_DEBUG", "DEBUG", "GH_REPO", "GH_HOST"]) delete env[key];
  env.GH_NO_EXTENSION_UPDATE_NOTIFIER = "1";
  return env;
}

function apiMessage(stdout) {
  try {
    const message = JSON.parse(stdout)?.message;
    return typeof message === "string" ? safeText(message) : "";
  } catch {
    return "";
  }
}

function transportProblem(stderr) {
  if (/auth login|not logged|no oauth token|authentication required|GH_TOKEN/i.test(stderr))
    return "gh is not signed in to github.com (run gh auth login).";
  if (/dial tcp|no such host|connection refused|i\/o timeout|tls|proxy/i.test(stderr))
    return "Could not reach github.com.";
  return "GitHub CLI request failed.";
}

function httpProblem(status, message) {
  if (status === 401) return "GitHub rejected the gh credentials (HTTP 401).";
  if ((status === 403 || status === 429) && /rate limit/i.test(message)) return "GitHub API rate limit exceeded.";
  if (status === 404) return "Not found, or not visible to the signed-in account (HTTP 404).";
  return `GitHub API error (HTTP ${status})${message ? `: ${message}` : "."}`;
}

function describe(error, stdout, stderr) {
  if (error.code === "ENOENT") return new Fail("GitHub CLI (gh) is not installed or not on PATH.");
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return new Fail("GitHub response too large.");
  if (error.killed || error.signal) return new Fail("GitHub request timed out.");
  const status = Number(/HTTP (\d{3})/.exec(stderr)?.[1]);
  if (!status) return new Fail(transportProblem(stderr));
  return new Fail(httpProblem(status, apiMessage(stdout)), status);
}

function parseBody(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Fail("GitHub returned non-JSON output.");
  }
}

function gh(path) {
  if (!SAFE_PATH.test(path) || path.split(/[/?&]/).some((part) => part === "." || part === ".."))
    throw new Fail("Refused unsafe API path.");
  const args = ["api", "--hostname", HOST, "--method", "GET", "-H", "Accept: application/vnd.github+json"];
  args.push("-H", "X-GitHub-Api-Version: 2022-11-28", path);
  const options = {
    env: ghEnv(),
    timeout: CALL_TIMEOUT_MS,
    maxBuffer: CALL_BUFFER,
    encoding: "utf8",
    windowsHide: true,
  };
  return new Promise((resolve, reject) => {
    const child = execFile("gh", args, options, (error, stdout, stderr) => {
      try {
        if (error) throw describe(error, stdout, stderr);
        resolve(parseBody(stdout));
      } catch (failure) {
        reject(failure);
      }
    });
    child.stdin?.end();
  });
}

const withQuery = (path, query) => `${path}${path.includes("?") ? "&" : "?"}${query}`;

async function pages(path, { max = 3, per = 100, key } = {}) {
  const items = [];
  for (let page = 1; page <= max; page++) {
    const body = await gh(withQuery(path, `per_page=${per}&page=${page}`));
    const batch = key ? body?.[key] : body;
    if (!Array.isArray(batch)) throw new Fail("Unexpected GitHub response shape.");
    items.push(...batch);
    if (batch.length < per) return { items, more: false };
  }
  return { items, more: true };
}

async function section(name, warnings, task, fallback = []) {
  try {
    return await task();
  } catch (error) {
    if (!(error instanceof Fail)) throw error;
    warnings.push(`${name}: ${error.message}`);
    return fallback;
  }
}

function listed(name, warnings, path, map, options) {
  return section(name, warnings, async () => {
    const { items, more } = await pages(path, options);
    if (more) warnings.push(`${name}: showing the first ${items.length}; more may exist`);
    return items.map(map);
  });
}

// ---- REST object subsets (GitHub's own snake_case names) ----

const repoOut = (r) => ({
  ...pick(r, ["full_name", "private", "visibility", "default_branch", "archived", "language"]),
  description: clip(r.description, LIST_BODY),
  license: r.license ? pick(r.license, ["spdx_id"]) : null,
});

const branchOut = (b) => ({ name: b.name, commit: { sha: b.commit?.sha } });
const commitOut = (c) => ({
  sha: c.sha,
  commit: { message: clip(c.commit?.message, 4000), author: pick(c.commit?.author, ["name", "date"]) },
  author: user(c.author),
  parents: (c.parents ?? []).map((p) => ({ sha: p.sha })),
});
const runOut = (r) => ({
  ...pick(r, ["id", "name", "display_title", "run_number", "run_attempt", "event", "status", "conclusion"]),
  ...pick(r, ["head_branch", "head_sha", "workflow_id", "created_at", "updated_at", "run_started_at"]),
  actor: user(r.actor),
});
const issueOut = (limit) => (i) => ({
  ...pick(i, ["id", "number", "title", "state", "created_at", "updated_at"]),
  body: clip(i.body, limit),
  user: user(i.user),
  labels: labels(i.labels),
});
const pullOut = (limit) => (p) => ({
  ...issueOut(limit)(p),
  draft: p.draft,
  head: pick(p.head, ["ref", "sha"]),
  base: pick(p.base, ["ref", "sha"]),
});
const releaseOut =
  (limit, assets = 0) =>
  (r) => ({
    ...pick(r, ["id", "tag_name", "name", "draft", "prerelease", "target_commitish", "created_at", "published_at"]),
    body: clip(r.body, limit),
    author: user(r.author),
    assets: (r.assets ?? []).slice(0, assets).map((a) => pick(a, ["name", "size"])),
  });

const jobOut = (j) => ({
  ...pick(j, ["id", "name", "status", "conclusion"]),
  ...pick(j, ["started_at", "completed_at", "runner_name"]),
  steps: (j.steps ?? []).map((s) => pick(s, ["number", "name", "status", "conclusion", "started_at", "completed_at"])),
});

const checkOut = (c) => ({
  ...pick(c, ["id", "name", "status", "conclusion"]),
  app: c.app ? pick(c.app, ["slug", "name"]) : null,
  output: {
    title: clip(c.output?.title, 500),
    summary: clip(c.output?.summary, 2000),
    annotations_count: c.output?.annotations_count,
  },
});

const statusOut = (s) => ({
  ...pick(s, ["id", "context", "state"]),
  description: clip(s.description, 500),
  creator: user(s.creator),
});

const commentOut = (c) => ({
  ...pick(c, ["id", "html_url", "author_association", "created_at", "updated_at"]),
  body: clip(c.body, COMMENT_BODY),
  user: user(c.user),
});

function filesOut(files, warnings) {
  let budget = PATCH_TOTAL;
  let dropped = 0;
  const out = files.map((f) => {
    const file = pick(f, ["sha", "filename", "status", "additions", "deletions", "changes", "previous_filename"]);
    if (typeof f.patch !== "string") return file;
    if (f.patch.length > Math.min(PATCH_LIMIT, budget)) {
      dropped++;
      return file;
    }
    budget -= f.patch.length;
    return { ...file, patch: f.patch };
  });
  if (dropped)
    warnings.push(
      `files: omitted ${dropped} whole patches (over ${PATCH_LIMIT} characters each or ${PATCH_TOTAL} in total)`,
    );
  return out;
}

// ---- request validation ----

function integer(value, name, max = Number.MAX_SAFE_INTEGER) {
  const n = typeof value === "string" && /^\d{1,16}$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Fail(`${name} must be a positive integer.`);
  return n;
}

function sha(value, name = "sha") {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  if (!SHA.test(text)) throw new Fail(`${name} must be a 40-character hex SHA.`);
  return text;
}

function repoPath(repo) {
  const [owner, name, extra] = typeof repo === "string" ? repo.split("/") : [];
  if (extra !== undefined || !OWNER.test(owner ?? "") || !NAME.test(name ?? ""))
    throw new Fail("repo must be 'owner/name'.");
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

function refOf(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !REF.test(value)) throw new Fail("ref must be a branch, tag or commit SHA.");
  return value;
}

// ---- operations ----

function rankTree(entries, truncated, warnings) {
  const blobs = entries.filter((e) => e.type === "blob").map((e) => pick(e, ["path", "mode", "sha", "size"]));
  if (truncated) warnings.push("tree: GitHub truncated the recursive tree; some files are missing");
  if (blobs.length <= TREE_LIMIT) return blobs;
  const score = (b) => (GENERATED.test(b.path) ? 1000 : 0) + b.path.split("/").length;
  const kept = new Set([...blobs].sort((a, b) => score(a) - score(b)).slice(0, TREE_LIMIT));
  warnings.push(`tree: showing ${TREE_LIMIT} of ${blobs.length} files, preferring source over generated or vendored`);
  return blobs.filter((b) => kept.has(b));
}

async function history(base, ref, warnings) {
  try {
    const list = await gh(`${base}/commits?sha=${encodeURIComponent(ref)}&per_page=30`);
    if (!Array.isArray(list)) throw new Fail("Unexpected GitHub response shape.");
    return list;
  } catch (error) {
    if (error.status !== 409) throw error;
    warnings.push("commits: the repository is empty");
    return [];
  }
}

async function tree(base, treeSha, warnings) {
  if (!treeSha) return [];
  return section("tree", warnings, async () => {
    const body = await gh(`${base}/git/trees/${sha(treeSha, "tree sha")}?recursive=1`);
    return rankTree(body?.tree ?? [], body?.truncated, warnings);
  });
}

async function openIssues(base, warnings) {
  const issues = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await gh(`${base}/issues?state=open&sort=updated&per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Fail("Unexpected GitHub response shape.");
    issues.push(...batch.filter((i) => !i.pull_request));
    if (batch.length < 100) break;
    if (page === 3 || issues.length >= ISSUE_LIMIT) {
      warnings.push("issues: scanned " + page * 100 + " entries including pull requests; more issues may exist");
      break;
    }
  }
  if (issues.length > ISSUE_LIMIT) warnings.push(`issues: showing the ${ISSUE_LIMIT} most recently updated`);
  return issues.slice(0, ISSUE_LIMIT).map(issueOut(LIST_BODY));
}

async function snapshot(req, warnings) {
  const base = repoPath(req.repo);
  const ref = refOf(req.ref);
  const repo = await gh(base);
  if (String(repo.full_name).toLowerCase() !== req.repo.toLowerCase())
    warnings.push(`repo: ${req.repo} now resolves to ${safeText(repo.full_name)}`);
  const list = await history(base, ref ?? repo.default_branch, warnings);
  const head = list[0]?.sha ?? null;
  const one = { max: 1 };
  const [files, branches, runs, issues, pulls, releases] = await Promise.all([
    tree(base, list[0]?.commit?.tree?.sha, warnings),
    listed("branches", warnings, `${base}/branches`, branchOut, one),
    listed("runs", warnings, `${base}/actions/runs`, runOut, { max: 1, per: 30, key: "workflow_runs" }),
    section("issues", warnings, () => openIssues(base, warnings)),
    listed("pulls", warnings, `${base}/pulls?state=open&sort=updated&direction=desc`, pullOut(LIST_BODY), {
      max: 1,
      per: 50,
    }),
    listed("releases", warnings, `${base}/releases`, releaseOut(LIST_BODY), { max: 1, per: 20 }),
  ]);
  const commits = list.map(commitOut);
  return {
    repo: repoOut(repo),
    ref: ref ?? repo.default_branch,
    head,
    branches,
    commits,
    tree: files,
    runs,
    issues,
    pulls,
    releases,
  };
}

async function run(req, warnings) {
  const base = repoPath(req.repo);
  const id = integer(req.id, "id");
  const path =
    req.attempt === undefined || req.attempt === null
      ? `${base}/actions/runs/${id}/jobs?filter=latest`
      : `${base}/actions/runs/${id}/attempts/${integer(req.attempt, "attempt", 10_000)}/jobs`;
  const { items, more } = await pages(path, { key: "jobs" });
  if (more) warnings.push(`jobs: showing the first ${items.length}; more may exist`);
  return { jobs: items.map(jobOut) };
}

async function checks(req, warnings) {
  const base = repoPath(req.repo);
  const commit = sha(req.sha);
  const [checkRuns, statuses] = await Promise.all([
    listed("checks", warnings, `${base}/commits/${commit}/check-runs`, checkOut, { key: "check_runs" }),
    listed("statuses", warnings, `${base}/commits/${commit}/status`, statusOut, { key: "statuses" }),
  ]);
  return { checks: checkRuns, statuses };
}

function decodeBlob(blob, warnings) {
  if (blob?.encoding !== "base64" || typeof blob.content !== "string") throw new Fail("Unexpected blob encoding.");
  const bytes = Buffer.from(blob.content, "base64");
  if (bytes.includes(0)) throw new Fail("Binary file (contains NUL bytes).");
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Fail("Binary or non-UTF-8 file.");
  }
  if (bytes.length <= TEXT_BYTES) return new TextDecoder().decode(bytes);
  warnings.push(`text: showing the first ${TEXT_BYTES} of ${bytes.length} bytes`);
  return `${new TextDecoder().decode(bytes.subarray(0, TEXT_BYTES)).replace(/\uFFFD+$/, "")}…`;
}

async function file(req, warnings) {
  const blob = await gh(`${repoPath(req.repo)}/git/blobs/${sha(req.sha)}`);
  return { size: blob?.size, text: decodeBlob(blob, warnings) };
}

async function commit(req, warnings) {
  const { items, more } = await pages(`${repoPath(req.repo)}/commits/${sha(req.sha)}`, { key: "files" });
  if (more) warnings.push(`files: showing the first ${items.length}; more may exist`);
  return { files: filesOut(items, warnings) };
}

async function pullOnce(base, number) {
  const warnings = [];
  const before = await gh(`${base}/pulls/${number}`);
  const [files, comments] = await Promise.all([
    section("files", warnings, () => pages(`${base}/pulls/${number}/files`), { items: [], more: false }),
    listed("comments", warnings, `${base}/issues/${number}/comments`, commentOut),
  ]);
  const after = await gh(`${base}/pulls/${number}`);
  if (files.more) warnings.push(`files: showing the first ${files.items.length}; more exist`);
  const out = { pull: pullOut(DETAIL_BODY)(after), files: filesOut(files.items, warnings), comments };
  const same = (side) => before[side]?.sha === after[side]?.sha && before[side]?.ref === after[side]?.ref;
  return { out, warnings, consistent: same("head") && same("base") };
}

async function pull(req, warnings) {
  const base = repoPath(req.repo);
  const number = integer(req.number, "number", 2 ** 31);
  let attempt = await pullOnce(base, number);
  if (!attempt.consistent) attempt = await pullOnce(base, number);
  if (!attempt.consistent) throw new Fail("Pull request head or base kept changing while reading; try again.");
  warnings.push(...attempt.warnings);
  return attempt.out;
}

async function issue(req, warnings) {
  const base = repoPath(req.repo);
  const number = integer(req.number, "number", 2 ** 31);
  const [body, comments] = await Promise.all([
    gh(`${base}/issues/${number}`),
    listed("comments", warnings, `${base}/issues/${number}/comments`, commentOut),
  ]);
  if (body.pull_request) warnings.push("issue: this number is a pull request; use op 'pull' for files");
  return { issue: issueOut(DETAIL_BODY)(body), comments };
}

async function compare(req, warnings) {
  const body = await gh(`${repoPath(req.repo)}/compare/${sha(req.base, "base")}...${sha(req.sha)}`);
  const commits = (body.commits ?? []).map(commitOut);
  if (body.total_commits > commits.length) warnings.push(`commits: showing ${commits.length} of ${body.total_commits}`);
  if ((body.files ?? []).length >= 300) warnings.push("files: GitHub lists at most 300 files for a comparison");
  const fields = pick(body, ["status", "ahead_by", "behind_by", "total_commits", "html_url"]);
  return {
    ...fields,
    merge_base_sha: body.merge_base_commit?.sha ?? null,
    commits,
    files: filesOut(body.files ?? [], warnings),
  };
}

async function release(req) {
  const body = await gh(`${repoPath(req.repo)}/releases/${integer(req.id, "id")}`);
  return { release: releaseOut(DETAIL_BODY, 100)(body) };
}

// Never forward a raw remote, git diagnostics or any credentials to the page.
function project(cwd) {
  if (typeof cwd !== "string" || !cwd || cwd.includes("\0")) return null;
  return new Promise((resolve) => {
    execFile(
      "git",
      ["config", "--local", "--no-includes", "--get", "remote.origin.url"],
      { cwd, timeout: 3000, maxBuffer: 4096, encoding: "utf8" },
      (error, out) => {
        const match =
          !error &&
          /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)\/?$/i.exec(
            out.trim(),
          );
        const name = match && match[2].replace(/\.git$/i, "");
        resolve(match && OWNER.test(match[1]) && NAME.test(name) ? `${match[1]}/${name}` : null);
      },
    ).stdin?.end();
  });
}

async function repositories() {
  const list = await gh("user/repos?sort=pushed&direction=desc&per_page=100");
  if (!Array.isArray(list)) throw new Fail("Unexpected GitHub repository list.");
  return { repositories: list.map((r) => pick(r, ["full_name", "private"])) };
}

const OPS = { repositories, snapshot, run, checks, file, commit, pull, issue, compare, release };

// The signed-in account: a snapshot reports it; every detail request must name the snapshot's viewer login, so a
// switched gh account fails instead of mixing data from two identities.
async function viewer(req) {
  const expected = req.viewer;
  let who;
  try {
    who = user(await gh("user"));
  } catch (error) {
    throw error instanceof Fail ? new Fail(`Could not identify the signed-in account: ${error.message}`) : error;
  }
  if (!who?.login) throw new Fail("Could not identify the signed-in account.");
  if (expected && who.login.toLowerCase() !== expected.toLowerCase())
    throw new Fail(`Signed-in account changed (now ${who.login}); reload the snapshot.`);
  return who;
}

// ---- output ----

function largest(result) {
  const sized = Object.entries(result)
    .filter(([key, value]) => key !== "warnings" && Array.isArray(value) && value.length > 0)
    .map(([key, value]) => [key, JSON.stringify(value).length]);
  return sized.sort((a, b) => b[1] - a[1])[0]?.[0];
}

function fit(result) {
  let text = JSON.stringify(result);
  while (Buffer.byteLength(text) > OUTPUT_LIMIT) {
    const key = largest(result);
    if (!key) return JSON.stringify({ error: "Result exceeds the output limit." });
    const total = result[key].length;
    result[key] = result[key].slice(0, Math.floor(total / 2));
    result.warnings.push(`${key}: trimmed to ${result[key].length} of ${total} to fit the output limit`);
    text = JSON.stringify(result);
  }
  return text;
}

function readRequest() {
  const raw = readFileSync(0, "utf8");
  if (raw.length > 65_536) throw new Fail("Request too large.");
  let req;
  try {
    req = JSON.parse(raw);
  } catch {
    throw new Fail("Request must be JSON.");
  }
  if (!req || typeof req !== "object" || Array.isArray(req)) throw new Fail("Request must be a JSON object.");
  return validRequest(req);
}

function validRequest(req) {
  if (req.op === "viewer") return { op: "viewer", cwd: req.cwd };
  if (typeof req.op !== "string" || !Object.hasOwn(OPS, req.op)) throw new Fail("Unknown op.");
  if (req.op !== "repositories") repoPath(req.repo);
  if (typeof req.viewer !== "string" || !OWNER.test(req.viewer))
    throw new Fail("Check the GitHub account before reading.");
  return req;
}

async function main() {
  const at = new Date().toISOString();
  const warnings = [];
  try {
    const req = readRequest();
    const [who, local] = await Promise.all([viewer(req), project(req.cwd && req.op === "viewer" ? req.cwd : null)]);
    const fields = req.op === "viewer" ? { project: local } : await OPS[req.op](req, warnings);
    return fit({ at, viewer: who, ...fields, warnings });
  } catch (error) {
    if (error instanceof Fail) return JSON.stringify({ error: error.message });
    return JSON.stringify({ error: `Unexpected failure: ${safeText(error?.message ?? error)}` });
  }
}

process.stdout.write(`${await main()}\n`);
