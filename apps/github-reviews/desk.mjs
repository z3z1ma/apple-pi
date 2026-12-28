import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

// Keep file operations in this install's directory even if it's moved during a sync.
process.chdir(import.meta.dirname);
const file = "desk.json";
function load() {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw Error("Review snapshot unavailable. Check the app library.");
  }
}
function read(instance) {
  const desk = load();
  if (!instance || desk.instance !== instance) throw Error("Review desk changed. Reopen Reviews.");
  return desk;
}
const key = (p) => `${p.repo}#${p.number}`;

// Serialize the service and concurrent desk actions, including across crashes.
// The JSON rename is the only commit point. No GitHub call under the lock.
function change(instance, edit) {
  const lock = new DatabaseSync("writer.sqlite", { timeout: 5000 });
  try {
    lock.exec("BEGIN IMMEDIATE");
    const desk = read(instance);
    edit(desk);
    // A previous writer may have died before renaming. Never follow its temporary path.
    rmSync(file + ".next", { force: true });
    writeFileSync(file + ".next", JSON.stringify(desk), { mode: 0o600, flag: "wx", flush: true });
    renameSync(file + ".next", file);
  } finally {
    lock.close();
  }
}

const query = `query($search:String!, $login:String!, $cursor:String){
 viewer {login}
 search(type:ISSUE,query:$search,first:25,after:$cursor){
 issueCount pageInfo{hasNextPage endCursor}
 nodes{ ... on PullRequest {
 repository{nameWithOwner} number title author{login} headRefOid baseRefName
 createdAt updatedAt isDraft reviewDecision additions deletions changedFiles
 files(first:20){nodes{path additions deletions}}
 commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}
 reviews(author:$login, states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED],last:1){
 nodes{state submittedAt commit{oid}}}
 } }
 }
}`;

function fetchPage(login, qualifier, cursor) {
  const search = `is:open is:pr -author:@me ${qualifier}:@me sort:updated-desc`;
  const args = [
    "api",
    "--hostname",
    "github.com",
    "graphql",
    "-f",
    `query=${query}`,
    "-f",
    `search=${search}`,
    "-f",
    `login=${login}`,
  ];
  if (cursor) args.push("-f", `cursor=${cursor}`);
  const { data, errors } = JSON.parse(
    execFileSync("gh", args, {
      timeout: 45000,
      maxBuffer: 4194304,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    }),
  );
  if (errors?.length || !data?.viewer?.login) throw Error("GitHub query failed");
  if (data.viewer.login.toLowerCase() !== login.toLowerCase()) throw Error("account");
  return data.search;
}

function headChecks(node) {
  const commit = node.commits.nodes[0]?.commit;
  return commit?.oid === node.headRefOid ? (commit.statusCheckRollup?.state ?? null) : null;
}

function latestReview(node) {
  const review = node.reviews.nodes[0];
  return review ? { state: review.state, at: review.submittedAt, sha: review.commit?.oid ?? null } : null;
}

function mergePR(prs, node, qualifier) {
  const repo = node.repository.nameWithOwner;
  const id = key({ repo, number: node.number });
  const previous = prs.get(id);
  const p = {
    repo,
    number: node.number,
    title: node.title,
    author: node.author?.login ?? "deleted",
    head: node.headRefOid,
    base: node.baseRefName,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    direct: previous?.direct || qualifier === "user-review-requested",
    requested: previous?.requested || qualifier !== "reviewed-by",
    draft: node.isDraft,
    checks: headChecks(node),
    decision: node.reviewDecision,
    additions: node.additions,
    deletions: node.deletions,
    changedFiles: node.changedFiles,
    files: node.files?.nodes?.filter(Boolean) ?? [],
    review: latestReview(node),
  };
  const [lane, reason] = classify(p);
  prs.set(id, { ...p, lane, reason, seen: false, snoozedUntil: null });
  return id;
}

