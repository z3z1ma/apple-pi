# Browser host CLI reference

The primary supported runtime is Node 26+. Bun >= 1.4.5 (including the [compiled standalone executable](native-cli.md) and [desktop shell](desktop.md)) is experimental because of known SQLite compatibility gaps. This CLI starts the browser host, not the [Pi extension](plugin-capabilities.md).

## Commands

| Invocation | Behavior |
|---|---|
| `apple-pi` | Launch in the current directory. |
| `apple-pi --help` or `apple-pi -h` | Print usage and exit. |
| `apple-pi --version` | Print package version and exit. |
| `apple-pi restore <checkpoint-directory>` | Restore a portable workspace checkpoint into the configured state directory and launch the host. |
| `apple-pi check-view [--inline] <file>` | Validate a JSON view, or with `--inline` a view block; HTML files are shown as written. |

The installed and standalone executables accept these public commands. From a checkout, `npm run start` builds the UI and starts `src/main.ts`; direct startup is `node /absolute/path/to/repo/src/main.ts` from the desired workspace (build the UI first). The source entry accepts only no command or `restore <checkpoint-directory>`; it does not implement package `--help`, `--version` or `check-view` dispatch. Use `node src/instruments/check.ts [--inline] <file>` for the source checker. The checker exits 2 with no path, 1 on validation failure, 0 on success; warnings may still be emitted on success. With host environment credentials it also resolves written-out view opens against that host. Passing the checker is not an assurance of safe execution.

The installed launcher reports an error if the built runtime is missing (reinstall with lifecycle scripts enabled), Node is older than 26, or explicitly requested Bun is missing or too old. `APPLE_PI_RUNTIME=bun` selects experimental Bun execution of the installed CLI, not the precompiled standalone binary. `npm run demo` uses the scripted test host and requires no model credentials.

## Startup configuration

| Variable | Default and meaning |
|---|---|
| `APPLE_PI_STATE_DIR` | `.apple-pi` under current directory; selects the persistent state directory. |
| `APPLE_PI_MODEL` | Pi's `defaultProvider/defaultModel` (from `~/.pi/agent/settings.json`), else `fireworks/accounts/fireworks/models/kimi-k3p1-pro`. Override with canonical `provider/id` or a unique model ID suffix. |
| `PORT` | `4740`; decimal integer 0–65535, with 0 selecting an ephemeral port. The listener binds loopback only. |
| `APPLE_PI_PUBLIC_ORIGIN` | Unset; optional canonical HTTPS origin, no path or trailing slash, e.g. `https://host.example`. Used for explicitly configured reverse-proxy access, not inferred from forwarded headers. |
| `APPLE_PI_RUNTIME` | Installed CLI defaults to Node; `bun` explicitly selects experimental Bun. |

The host uses Pi's catalog and custom `~/.pi/agent/models.json`, and authentication from `~/.pi/agent/auth.json` and the provider environment. It refuses an unknown or ambiguous model or a model whose provider credentials are unavailable, printing a reason and suggesting `APPLE_PI_MODEL`. Pi's supported `defaultThinkingLevel` supplies the host effort default. See [model file choice](context-lifecycle.md#model-choice-file) for per-trajectory model edits. A launch authentication check does not guarantee a successful or free provider request. The Node distribution also supports the Claude Code bridge; see the README's configuration and billing caveats.

On startup the host prints state path, model, local URL and a single-use sign-in link, and attempts to open the browser. Press Enter to request a new link; if a public origin is configured it also prints a separate remote sign-in link. Browser bearer sessions are process-scoped. `Ctrl-C` or SIGTERM gracefully stops the host; Stop all in the running UI instead holds agents and pauses shared work, leaving live terminals open. Keep the sign-in link and bearer tokens private. Local scripts and shell commands run with your OS permissions.

## State, compatibility and restore

Only one live host may own a state directory. If startup reports a live owner, shut that host down or choose a different state directory rather than opening the same database. State contains the SQLite record `workspace.db`, agent transcript/stack/model files and command logs, tasks, shared files, model listing and generated references. See [context lifecycle](context-lifecycle.md) for editable stack semantics.

The current build and an explicit set of prior record schema IDs are supported for additive upgrades on open and restore. See the [generated compatibility list](reference-schemas.md) and `migrateDatabase` eligibility list in [`src/store.ts`](../src/store.ts) for the authoritative source. This is not arbitrary schema inference or downgrade support. Derived data is rebuilt independently when its definition changes. An unknown record schema is refused; retain the old directory and use a compatible build, or choose a fresh state directory rather than overwriting the old record.

A portable checkpoint is the human-exported workspace record and included workspace state, distinct from the model's memory `checkpoint` operation. To restore into a new empty state directory, launch from the intended workspace cwd. For example, substitute actual paths in the quoted assignments:

```sh template
checkpoint=/path/to/checkpoint
APPLE_PI_STATE_DIR=/path/to/new-empty-state apple-pi restore "$checkpoint"
```

The source checkpoint remains unchanged; restore refuses a nonempty destination. The host starts using normal model/auth configuration (a usable model is still required). Checkpoint files do not capture live OS processes or credentials. Use the restored host's new sign-in link, inspect state and resume intentionally rather than assuming work continues automatically.
