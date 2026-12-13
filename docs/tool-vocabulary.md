# Canonical tool vocabulary

Apple Pi is a substrate for reasoning processes. The tool vocabulary names mechanisms, not predefined workflows. Fundamental operations are short words; named families use a consistent object-first prefix. Names describe the actual semantics, not a literal imitation of Unix system calls. The browser and native editions share names where their capabilities correspond.

## Calling tools and operations

Use the exact names in the [generated schemas](reference-schemas.md). The browser host separates model tools from HTTP-only controls and custom operations:

- `GET /api/tools` discovers model tools a script can call. For example, `POST /api/tools/spawn` starts a new agent and `POST /api/tools/runs` reads run outcomes. Model-only tools such as `exit` have no HTTP route.
- `GET /api/ops` discovers controls and custom operations. For example, `POST /api/ops/retire` retires an idle agent and eligible descendants. Ending a run does not retire its agent.

See the [host reference](host-reference.md) for authentication and caller restrictions. The [native Pi extension](plugin-capabilities.md) has its own tool inventory.

## Names in calls and records

Update scripts and views to use current tool names and `select` predicates. The host does not translate old spellings in new calls. Historical transcripts, database tables, recorded links and stored result fields retain their names.

For example, `lock` acquires an advisory claim, not an OS lock or permission. Wait for compatible acquisition with `lock_available` or for complete release with `lock_release`. Query `active_claims` for current holdings. Likewise `state` updates task state, `select` watches changes with `state`, and the SQL projections are `task_state` and `task_state_events`.
