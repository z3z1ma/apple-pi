# Browser host CLI reference

The primary supported runtime is Node 26+. Bun >= 1.4.5 (including the [compiled standalone executable](native-cli.md) and [desktop shell](desktop.md)) is experimental because of known SQLite compatibility gaps. This CLI starts the browser host, not the [Pi extension](plugin-capabilities.md).

## Commands

| Invocation | Behavior |
|---|---|
| `apple-pi` | Start or attach to your local host, with this directory selected for the new view. |
| `apple-pi hub <config-path>` | Run only the [network relay](network.md) on loopback (`PORT` defaults to 5740). No profile or provider required. |
| `apple-pi --help` or `apple-pi -h` | Print usage and exit. |
| `apple-pi --version` | Print package version and exit. |
| `apple-pi restore <checkpoint-directory>` | Restore a portable workspace checkpoint into the configured state directory and launch the host. |
| `apple-pi check-view [--inline] <file>` | Validate a JSON view, or with `--inline` a view block; HTML files are shown as written. |
| `apple-pi preview-view <file> <new-directory>` | [Preview JSON or HTML offline](view-workflows.md#preview-before-publishing) with Google Chrome. Options: `--fixture file.json`, `--width 240..3840`, `--theme light` or `--theme dark`. |

The installed and standalone executables accept these public commands. From a checkout, `npm run start` builds the UI and starts `src/main.ts`; direct startup is `node /absolute/path/to/repo/src/main.ts` from the desired workspace (build the UI first). For the Rust relay use `node src/network-hub.ts hub <config-path>` (Cargo required from source) or [run it directly](network.md#start-a-private-network). The main source entry accepts only no command or `restore <checkpoint-directory>`; it does not implement package `--help`, `--version`, `check-view` or `preview-view` dispatch. Use `node src/instruments/check.ts [--inline] <file>` for the source checker. The checker exits 2 with no path, 1 on validation failure, 0 on success; warnings may still be emitted on success. With host environment credentials it also resolves written-out view opens against that host. Passing the checker is not an assurance of safe execution.

The installed launcher reports an error if the built runtime is missing (reinstall with lifecycle scripts enabled), Node is older than 26, or explicitly requested Bun is missing or too old. `APPLE_PI_RUNTIME=bun` selects experimental Bun execution of the installed CLI, not the precompiled standalone binary. `npm run demo` uses the scripted test host and requires no model credentials.

## Startup configuration

| Variable | Default and meaning |
|---|---|
| `APPLE_PI_STATE_DIR` | `~/.apple-pi` for this OS user. Override with a local persistent directory; a relative override resolves from this invocation. Empty paths are refused. |
| `APPLE_PI_NETWORK_FILE` | Path to a private [peer configuration](network.md), or `off` for standalone. Normal default-profile startup checks `~/.config/apple-pi/network.json` if unset. No file means standalone. |
| `APPLE_PI_USERS_FILE` | Unset for solo access. Set to the path of a [named browser roster](team-access.md) to issue separate sign-in links. |
| `APPLE_PI_MODEL` | Pi's `defaultProvider/defaultModel` (from `~/.pi/agent/settings.json`), else `fireworks/accounts/fireworks/models/kimi-k3p1-pro`. Override with canonical `provider/id` or a unique model ID suffix. |
| `PORT` | `4740`; decimal integer 0–65535, with 0 selecting an ephemeral port. The listener binds loopback only. |
| `APPLE_PI_PUBLIC_ORIGIN` | Unset; optional canonical HTTPS origin, no path or trailing slash, e.g. `https://host.example`. Used for explicitly configured reverse-proxy access, not inferred from forwarded headers. |
| `APPLE_PI_RUNTIME` | Installed CLI defaults to Node; `bun` explicitly selects experimental Bun. |

The host uses Pi's catalog and custom `~/.pi/agent/models.json`, and authentication from `~/.pi/agent/auth.json` and the provider environment. It refuses an unknown or ambiguous model or a model whose provider credentials are unavailable, printing a reason and suggesting `APPLE_PI_MODEL`. Pi's supported `defaultThinkingLevel` supplies the host effort default. See [model file choice](context-lifecycle.md#model-choice-file) for per-trajectory model edits. A launch authentication check does not guarantee a successful or free provider request. The Node distribution also supports the Claude Code bridge; see [Claude subscription models](workspace-guide.md#claude-subscription-models) for setup and billing caveats.

On startup the host prints state path, model, local URL and single-use sign-in links. Solo mode opens the browser automatically; named mode prints a separate link for each person instead. Press Enter to request a new link; if a public origin is configured it also prints a separate remote sign-in link. Browser bearer sessions are process-scoped. `Ctrl-C` or SIGTERM gracefully stops the host; Stop all in the running UI instead holds agents and pauses shared work, leaving live terminals open. Keep the sign-in link and bearer tokens private. Local scripts and shell commands run with your OS permissions.

## State, compatibility and restore

Only one live host may own a state directory. For example, run `apple-pi` from folder A and leave it running. Run `apple-pi` in another terminal from B. The second command reports the existing PID, obtains fresh links from that process over an OS-user-private local socket, and exits. The view starts in B without moving A's agents or changing another view. Closing a browser or an attached desktop window does not stop the host. Ctrl-C in the **owning** terminal or closing the **owning** desktop shell does. The owner supplies the active model, environment, roster, listener and proxy origin; relaunching cannot change them. A client attaching to an existing owner does not need to supply model credentials. Launch another independent profile with `APPLE_PI_STATE_DIR=/path/to/other-state PORT=0 apple-pi`.

Use a local filesystem; if your home directory is network-mounted, set the override to machine-local storage. `installation.json` identifies the installation and binds it to a machine, OS user and directory. Do not copy, move or concurrently mount a live profile. `profile-owner.db` holds a separate operating-system-backed lock through startup, restore and shutdown. An unresponsive owner, ambiguous lock, incompatible installation or unavailable machine identity is an error, not permission to take over. Wait for startup or shutdown to finish and retry; never delete the lock or identity file to force access. After a crash the OS releases the lock and normal interruption recovery runs on the next launch. A portable restore creates a new identity. There is no automatic import of older per-directory profiles.

State contains the SQLite record `workspace.db`, agent stack, model and briefing files and command logs, tasks, shared files, model listing and generated references. See [context lifecycle](context-lifecycle.md) for editable stack semantics.

The current build and an explicit set of prior record schema IDs are supported for additive upgrades on open and restore. See the [generated compatibility list](reference-schemas.md) and `migrateDatabase` eligibility list in [`src/store.ts`](../src/store.ts) for the authoritative source. This is not arbitrary schema inference or downgrade support. Derived data is rebuilt independently when its definition changes. An unknown record schema is refused; retain the old directory and use a compatible build, or choose a fresh state directory rather than overwriting the old record.

A portable checkpoint is the human-exported workspace record and included workspace state, distinct from the model's memory `checkpoint` operation. To restore into a new empty state directory, launch from the intended workspace cwd. For example, substitute actual paths in the quoted assignments:

```sh template
checkpoint=/path/to/checkpoint
APPLE_PI_STATE_DIR=/path/to/new-empty-state apple-pi restore "$checkpoint"
```

The source checkpoint remains unchanged; restore refuses a nonempty destination. The host starts using normal model/auth configuration (a usable model is still required). Checkpoint files do not capture live OS processes or credentials. Use the restored host's new sign-in link, inspect state and resume intentionally rather than assuming work continues automatically.

### Portable restore with several base directories

`restore` is an operator backup path, not a collaboration or host takeover mechanism. The CLI prints the `bases` result (agent, original and target paths, policy and any directory error). Each agent gets its own host-change fact before continuing. Check the paths before resuming work:

- **Destination:** if every non-retired agent was based in the checkpoint host's launch directory, restore uses the supplied destination cwd as before. The repository comparison applies only to this case.
- **Preserved:** otherwise keep the agents' recorded absolute bases, including external task workspaces, even if the host is launched elsewhere. The files outside task directories are **not** backed up. An unavailable or replaced base is reported, not redirected or created. Restore the missing mount or verify the replacement before retrying at that path. Two installations pointed at the same checkout can change each other's files.
- **Task workspace:** a base equal to a task's default `<task directory>/workspace` moves with that copied task, not with the launch directory. Explicit workspace settings and historical references aren't rewritten. See [task workspaces](task-workspaces.md).

The destination is a new installation. Its identity persists across ordinary restarts; a filesystem copy of another installation's state is not a supported restore. The profile's installation record and network configuration are not part of the workspace backup. Use a fresh, empty local state directory; if restore fails, inspect the error and retry in another empty directory. Do not reuse an existing peer's credentials. A task directory containing the host state directory prevents export; choose task directories that don't encompass the profile. As with other backups, protect the data: task files and recorded conversations may contain secrets.

---

[Field guide](README.md) · [First session](workspace-guide.md)
