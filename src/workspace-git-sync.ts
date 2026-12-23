import { createHmac, randomBytes } from "node:crypto";
import type { GitMutationRequest, GitMutationState, WorkspaceHistory } from "./core/workspace-changes.ts";
import { git, LIST_BYTES, writeGit } from "./workspace-git.ts";

type Sync = NonNullable<WorkspaceHistory["sync"]>;
type Action = Extract<GitMutationRequest, { token: string }>;
type Checkout = Pick<GitMutationState, "currentBranch" | "head">;
const key = randomBytes(32);
const heads = "refs/heads/";
const tracking = "refs/remotes/";

// Neither URLs (including pushInsteadOf rewrites) nor a guessable hash of config secrets
// should leave the host. A host restart, like any config change, requires a refresh.
function fingerprint(...parts: string[]) {
  return createHmac("sha256", key).update(JSON.stringify(parts)).digest("hex");
}

function parseConfig(text: string) {
  const config = new Map<string, string[]>();
  for (const item of text.split("\0")) {
    if (!item) continue;
    const separator = item.indexOf("\n");
    const name = separator < 0 ? item : item.slice(0, separator);
    const values = config.get(name) ?? [];
    values.push(separator < 0 ? "" : item.slice(separator + 1));
    config.set(name, values);
  }
  return config;
}

function remoteNames(config: Map<string, string[]>) {
  const names = new Set<string>();
  for (const [item, values] of config) {
    const match = /^remote\.(\w[\w.-]*)\.url$/.exec(item);
    const name = match?.[1];
    if (name && values.some(Boolean) && !name.includes("..") && !name.endsWith(".") && !name.endsWith(".lock"))
      names.add(name);
  }
  return [...names].sort();
}

