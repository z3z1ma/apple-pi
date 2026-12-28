import type { WorkObject } from "./work-object.ts";

// Keep object identity independent of comments, tabs, line numbers and jobs
// within a run. Construct destinations only from recognized route components.
function work(kind: WorkObject["kind"], name: string | undefined, id: string, label: string, suffix = ""): WorkObject {
  return { kind, ...(name && { name }), id, label, url: id + suffix };
}

function anchor(url: URL, pattern?: RegExp) {
  return pattern?.test(url.hash) ? url.hash : "";
}

const githubAnchor =
  /^#(?:discussion_r\d+|pullrequestreview-\d+|issuecomment-\d+|commitcomment-\d+|diff-[\da-f]+(?:[LR]\d+(?:-[LR]?\d+)?)?)$/;
const note = /^#note_\d+$/;
const comment = /^#comment-\d+$/;

type Numbered = [
  route: string,
  kind: WorkObject["kind"],
  name: string | undefined,
  fragment?: RegExp,
  location?: RegExp,
];
const githubRoutes: Numbered[] = [
  ["pull", "pull", undefined, githubAnchor, /^\/(?:checks|(?:files|commits)(?:\/[a-fA-F\d]{40})?)\/?$/],
  ["issues", "issue", undefined, githubAnchor],
  ["discussions", "discussion", "GitHub discussion", /^#discussioncomment-\d+$/],
  ["actions/runs", "build", "GitHub Actions", /^#step:\d+:\d+$/, /^\/(?:job|attempts)\/[1-9]\d*\/?$/],
  ["security/code-scanning", "security", "Code scanning"],
  ["security/dependabot", "security", "Dependabot"],
  ["security/secret-scanning", "security", "Secret scanning"],
];
const gitlabRoutes: Numbered[] = [
  ["merge_requests", "pull", "GitLab MR", note, /^\/(?:diffs|commits|pipelines)\/?$/],
  ["issues", "issue", "GitLab issue", note],
  ["work_items", "issue", "GitLab work item", note],
  ["pipelines", "build", "GitLab pipeline"],
  ["jobs", "build", "GitLab job", /^#L\d+$/],
];
const bitbucketRoutes: Numbered[] = [
  ["pull-requests", "pull", "Bitbucket PR", comment, /^\/(?:diff|commits|overview)\/?$/],
  ["issues", "issue", "Bitbucket issue", comment],
  ["pipelines/results", "build", "Bitbucket pipeline"],
];

interface Repository {
  repo: string;
  base: string;
  path: string;
  url: URL;
}

function numbered({ repo, base, path, url }: Repository, routes: Numbered[]) {
  for (const [route, kind, name, fragment, location] of routes) {
    if (!path.startsWith(route + "/")) continue;
    const match = /^([1-9]\d*)(\/.*)?$/.exec(path.slice(route.length + 1));
    if (!match) return null;
    const [, key, suffix = ""] = match;
    if (suffix.length > 1 && !location?.test(suffix)) return null;
    const marker = route === "merge_requests" ? "!" : "#";
    return work(kind, name, `${base}/${route}/${key}`, `${repo} ${marker}${key}`, suffix + anchor(url, fragment));
  }
  return null;
}

// Never infer a branch/tag boundary or expand a short SHA. The repository
// namespace folds case; a file path or release tag never does.
interface SourceRoutes {
  provider: string;
  commit: string;
  discussion?: RegExp;
  file?: string;
  line?: RegExp;
}

function source({ repo, base, path, url }: Repository, { provider, commit, discussion, file, line }: SourceRoutes) {
  const match = /^(commit|commits|blob|src)\/([\da-fA-F]{40}|[\da-fA-F]{64})(\/.*)?$/.exec(path);
  if (!match) return null;
  const [, route, hash, suffix = ""] = match;
  const sha = hash!.toLowerCase();
  const id = `${base}/${route}/${sha}`;
  const label = `${repo} ${sha.slice(0, 8)}`;
  if (route === commit && suffix.length < 2) {
    const name = provider === "GitHub" ? undefined : `${provider} commit`;
    return work("commit", name, id, label, suffix + anchor(url, discussion));
  }
  if (route !== file || !/^(?:\/(?:[\w.@+-]|%20)+)+$/.test(suffix)) return null;
  return work(
    "code",
    `${provider} file`,
    id + suffix,
    `${label}:${decodeURIComponent(suffix.slice(1))}`,
    anchor(url, line),
  );
}

function release({ repo, base, path }: Repository, provider: string, route: string) {
  if (!path.startsWith(route + "/")) return null;
  const tag = path.slice(route.length + 1);
  if (tag === "permalink/latest") return null;
  if (!/^[\w@+-][\w.@+-]*(?:\/[\w@+-][\w.@+-]*)*$/.test(tag)) return null;
  return work("release", `${provider} release`, `${base}/${path}`, `${repo} ${tag}`);
}

function githubSpecial(url: URL) {
  const project = /^\/(orgs|users)\/([\w-]+)\/projects\/([1-9]\d*)((?:\/views\/[1-9]\d*)?\/?)$/.exec(url.pathname);
  if (project) {
    const owner = project[2]!.toLowerCase();
    const id = `${url.origin}/${project[1]}/${owner}/projects/${project[3]}`;
    return work("project", "GitHub project", id, `${owner} #${project[3]}`, project[4]);
  }
  const advisory = /^\/(?:([\w-]+\/[\w.-]+)\/security\/)?advisories\/(GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})\/?$/i.exec(
    url.pathname,
  );
  if (!advisory) return null;
  const repo = advisory[1]?.toLowerCase();
  const key = `GHSA-${advisory[2]!.slice(5).toLowerCase()}`;
  const base = repo ? `${url.origin}/${repo}/security` : url.origin;
  return work("security", "GitHub advisory", `${base}/advisories/${key}`, repo ? `${repo} ${key}` : key);
}

// Don't turn site navigation (especially account and authentication pages)
// into repository references. GitLab's bare paths can also be subgroups, so
// require its explicit /-/ project routes instead.
const githubSite = new Set(
  `about account accounts advisories apps auth authorize business codespaces collections
  contact copilot customer-stories dashboard device discussions email emails enterprise enterprises events explore
  features github-copilot gist invitations issues join login logout marketplace new notifications oauth organizations
  orgs password_reset pricing pulls readme recover repositories search security session sessions settings signup
  sponsors stars support team tokens topics trending users verification verify`.split(/\s+/),
);
const bitbucketSite = new Set(
  `account accounts api dashboard invitations product repo site support workspace workspaces`.split(" "),
);

function repository(url: URL, repo: string, base: string) {
  const github = url.hostname === "github.com";
  const [owner, name] = repo.split("/");
  if ((github ? githubSite : bitbucketSite).has(owner!)) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(owner!) || name!.length > 100) return null;
  return work("repository", github ? "GitHub repo" : "Bitbucket repo", base, repo);
}

function githubOrBitbucket(url: URL) {
  const match = /^\/([\w-]+\/[\w.-]+)(?:\/(.*))?$/.exec(url.pathname);
  if (!match) return null;
  const github = url.hostname === "github.com";
  const repo = match[1]!.toLowerCase();
  const base = `${url.origin}/${repo}`;
  if (!match[2]) return repository(url, repo, base);
  const target = { repo, base, path: match[2], url };
  if (!github)
    return (
      numbered(target, bitbucketRoutes) ??
      source(target, {
        provider: "Bitbucket",
        commit: "commits",
        discussion: comment,
        file: "src",
        line: /^#lines-\d+(?::\d+)?$/,
      })
    );
  return (
    numbered(target, githubRoutes) ??
    source(target, {
      provider: "GitHub",
      commit: "commit",
      discussion: githubAnchor,
      file: "blob",
      line: /^#L\d+(?:-L\d+)?$/,
    }) ??
    release(target, "GitHub", "releases/tag")
  );
}

function gitlab(url: URL) {
  const match = /^\/([\w.-]+(?:\/[\w.-]+)+?)\/-\/(.+)$/.exec(url.pathname);
  if (!match) return null;
  const repo = match[1]!.toLowerCase();
  if (/^(?:groups|users|admin|-)\//.test(repo) || repo.includes("/-/")) return null;
  const target = { repo, base: `${url.origin}/${repo}/-`, path: match[2]!, url };
  return (
    numbered(target, gitlabRoutes) ??
    source(target, {
      provider: "GitLab",
      commit: "commit",
      discussion: note,
      file: "blob",
      line: /^#L\d+(?:-\d+)?$/,
    }) ??
    release(target, "GitLab", "releases")
  );
}

function azure(url: URL) {
  const match = /^\/([\w-]+\/(?:[\w.-]|%20)+)\/(.+)$/.exec(url.pathname);
  if (!match) return null;
  const project = match[1]!.toLowerCase();
  const base = `${url.origin}/${project}`;
  const label = decodeURIComponent(project);
  const path = match[2]!;
  if (path === "_build/results") {
    const builds = url.searchParams.getAll("buildId");
    if (builds.length !== 1 || !/^[1-9]\d*$/.test(builds[0]!)) return null;
    return work("build", "Azure build", `${base}/${path}?buildId=${builds[0]}`, `${label} #${builds[0]}`);
  }
  const git = /^_git\/((?:[\w.-]|%20)+)\/(.+)$/.exec(path);
  if (!git) return numbered({ repo: label, base, path, url }, [["_workitems/edit", "issue", "Azure work item"]]);
  const name = git[1]!.toLowerCase();
  const target = { repo: `${label}/${decodeURIComponent(name)}`, base: `${base}/_git/${name}`, path: git[2]!, url };
  return (
    numbered(target, [["pullrequest", "pull", "Azure PR"]]) ?? source(target, { provider: "Azure", commit: "commit" })
  );
}

export function forgeWork(url: URL): WorkObject | null {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  switch (url.hostname) {
    case "github.com":
      return githubSpecial(url) ?? githubOrBitbucket(url);
    case "bitbucket.org":
      return githubOrBitbucket(url);
    case "gitlab.com":
      return gitlab(url);
    case "dev.azure.com":
      return azure(url);
    default:
      return null;
  }
}
