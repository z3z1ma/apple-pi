import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

// Keep file operations in this install's directory even if it's moved during a sync.
if (!lstatSync("github-reviews").isDirectory()) throw Error("Expected a local github-reviews folder");
process.chdir("github-reviews");
if (process.cwd() !== import.meta.dirname) throw Error("Open the installed copy of Reviews.");

export function local(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.nlink !== 1)) throw Error(`Check linked or irregular file: ${path}`);
  return info;
}

// No lock contents are needed. Process death, including host cancellation,
// releases a writer or watcher without leaving a stale PID to recover.
export function acquire(name) {
  const path = `${name}.sqlite`;
  for (const suffix of ["", "-journal", "-shm", "-wal"]) local(path + suffix);
  const lock = new DatabaseSync(path, { timeout: 5000 });
  try {
    lock.exec("BEGIN IMMEDIATE");
    return lock;
  } catch {
    lock.close();
    throw Error("Another operation is still running. Try again shortly.");
  }
}

const file = "desk.json";
function load() {
  try {
    local(file);
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw Error("Review snapshot unavailable. Reopen Reviews.");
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
  const lock = acquire("writer");
  try {
    const desk = read(instance);
    edit(desk);
    save(desk);
  } finally {
    lock.close();
  }
}

export function save(desk) {
  // A previous writer may have died before renaming. Never follow its temporary path.
  if (local(file + ".next")) rmSync(file + ".next");
  writeFileSync(file + ".next", JSON.stringify(desk), { mode: 0o600, flag: "wx", flush: true });
  renameSync(file + ".next", file);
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

function fetchPage(login, qualifier, cursor, deadline) {
  const remaining = Math.floor(deadline - performance.now());
  if (remaining <= 0) throw Error("Timed out");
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
      timeout: Math.min(45000, remaining),
      killSignal: "SIGKILL",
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
function collectQueue(login, qualifier, prs, deadline) {
  let cursor = null;
  let partial = false;
  const ids = new Set();
  for (let page = 0; page < 10; page++) {
    const result = fetchPage(login, qualifier, cursor, deadline);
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
  const deadline = performance.now() + 120000;
  let partial = false;
  for (const qualifier of ["user-review-requested", "reviewed-by", "review-requested"]) {
    if (collectQueue(login, qualifier, prs, deadline)) partial = true;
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
      ? "The gh account doesn’t match. Check the username and the active account on the host."
      : "GitHub sync failed. Check gh authentication, organization access, network and rate limits.";
    onFailure(reason);
    return null;
  }
}

function sync(instance) {
  const { login, mode, syncedAt } = read(instance);
  if (mode === "demo") throw Error("Demo is offline");
  const result = collect(login, (reason) => {
    console.error(reason);
    change(instance, (d) => {
      if (d.syncedAt === syncedAt) d.error = reason;
    });
  });
  if (!result) return;
  change(instance, (d) => {
    if (d.syncedAt === syncedAt) merge(d, result);
  });
}

function merge(d, result) {
  const old = new Map(d.prs.map((p) => [key(p), p]));
  for (const p of result.prs) {
    const prior = old.get(key(p));
    const keep = prior?.head === p.head && !(p.direct && !prior.direct) && !(prior.draft && !p.draft);
    p.seen = keep && prior.seen;
    p.snoozedUntil = keep ? prior.snoozedUntil : null;
  }
  Object.assign(d, result);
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

// Fetch only on demand. No desk writes or locks while waiting on GitHub.
function detailAPI(args, label) {
  try {
    return JSON.parse(
      execFileSync("gh", ["api", "--hostname", "github.com", ...args], {
        timeout: 20000,
        killSignal: "SIGKILL",
        maxBuffer: 12 * 1024 * 1024,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, GH_PROMPT_DISABLED: "1" },
      }),
    );
  } catch (error) {
    if (error.code === "ENOBUFS") throw Error(`${label} exceeded the 12 MiB GitHub response limit.`);
    if (error.code === "ETIMEDOUT") throw Error(`${label} timed out.`);
    throw Error(`${label} unavailable. Check gh authentication, repository access, network and rate limits.`);
  }
}

const discussion = `body
 comments(last:50){totalCount nodes{author{login} createdAt body}}
 reviews(states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED],last:50){
 totalCount nodes{author{login} submittedAt state body commit{oid}}}
 reviewThreads(last:50){totalCount nodes{path line originalLine diffSide isResolved isOutdated
 comments(first:20){totalCount nodes{author{login} createdAt body state}}}}`;

// Bracket the mutable PR-files endpoint with viewer, head and base checks.
function detailPR(p, login, fields) {
  const [owner, name] = p.repo.split("/");
  const q = `query($owner:String!, $name:String!, $number:Int!){viewer{login}
 repository(owner:$owner,name:$name){nameWithOwner pullRequest(number:$number){
 id state headRefOid baseRefOid changedFiles ${fields}}}}`;
  const { data, errors } = detailAPI(
    ["graphql", "-f", `query=${q}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${p.number}`],
    fields ? "PR discussion" : "PR verification",
  );
  if (errors || !data?.repository?.pullRequest) throw Error("GitHub could not verify the PR. Check repository access.");
  if (data.viewer.login.toLowerCase() !== login.toLowerCase())
    throw Error("The active gh account doesn’t match this desk.");
  const pr = data.repository.pullRequest;
  if (pr.state !== "OPEN" || pr.headRefOid !== p.head || data.repository.nameWithOwner !== p.repo)
    throw Error("PR changed on GitHub. Refresh the queue before reviewing.");
  return pr;
}

function detailFiles(p, from, warnings) {
  const path = from ? `compare/${from}...${p.head}?per_page=1` : `pulls/${p.number}/files?per_page=100`;
  let response;
  try {
    response = detailAPI([`repos/${p.repo}/${path}`], from ? "Comparison" : "PR files");
  } catch (error) {
    if (from) throw error;
    warnings.push(error.message);
    return [];
  }
  return patches(response, from, warnings);
}

function patches(response, from, warnings) {
  // GitHub compares from the merge base. A force push can otherwise
  // silently turn “since your review” into a different diff.
  if (from && response.merge_base_commit?.sha !== from)
    throw Error("The reviewed commit is not an ancestor of this head. View the full PR instead.");
  const files = from ? response.files : response;
  if (!Array.isArray(files)) throw Error("GitHub returned no file list.");
  if (from && files.length >= 300) warnings.push("Comparison reached GitHub’s 300-file limit; more files may exist.");
  return files.map((f) => ({
    path: f.filename,
    previousPath: f.previous_filename ?? null,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    patch: f.patch || null,
  }));
}

function message(node) {
  return { author: node.author?.login ?? "deleted", at: node.createdAt, body: node.body };
}

function details(pr, files, warnings) {
  const nodes = (connection, label) => {
    const list = connection.nodes.filter(Boolean);
    if (list.length < connection.totalCount)
      warnings.push(`Fetched ${list.length} of ${connection.totalCount} ${label}.`);
    return list;
  };
  const threads = nodes(pr.reviewThreads, "inline threads")
    .map((t) => ({
      path: t.path,
      line: t.line ?? t.originalLine,
      side: t.diffSide,
      resolved: t.isResolved,
      outdated: t.isOutdated,
      comments: nodes(t.comments, `comments on ${t.path}:${t.line ?? t.originalLine ?? "file"}`)
        .filter((c) => c.state !== "PENDING")
        .map(message),
    }))
    .filter((t) => t.comments.length);
  return {
    body: pr.body,
    comments: nodes(pr.comments, "PR comments").map(message),
    reviews: nodes(pr.reviews, "submitted reviews").map((r) => ({
      ...message(r),
      at: r.submittedAt,
      state: r.state,
      sha: r.commit?.oid ?? null,
    })),
    threads,
    files,
    warnings,
  };
}

// Keep complete messages, threads and hunks; never silently clip their text.
function bounded(result) {
  const { warnings, files } = result;
  const size = (value) => Buffer.byteLength(JSON.stringify(value));
  for (const field of ["comments", "reviews", "threads"]) {
    const list = result[field];
    let bytes = 0;
    const kept = list.toReversed().filter((row) => {
      const n = size(row);
      if (bytes + n > 100000) return false;
      bytes += n;
      return true;
    });
    if (kept.length !== list.length) warnings.push(`Size limit: omitted ${list.length - kept.length} ${field}.`);
    result[field] = kept.reverse();
  }
  const missing = files.filter((f) => !f.patch).length;
  if (missing) warnings.push(`GitHub supplied no patch for ${missing} file(s), e.g. binary files or large changes.`);
  let remaining = 1000000 - size(result) + files.reduce((sum, f) => sum + size(f.patch), 0);
  let omitted = 0;
  for (const f of files) {
    if (f.patch && size(f.patch) > remaining) {
      f.patch = null;
      omitted++;
    }
    remaining -= size(f.patch);
  }
  if (omitted) warnings.push(`Size limit: omitted ${omitted} file patch(es).`);
  return result;
}

function liveDetail(p, login, from) {
  githubURL("live", p, from ? "compare" : "open", from);
  const warnings = [];
  const before = detailPR(p, login, "");
  const files = detailFiles(p, from, warnings);
  const after = detailPR(p, login, discussion);
  if (before.id !== after.id || before.baseRefOid !== after.baseRefOid || before.changedFiles !== after.changedFiles)
    throw Error("PR base or file list changed while loading. Reload details.");
  if (!from && files.length !== after.changedFiles)
    warnings.push(`Showing ${files.length} of ${after.changedFiles} PR files.`);
  return bounded(details(after, files, warnings));
}

function detail({ instance, repo, number, head, from = null }) {
  function current(d) {
    const p = d.prs.find((pr) => pr.repo === repo && pr.number === number && pr.head === head);
    if (!p) throw Error("PR revision is no longer in the desk. Reload before reviewing.");
    if (from !== null && (!from || p.review?.sha !== from || head === from)) throw Error("No comparison available.");
    return p;
  }
  const d = read(instance);
  const p = current(d);
  const result = d.mode === "demo" ? demoDetail(p, from) : liveDetail(p, d.login, from);
  current(read(instance));
  const output = JSON.stringify({ repo, number, head, from, ...result });
  if (Buffer.byteLength(output) > 1048575) throw Error("PR details exceed the 1 MiB display limit.");
  return output;
}

const samples = {
  215: {
    body: "Save pins with each map instead of clearing them on close.\n\n**Test plan**\n- Drop two pins and reopen the map.\n- Open a different map and check it has no pins.",
    original: "  return new MapView(id, [])",
    replacement: [
      "  const pins = store.read(id) ?? []",
      "  const view = new MapView(id, pins)",
      "  view.onClose(() => store.write(id, view.pins))",
      "  return view",
    ],
    signature: "export function openMap(id: string) {",
    test: [
      'const view = openMap("home")',
      "view.pin(12, 8)",
      "view.close()",
      'expect(openMap("home").pins).toHaveLength(1)',
    ],
    comment: "Verified on desktop. Could someone check the tablet restore flow?",
    thread: "Will we lose recent pins if the app is killed without a close event?",
  },
  214: {
    body: "Retry a dropped connection once. A permanent error should still reach the caller.\n\nThe latest push limits retries to network failures.",
    signature: "export async function fetchTile(url: string) {",
    original: "  return download(url)",
    replacement: [
      "  try {",
      "    return await download(url)",
      "  } catch (error) {",
      "    if (!(error instanceof NetworkError)) throw error",
      "    return download(url)",
      "  }",
    ],
    test: [
      "download.mockRejectedValueOnce(new NetworkError())",
      "download.mockResolvedValueOnce(tile)",
      "expect(await fetchTile(url)).toBe(tile)",
    ],
    comment: "I reproduced this by switching from Wi-Fi to cellular during a download.",
    thread: "Can we avoid retrying permission errors here?",
    reply: "Added a NetworkError guard in the latest push.",
    review: "Please restrict this to transient failures. We should not retry a 403.",
  },
  213: {
    body: "Use the accessible palette for contour lines in high contrast mode.\n\nThe image snapshot still needs to be updated.",
    signature: "export function contour(height: number) {",
    original: "  return gradient(height)",
    replacement: ["  const scale = highContrast() ? stepped : gradient", "  return scale(height)"],
    test: ["setHighContrast(true)", "expect(contour(100)).toBe(stepped(100))"],
    comment: "The new colors look good in daylight.",
    thread: "Can we check the boundary at sea level too?",
  },
  212: {
    body: "Skip the compass rotation animation when reduced motion is enabled.",
    signature: "export function turn(bearing: number) {",
    original: "  animateTo(bearing)",
    replacement: ["  if (reducedMotion()) return snapTo(bearing)", "  animateTo(bearing, 180)"],
    test: ["setReducedMotion(true)", "turn(90)", "expect(heading()).toBe(90)"],
    comment: "Tested with the system accessibility setting enabled.",
    thread: "Could this reuse the existing snap helper?",
    reply: "Switched to snapTo.",
    review: "Looks good. The new test captures the expected behavior.",
  },
  211: {
    body: "Early prototype: use the downloaded road graph when offline. Still working on missing regions.",
    signature: "export function route(trip: Trip) {",
    original: "  return api.route(trip)",
    replacement: ["  const planner = online() ? api : localGraph", "  return planner.route(trip)"],
    test: ["setOnline(false)", "expect(route(shortTrip)).toEqual(localGraph.route(shortTrip))"],
    comment: "Leaving this in draft until the cache migration lands.",
    thread: "What happens if the graph is only partially downloaded?",
  },
};

function demoFiles(number, module, from) {
  const { signature, original, replacement, test } = samples[number];
  const path = `src/${module}.ts`;
  if (from)
    return [
      {
        path,
        previousPath: null,
        status: "modified",
        additions: 1,
        deletions: 0,
        patch: `@@ -3,4 +3,5 @@\n ${replacement[1]}\n ${replacement[2]}\n+${replacement[3]}\n ${replacement[4]}\n ${replacement[5]}`,
      },
    ];
  const spec = [`it("${module} regression", async () => {`, ...test.map((line) => `  ${line}`), "})"];
  return [
    {
      path,
      previousPath: null,
      status: "modified",
      additions: replacement.length,
      deletions: 1,
      patch: [
        `@@ -1,3 +1,${replacement.length + 2} @@`,
        ` ${signature}`,
        `-${original}`,
        ...replacement.map((line) => `+${line}`),
        " }",
      ].join("\n"),
    },
    {
      path: `spec/${module}.ts`,
      previousPath: null,
      status: "added",
      additions: spec.length,
      deletions: 0,
      patch: [`@@ -0,0 +1,${spec.length} @@`, ...spec.map((line) => `+${line}`)].join("\n"),
    },
  ];
}

function demoDetail(p, from) {
  const s = samples[p.number];
  const files = demoFiles(p.number, p.files[0].path.slice(4, -3), from);
  const question = { author: p.review ? "pilot" : "sam", at: p.review?.at ?? p.updatedAt, body: s.thread };
  const comments = [question];
  if (s.reply) comments.push({ author: p.author, at: p.updatedAt, body: s.reply });
  return {
    repo: p.repo,
    number: p.number,
    head: p.head,
    from,
    body: s.body,
    comments: [{ author: p.author, at: p.createdAt, body: s.comment }],
    reviews: p.review
      ? [{ author: "pilot", at: p.review.at, state: p.review.state, sha: p.review.sha, body: s.review }]
      : [],
    threads: [
      {
        path: files[0].path,
        line: p.number === 214 ? 5 : 2,
        side: "RIGHT",
        resolved: !!s.reply,
        outdated: p.number === 214,
        comments,
      },
    ],
    files,
    warnings: [],
  };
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
    const files = demoFiles(215 - i, module, false).map(({ path, additions, deletions }) => ({
      path,
      additions,
      deletions,
    }));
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
      additions: files[0].additions + files[1].additions,
      deletions: files[0].deletions,
      changedFiles: files.length,
      files,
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
    pr.sample = demoDetail(pr, null);
    if (pr.review && pr.review.sha !== pr.head) pr.comparison = demoDetail(pr, pr.review.sha);
    const [lane, reason] = classify(pr);
    return { ...pr, lane, reason };
  });
  return { syncedAt: ago(0), error: null, partial: false, prs };
}

// Setup can also refresh a saved snapshot without losing local triage.
export function populate(desk) {
  const result =
    desk.mode === "demo"
      ? demo()
      : collect(desk.login, (reason) => {
          throw Error(reason);
        });
  merge(desk, result);
}

async function watch(instance) {
  const lock = acquire("watch");
  try {
    const d = read(instance);
    if (d.mode !== "live") throw Error("Not a live desk");
    const interval = 600000;
    await delay(Math.max(0, Math.min(interval, Date.parse(d.syncedAt) + interval - Date.now())));
    while (
      local(".active") &&
      local("../services/github-reviews") &&
      readFileSync(".active", "utf8") === readFileSync("../services/github-reviews", "utf8")
    ) {
      sync(instance);
      await delay(interval);
    }
  } finally {
    lock.close();
  }
}

if (import.meta.main) {
  try {
    const [, , command, instance] = process.argv;
    if (command === "act") act(JSON.parse(readFileSync(0, "utf8")));
    else if (command === "detail") console.log(detail(JSON.parse(readFileSync(0, "utf8"))));
    else if (command === "watch") await watch(instance);
    else throw Error("Expected watch, act or detail");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