async function snapshot(root: string, branch: string | null) {
  const [config, refs] = await Promise.all([
    git(root, ["config", "--null", "--list"], LIST_BYTES),
    git(root, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)", tracking], LIST_BYTES),
  ]);
  const values = parseConfig(config);
  const get = (name: string) => values.get(name) ?? [];
  const remotes = remoteNames(values);
  const remote = branch ? get(`branch.${branch}.remote`) : [];
  const merge = branch ? get(`branch.${branch}.merge`) : [];
  const token = fingerprint(root, config, refs);
  const tips = new Map<string, string>();
  const symbolic = new Set<string>();
  for (const line of refs.split("\n")) {
    const [ref, id, target] = line.split(" ");
    if (ref && id) tips.set(ref, id);
    if (ref && target) symbolic.add(ref);
  }
  return { get, remotes, remote, merge, tips, symbolic, token, config: fingerprint(config) };
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

function upstream(state: Snapshot) {
  const remote = state.remote[0];
  const ref = state.merge[0];
  if (state.remote.length !== 1 || state.merge.length !== 1 || !remote || !state.remotes.includes(remote)) return null;
  if (!ref?.startsWith(heads)) return null;
  return { remote, branch: ref.slice(heads.length) };
}

export async function workspaceSync(root: string, checkout: Checkout): Promise<Sync> {
  const state = await snapshot(root, checkout.currentBranch);
  const { remotes, token } = state;
  const target = upstream(state);
  if (!target) return { remotes, token, upstream: null };
  const tip = state.tips.get(`${tracking}${target.remote}/${target.branch}`);
  if (!tip || !checkout.head) return { remotes, token, upstream: { ...target, ahead: null, behind: null } };
  const counts = await git(root, ["rev-list", "--left-right", "--count", `${checkout.head}...${tip}`, "--"], 8192);
  const [ahead = null, behind = null] = counts.trim().split(/\s+/).map(Number);
  return { remotes, token, upstream: { ...target, ahead, behind } };
}

function mapping(remote: string, branch = "*") {
  return `${heads}${branch}:${tracking}${remote}/${branch}`;
}

// Even explicit pushes can update local refs through remote.*.fetch. Only accept the
// ordinary one-to-one tracking namespace, never mirror/multi-destination remotes.
function checkRemote(state: Snapshot, name: string) {
  if (!state.remotes.includes(name)) throw new Error("Choose a configured named Git remote.");
  const get = (field: string) => state.get(`remote.${name}.${field}`);
  const mirror = get("mirror").some((value) => !/^(false|no|off|0)$/i.test(value));
  if (get("url").length !== 1 || get("pushurl").length > 1 || get("pushurl")[0] === "" || mirror)
    throw new Error("Mirror or ambiguous Git remote destinations are not supported here.");
  const fetch = get("fetch");
  if (fetch.length !== 1 || fetch[0]?.replace(/^\+/, "") !== mapping(name))
    throw new Error("This Git remote does not use the standard remote-tracking branch mapping.");
  checkSymbolicRefs(state, name);
}

function checkSymbolicRefs(state: Snapshot, name: string) {
  for (const ref of state.symbolic) {
    if (ref.startsWith(`${tracking}${name}/`) && ref !== `${tracking}${name}/HEAD`)
      throw new Error("Unexpected symbolic remote-tracking branch. Check this remote outside the inspector.");
  }
}

type BranchAction = Exclude<Action, { action: "fetch" }>;

async function checkBranch(root: string, state: Snapshot, action: BranchAction) {
  const local = action.expected.currentBranch;
  if (!local || !action.expected.head || local.startsWith("-"))
    throw new Error("Check out a local branch with commits first.");
  checkUpstream(state, action);
  const branch = action.action === "publish" ? local : action.branch;
  if (branch === "HEAD" || branch.includes("\0")) throw new Error("Select a direct remote branch.");
  await git(root, ["check-ref-format", `${heads}${branch}`], 8192).catch(() => {
    throw new Error("Invalid upstream branch name.");
  });
  return { local, head: action.expected.head, branch, ref: `${tracking}${action.remote}/${branch}` };
}

function checkUpstream(state: Snapshot, action: BranchAction) {
  if (action.action === "publish" || action.action === "track") {
    if (state.remote.length || state.merge.length)
      throw new Error("The current branch already has upstream configuration.");
  } else {
    const target = upstream(state);
    if (target?.remote !== action.remote || target.branch !== action.branch)
      throw new Error("The requested branch does not match the configured upstream. Refresh before acting.");
  }
}

// Transport, credential helpers and hooks can echo credentials on failure. Never return
// their output (or Node's command line) to the client.
async function run(root: string, args: string[], failure: string) {
  try {
    await writeGit(root, { args });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    if (
      /authentication failed|permission denied|could not read (username|password)|terminal prompts disabled/i.test(
        detail,
      )
    )
      throw new Error("Git authentication or access failed. Check credentials and permissions locally, then refresh.");
    if (/\[rejected\].*\((non-fast-forward|fetch first)\)/i.test(detail))
      throw new Error("Git push rejected: not a fast-forward. Fetch and review the remote changes first.");
    if (/\[rejected\].*\(stale info\)/i.test(detail))
      throw new Error("Git push rejected: this branch already exists. Fetch and review it before setting an upstream.");
    throw new Error(`${failure} Check Git locally and refresh before retrying.`);
  }
}

function fetchBranches(root: string, remote: string, prune: boolean, branch?: string) {
  return run(
    root,
    [
      "fetch",
      "--atomic",
      "--no-recurse-submodules",
      "--no-tags",
      "--no-prune-tags",
      prune ? "--prune" : "--no-prune",
      "--refmap=",
      "--",
      remote,
      `+${mapping(remote, branch)}`,
      "^refs/heads/HEAD",
    ],
    "Git fetch failed.",
  );
}

async function checkedSnapshot(root: string, action: Action) {
  const state = await snapshot(root, action.expected.currentBranch).catch(() => null);
  if (!state || state.token !== action.token)
    throw new Error("Git configuration or remote-tracking refs changed. Refresh before acting.");
  checkRemote(state, action.remote);
  return state;
}

type Branch = Awaited<ReturnType<typeof checkBranch>>;

function track(root: string, { local, ref }: Branch) {
  return run(root, ["branch", `--set-upstream-to=${ref}`, "--", local], "Could not set the upstream branch.");
}

export async function syncGit(root: string, action: Action, recheck: () => Promise<void>) {
  await recheck();
  const state = await checkedSnapshot(root, action);
  if (action.action === "fetch") return fetchBranches(root, action.remote, !!action.prune);
  const selected = await checkBranch(root, state, action);
  const { local, ref, branch } = selected;
  if (action.action === "track") {
    if (!state.tips.has(ref)) throw new Error("Fetch the selected remote branch before setting its upstream.");
    return track(root, selected);
  }
  // A transport may take seconds and updates tracking refs itself. Recheck the
  // checkout and configuration before performing a dependent local operation.
  const observedTip = async () => {
    await recheck();
    const next = await snapshot(root, local).catch(() => null);
    if (!next || next.config !== state.config || next.symbolic.has(ref)) return null;
    return next.tips.get(ref);
  };
  if (action.action === "pull") {
    if (state.get(`branch.${local}.mergeoptions`).some(Boolean))
      throw new Error("Pulling with custom branch merge options is not supported here.");
    await fetchBranches(root, action.remote, false, branch);
    const tip = await observedTip();
    if (!tip) throw new Error("Git upstream changed during fetch. Refresh before pulling.");
    return run(
      root,
      ["-c", "submodule.recurse=false", "merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", "--", tip],
      "Fast-forward pull failed. Check for divergence or ignored files in the way.",
    );
  }
  await pushBranch(root, action, selected);
  if (action.action === "publish") {
    const partial =
      "Git push succeeded, but the upstream could not be set. Refresh and check tracking before retrying.";
    if ((await observedTip().catch(() => null)) !== selected.head) throw new Error(partial);
    await track(root, selected).catch(() => {
      throw new Error(partial);
    });
  }
}

function pushBranch(root: string, action: BranchAction, { branch, head }: Branch) {
  const destination = `${heads}${branch}`;
  // Pin the source even if a hook or external process moves the branch during
  // transport. An empty lease prevents publish from moving any existing branch.
  const publish = action.action === "publish" ? [`--force-with-lease=${destination}:`] : [];
  return run(
    root,
    [
      "push",
      "--no-follow-tags",
      "--recurse-submodules=no",
      ...publish,
      "--",
      action.remote,
      `${head}^{commit}:${destination}`,
    ],
    "Git push failed. Check permissions and remote branch history.",
  );
}
