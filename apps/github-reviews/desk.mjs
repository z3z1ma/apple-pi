import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";

const dir = import.meta.dirname;
const file = join(dir, "desk.json");
const read = () => JSON.parse(readFileSync(file, "utf8"));
const key = (p) => `${p.repo}#${p.number}`;

// Serialize the service and concurrent desk actions, including across crashes.
// The JSON rename is the only commit point. No GitHub call under the lock.
function change(edit) {
  const lock = new DatabaseSync(join(dir, "writer.sqlite"), { timeout: 5000 });
  try {
    lock.exec("BEGIN IMMEDIATE");
    const desk = read();
    edit(desk);
    writeFileSync(file + ".next", JSON.stringify(desk), { mode: 0o600 });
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

function fetchDesk(login) {
  const prs = new Map();
  let partial = false;
  for (const qualifier of ["user-review-requested", "reviewed-by", "review-requested"]) {
    let cursor = null;
    let count = 0;
    const ids = new Set();
    for (let page = 0; page < 10; page++) {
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
      if (data.viewer.login !== login) throw Error("account");
      const result = data.search;
      count = result.issueCount;
      for (const node of result.nodes) {
        if (!node?.repository || !node.headRefOid) {
          partial = true;
          continue;
        }
        const repo = node.repository.nameWithOwner;
        const id = key({ repo, number: node.number });
        ids.add(id);
        const previous = prs.get(id);
        const review = node.reviews.nodes[0];
        const commit = node.commits.nodes[0]?.commit;
        const direct = previous?.direct || qualifier === "user-review-requested";
        const requested = previous?.requested || qualifier !== "reviewed-by";
        const p = {
          repo,
          number: node.number,
          title: node.title,
          author: node.author?.login ?? "deleted",
          head: node.headRefOid,
          base: node.baseRefName,
          createdAt: node.createdAt,
          updatedAt: node.updatedAt,
          direct,
          requested,
          draft: node.isDraft,
          checks: commit?.oid === node.headRefOid ? (commit?.statusCheckRollup?.state ?? null) : null,
          decision: node.reviewDecision,
          additions: node.additions,
          deletions: node.deletions,
          changedFiles: node.changedFiles,
          files: node.files?.nodes ?? [],
          review: review ? { state: review.state, at: review.submittedAt, sha: review.commit?.oid ?? null } : null,
        };
        const [lane, reason] = classify(p);
        prs.set(id, { ...p, lane, reason });
      }
      if (!result.pageInfo.hasNextPage) break;
      cursor = result.pageInfo.endCursor;
      if (!cursor || page === 9) {
        partial = true;
        break;
      }
    }
    if (ids.size !== count) partial = true;
  }
  const order = ["requested", "return", "team", "watching", "draft"];
  return {
    partial,
    prs: [...prs.values()].sort(
      (a, b) =>
        order.indexOf(a.lane) - order.indexOf(b.lane) ||
        Number(b.direct) - Number(a.direct) ||
        b.updatedAt.localeCompare(a.updatedAt),
    ),
  };
}

function classify(p) {
  if (p.draft) return ["draft", "Draft · waiting for the author"];
  if (p.review?.sha && p.review.sha !== p.head)
    return [
      "return",
      `Head changed since your ${p.review.state === "CHANGES_REQUESTED" ? "change request" : p.review.state === "APPROVED" ? "approval" : "review"}`,
    ];
  if (p.direct) return ["requested", p.review ? "Your review was requested again" : "Requested from you directly"];
  if (p.requested) return ["team", "Requested via your team"];
  if (!p.review?.sha) return ["watching", "Previous review commit unavailable"];
  return ["watching", "No new commits since your review"];
}

function sync() {
  const { login, mode } = read();
  if (mode === "demo") throw Error("Demo is offline");
  let result;
  try {
    result = fetchDesk(login);
  } catch (error) {
    const reason =
      error.message === "account"
        ? `Account changed. Switch gh back to @${login}.`
        : "GitHub sync failed. Check gh authentication, organization access, network and rate limits.";
    change((d) => {
      d.error = reason;
    });
    console.error(reason);
    return false;
  }
  change((d) => {
    const old = new Map(d.prs.map((p) => [key(p), p]));
    for (const p of result.prs) {
      const prior = old.get(key(p));
      const keep = prior?.head === p.head && !(p.direct && !prior.direct) && !(prior.draft && !p.draft);
      p.seen = keep && prior.seen;
      p.snoozedUntil = keep ? prior.snoozedUntil : null;
    }
    Object.assign(d, result, { syncedAt: new Date().toISOString(), error: null });
  });
  return true;
}

function act({ repo, number, head, action }) {
  function current(d) {
    const p = d.prs.find((pr) => pr.repo === repo && pr.number === number && pr.head === head);
    if (!p) throw Error("PR no longer in the desk at that revision. Reload before acting.");
    return p;
  }
  if (action === "open" || action === "compare") {
    const d = read(),
      p = current(d);
    if (d.mode === "demo" || !/^[-\w]+\/[\w.-]+$/.test(repo) || !Number.isSafeInteger(number))
      throw Error("Invalid PR");
    const base = `https://github.com/${repo}/`;
    let url = base + `pull/${number}`;
    if (action === "compare") {
      if (![head, p.review?.sha].every((s) => /^[0-9a-f]{40}$/.test(s))) throw Error("No comparison available");
      url = base + `compare/${p.review.sha}..${head}`;
    }
    execFileSync(process.platform === "darwin" ? "open" : "xdg-open", [url], { timeout: 10000 });
  } else
    change((d) => {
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
  console.log(`${repo}#${number} · ${action}`);
}

switch (process.argv[2]) {
  case "act":
    act(JSON.parse(readFileSync(0, "utf8")));
    break;
  case "sync":
    if (!sync()) process.exitCode = 1;
    break;
  case "watch": {
    const d = read();
    if (d.mode !== "live") throw Error("Not a live desk");
    const interval = 600000;
    await delay(Math.max(0, Math.min(interval, Date.parse(d.syncedAt) + interval - Date.now())));
    for (;;) {
      sync();
      await delay(interval);
    }
    break;
  }
  default:
    throw Error("Expected sync, watch or act");
}
