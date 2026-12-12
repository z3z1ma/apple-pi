import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { GitMutationState } from "./core/workspace-changes.ts";

export const LIST_BYTES = 1024 * 1024;
const TIMEOUT = 5000;
export const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export function gitEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return { ...env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" };
}

// Do not inherit a command's alternate index, Git directory, pathspec or config override. No shell, external diff,
// textconv, fsmonitor, or optional index writes. Output and duration are limited independently of repo size.
type GitReadOptions = { input?: string; magicPathspec?: boolean };

export function git(
  cwd: string,
  args: string[],
  maxBuffer: number,
  allowExitOne = false,
  options: GitReadOptions = {},
): Promise<string> {
  const env = gitEnv();
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      [
        "--no-optional-locks",
        "--no-replace-objects",
        ...(options.magicPathspec ? [] : ["--literal-pathspecs"]),
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.quotePath=false",
        ...args,
      ],
      {
        cwd,
        timeout: TIMEOUT,
        killSignal: "SIGKILL",
        maxBuffer,
        encoding: "buffer",
        env,
      },
      (error, stdout, stderr) => {
        if (error && !(allowExitOne && error.code === 1 && !stderr.length)) {
          reject(
            new Error(
              error.killed || error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
                ? "Git read exceeded its time or output limit."
                : `Git read failed: ${stderr.toString("utf8").trim().slice(0, 500) || error.message}`,
            ),
          );
          return;
        }
        try {
          resolve(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdout));
        } catch {
          reject(new Error("Git returned non-UTF-8 data; this inspector shows UTF-8 paths and patches only."));
        }
      },
    );
    if (options.input !== undefined) {
      // Git may have already exited (e.g. the workspace is not a repository). Its callback reports the failure.
      child.stdin?.on("error", () => {});
      child.stdin?.end(options.input);
    }
  });
}

export async function repoRoot(cwd: string) {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"], 8192);
  return realpath(top.replace(/\r?\n$/, ""));
}

export async function readHead(root: string) {
  const [head, branch] = await Promise.all([
    git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], 8192, true),
    git(root, ["symbolic-ref", "--quiet", "HEAD"], 8192, true),
  ]);
  const branchName = branch.trim();
  return {
    head: head.trim() || null,
    currentBranch: branchName.startsWith("refs/heads/") ? branchName.slice("refs/heads/".length) : null,
  };
}

export async function mutationState(root: string): Promise<GitMutationState> {
  // Scope the semantic index guard to the checkout that supplied it. A replacement
  // clone at the same path can have identical HEAD, branch and index entries.
  const [tree, metadata, head, entries, flags, staged] = await Promise.all([
    stat(root, { bigint: true }),
    stat(join(root, ".git"), { bigint: true }),
    readHead(root),
    git(root, ["ls-files", "--stage", "-z"], LIST_BYTES),
    git(root, ["ls-files", "-v", "-z"], LIST_BYTES),
    // Intent-to-add and a truly staged empty blob have identical object IDs, but different staged diffs.
    git(
      root,
      ["diff", "--cached", "--raw", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", "-z"],
      LIST_BYTES,
    ),
  ]);
  return {
    root,
    ...head,
    index: createHash("sha256")
      .update(`${tree.dev}:${tree.ino}:${tree.birthtimeNs}:${metadata.dev}:${metadata.ino}:${metadata.birthtimeNs}:`)
      .update(JSON.stringify([entries, flags, staged]))
      .digest("hex"),
  };
}

export async function tryMutationState(root: string): Promise<GitMutationState | null> {
  try {
    return await mutationState(root);
  } catch {
    // Reads remain useful even when the index is too large or unreadable to guard a write.
    return null;
  }
}

export function sameMutationState(a: GitMutationState | null, b: GitMutationState | null): boolean {
  return (
    !!a && !!b && a.root === b.root && a.head === b.head && a.currentBranch === b.currentBranch && a.index === b.index
  );
}
