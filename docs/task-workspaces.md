# Task execution workspaces

A task still owns its artifact directory and `task.md`. Execution workspaces are optional and do not change that artifact directory.

- `task_create({title, workspace?})` can configure a task's execution directory at creation. `workspace` is an absolute path or a path relative to the creator's cwd. The supplied directory must exist when execution selects it. The creator (including the human operator) sets this once; participants do not change it.
- `spawn({task, namespace: true, message, ...})` and `fork({task, namespace: true, name, from, entry, message, ...})` use the named task's execution directory as the new trajectory's cwd. They require an explicit `task`, and cannot combine `namespace: true` with `cwd`.
- If a task has no configured workspace, this selection creates `<task directory>/workspace` if needed. It is computed from the current task directory, not the creator's working directory.
- When `namespace` is omitted or false, normal cwd behavior is unchanged. Joining or leaving a task does not change an existing trajectory's cwd.

This is working-directory selection, **not filesystem or OS sandboxing**. Other paths remain accessible, ordinary shared filesystem permissions apply and trajectories can intentionally share a workspace. Explicit configured paths can point anywhere the creator can access. The default workspace lives in the task's artifact directory and is copied with it on checkpoint. Explicit configured paths are absolute external references; they are not separately copied or relocated by checkpoint restoration. A subsequent namespaced spawn/fork fails if its configured directory does not resolve to a directory on the destination host.

On restore, existing bases equal to a task's default `<task directory>/workspace` move with that task. Other bases in a multi-directory installation keep their recorded paths; there is no fallback to the launch directory. For the single launch-directory case and exact policy see [portable restore](cli-reference.md#portable-restore-with-several-base-directories). New namespaced spawn/fork operations resolve the restored task workspace anew.

See [task execution controls](task-execution.md) for ownership and [CLI restore](cli-reference.md) for the portable checkpoint lifecycle.