// Track completeness per query, independently of overlaps between queries.
function collectQueue(login, qualifier, prs) {
  let cursor = null;
  let partial = false;
  const ids = new Set();
  for (let page = 0; page < 10; page++) {
    const result = fetchPage(login, qualifier, cursor);
    for (const node of result.nodes) {
      if (!node?.repository || !node.headRefOid) partial = true;
      else ids.add(mergePR(prs, node, qualifier));
    }
    if (!result.pageInfo.hasNextPage) return partial || ids.size !== result.issueCount;
    cursor = result.pageInfo.endCursor;
    if (!cursor) return true;
  }
  return true;
}

function fetchDesk(login) {
  const prs = new Map();
  let partial = false;
  for (const qualifier of ["user-review-requested", "reviewed-by", "review-requested"]) {
    if (collectQueue(login, qualifier, prs)) partial = true;
  }
  const order = ["requested", "return", "team", "watching", "draft"];
  return {
    syncedAt: new Date().toISOString(),
    error: null,
    partial,
    prs: [...prs.values()].sort(
      (a, b) =>
        order.indexOf(a.lane) - order.indexOf(b.lane) ||
        Number(b.direct) - Number(a.direct) ||
        b.updatedAt.localeCompare(a.updatedAt),
    ),
  };
}

function reviewLabel(state) {
  if (state === "CHANGES_REQUESTED") return "change request";
  if (state === "APPROVED") return "approval";
  return "review";
}

function classify(p) {
  if (p.draft) return ["draft", "Draft · waiting for the author"];
  if (p.review?.sha && p.review.sha !== p.head)
    return ["return", `Head changed since your ${reviewLabel(p.review.state)}`];
  if (p.direct) return ["requested", p.review ? "Your review was requested again" : "Requested from you directly"];
  if (p.requested) return ["team", "Requested via your team"];
  if (!p.review?.sha) return ["watching", "Previous review commit unavailable"];
  return ["watching", "No new commits since your review"];
}

// Never forward gh output or exceptions: both may include sensitive data.
function collect(login, onFailure) {
  try {
    return fetchDesk(login);
  } catch (error) {
    const mismatch = error.message === "account";
    const reason = mismatch
      ? "The gh account has changed. Switch back to the account shown above."
      : "GitHub sync failed. Check gh authentication, organization access, network and rate limits.";
    console.error(reason);
    onFailure(reason, mismatch ? 2 : 1);
    return null;
  }
}

function sync(instance, once) {
  const { login, mode, syncedAt } = read(instance);
  if (mode === "demo") throw Error("Demo is offline");
  const result = collect(login, (reason, code) => {
    change(instance, (d) => {
      if (d.syncedAt === syncedAt) d.error = reason;
    });
    if (once) process.exitCode = code;
  });
  if (!result) return;
  change(instance, (d) => {
    if (d.syncedAt !== syncedAt) return; // Another poll already completed.
    const old = new Map(d.prs.map((p) => [key(p), p]));
    for (const p of result.prs) {
      const prior = old.get(key(p));
      const keep = prior?.head === p.head && !(p.direct && !prior.direct) && !(prior.draft && !p.draft);
      p.seen = keep && prior.seen;
      p.snoozedUntil = keep ? prior.snoozedUntil : null;
    }
    Object.assign(d, result);
  });
}

function githubURL(mode, p, action, from) {
  const { repo, number, head } = p;
  if (
    mode === "demo" ||
    !/^[-\w]+\/[\w.-]+$/.test(repo) ||
    [".", ".."].includes(repo.split("/")[1]) ||
    !Number.isSafeInteger(number) ||
    number < 1
  )
    throw Error("Invalid PR");
  const base = `https://github.com/${repo}/`;
  let url = base + `pull/${number}`;
  if (action === "compare") {
    if (p.review?.sha !== from || ![head, from].every((s) => /^[0-9a-f]{40}$/.test(s)))
      throw Error("No comparison available");
    url = base + `compare/${p.review.sha}..${head}`;
  }
  return url;
}

