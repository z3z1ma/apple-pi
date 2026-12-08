# Activity-driven factory (experimental recipe)

This example composes the existing web host's executable services, a durable task-local SQLite inbox, and an ordinary named trajectory. It is not loaded by the host from this directory. See [the design and delivery plan](../../docs/activity-factory/README.md).

The initial tracer uses synthetic local JSONL only, with an explicitly configured source. It is not a connector to a real tenant or a background installer. No credentials are required. Never put secrets in fixtures, cursor state, stdout, host messages or checkpoints.

## Ownership

- Keep source code in Git, runtime configuration and database in a dedicated task directory. The service executable is a disposable wrapper in the owning trajectory's `services/` directory, not this repository folder.
- Use one wrapper per enabled source. A stdout line is a nonsecret doorbell after a successful commit, not the activity itself. Quiet polls make no model calls.
- The triage trajectory reads pending durable observations and records dispositions; only a separately scoped mandate allows bounded benign internal work. No provider writes or external effects are included.
- Stop/remove the owner service to stop acquisition. Preserve the cursor and dispositions. For a portable checkpoint, quiesce collectors and dispatch first; task directories are captured, trajectory wrappers are not. Explicitly rebind the restored path and reinstall only approved wrappers.

## Development

Run the focused deterministic tests on an isolated temporary host and synthetic source. The example is intended to be imported by tests and checked with the same TypeScript configuration as the host. The activity instrument is only an observation surface: it does not execute or authorize dispatch.
