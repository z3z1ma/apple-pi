# Task execution workspaces

A task still owns its artifact directory and `task.md`. Execution workspaces are optional and do not change that artifact directory.

- `task_create({title, workspace?})` can configure a task's execution directory at creation. `workspace` is an absolute path or a path relative to the creator's cwd. The supplied directory must exist when execution selects it. The creator (including the human operator) sets this once; participants do not change it.
- `spawn({task, namespace: true, message, ...})` and `fork({task, namespace: true, name, from, entry, message, ...})` use the named task's execution directory as the new trajectory's cwd. They require an explicit `task`, and cannot combine `namespace: true` with `cwd`.
- If a task has no configured workspace, this selection creates `<task directory>/workspace` if needed. It is computed from the current task directory, not the creator's working directory.
- When `namespace` is omitted or false, normal cwd behavior is unchanged. Joining or leaving a task does not change an existing trajectory's cwd.

This is working-directory selection, **not filesystem or OS sandboxing**. Other paths remain accessible, ordinary shared filesystem permissions apply and trajectories can intentionally share a workspace. Explicit configured paths can point anywhere the creator can access. A namespaced spawn or fork fails if its configured workspace does not resolve to a directory.

See [task execution controls](task-execution.md) for ownership.