function act({ instance, repo, number, head, action, from }) {
  function current(d) {
    const p = d.prs.find((pr) => pr.repo === repo && pr.number === number && pr.head === head);
    if (!p) throw Error("PR no longer in the desk at that revision. Reload before acting.");
    return p;
  }
  if (action === "open" || action === "compare") {
    const d = read(instance),
      p = current(d);
    const url = githubURL(d.mode, p, action, from);
    try {
      execFileSync(process.platform === "darwin" ? "open" : "xdg-open", [url], { timeout: 10000, stdio: "ignore" });
    } catch {
      throw Error("Couldn’t open a browser on the host. Copy the URL under GitHub links instead.");
    }
  } else
    change(instance, (d) => {
      const p = current(d);
      switch (action) {
        case "seen":
          p.seen = true;
          p.snoozedUntil = null;
          break;
        case "unseen":
          p.seen = false;
          break;
        case "snooze": {
          const t = new Date();
          t.setDate(t.getDate() + 1);
          t.setHours(9, 0, 0, 0);
          p.snoozedUntil = t.toISOString();
          p.seen = false;
          break;
        }
        case "restore":
          p.snoozedUntil = null;
          p.seen = false;
          break;
        default:
          throw Error("Unknown review action");
      }
    });
}

function demo() {
  const ago = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  const prs = [
    ["Keep annotations when a map is reopened", "map", "SUCCESS", "2a1d48bf"],
    ["Retry interrupted tile downloads", "tiles", "PENDING", "c6e17df9"],
    ["Add a high contrast elevation scale", "elevation", "FAILURE", "bed58d26"],
    ["Respect reduced motion in compass view", "compass", "SUCCESS", "af127d3c"],
    ["Offline route planner", "routes", null, "10945dc1"],
  ].map(([title, module, checks, prefix], i) => {
    const head = prefix.repeat(5);
    const pr = {
      repo: "example/atlas",
      number: 215 - i,
      title,
      author: ["maya", "ru", "tom", "lee", "kai"][i],
      head,
      base: "main",
      createdAt: ago(24 + i),
      updatedAt: ago(i + 0.2),
      requested: i === 0 || i === 2,
      direct: i === 0,
      draft: i === 4,
      checks,
      decision: null,
      additions: 39 + i * 3,
      deletions: 6 + i,
      changedFiles: 2,
      files: [
        { path: `src/${module}.ts`, additions: 23 + i * 3, deletions: 6 + i },
        { path: `spec/${module}.ts`, additions: 16, deletions: 0 },
      ],
      review:
        i === 1 || i === 3
          ? {
              sha: i === 1 ? "818c37b2".repeat(5) : head,
              state: i === 1 ? "CHANGES_REQUESTED" : "APPROVED",
              at: ago(12),
            }
          : null,
      seen: false,
      snoozedUntil: null,
    };
    const [lane, reason] = classify(pr);
    return { ...pr, lane, reason };
  });
  return { syncedAt: ago(0), error: null, partial: false, prs };
}

const [, , command, arg, login, instance] = process.argv;
switch (command) {
  case "prepare": {
    if (!["demo", "snapshot", "live"].includes(arg) || !/^[-\w]+$/.test(login ?? "") || !instance)
      throw Error("Expected mode, GitHub login and install ID");
    const data =
      arg === "demo"
        ? demo()
        : collect(login, (_, code) => {
            process.exitCode = code;
          });
    if (data) console.log(JSON.stringify({ mode: arg, login, instance, ...data }));
    break;
  }
  case "act":
    try {
      act(JSON.parse(readFileSync(0, "utf8")));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
    break;
  case "sync":
    sync(load().instance, true);
    break;
  case "watch": {
    const d = read(arg);
    if (d.mode !== "live") throw Error("Not a live desk");
    const interval = 600000;
    await delay(Math.max(0, Math.min(interval, Date.parse(d.syncedAt) + interval - Date.now())));
    for (;;) {
      sync(arg, false);
      await delay(interval);
    }
  }
  default:
    throw Error("Expected prepare, sync, watch or act");
}
