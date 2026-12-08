# Activity-driven factory (experimental recipe)

This example composes the existing web host's executable services, a durable task-local SQLite inbox, and an ordinary named trajectory. It is not loaded by the host from this directory. See [the design and delivery plan](../../docs/activity-factory/README.md).

The initial tracer uses synthetic local JSONL only, with an explicitly configured source. It is not a connector to a real tenant or a background installer. No credentials are required. Never put secrets in fixtures, cursor state, stdout, host messages or checkpoints.

## Ownership

- Keep source code in Git, runtime configuration and database in a dedicated task directory. The service executable is a disposable wrapper in the owning trajectory's `services/` directory, not this repository folder.
- Use one wrapper per enabled source. A stdout line is a nonsecret doorbell after a successful commit, not the activity itself. Quiet polls make no model calls.
- The triage trajectory reads pending durable observations and records dispositions; only a separately scoped mandate allows bounded benign internal work. No provider writes or external effects are included.
- Stop/remove the owner service to stop acquisition. Preserve the cursor and dispositions. For a portable checkpoint, quiesce collectors and dispatch first; task directories are captured, trajectory wrappers are not. Explicitly rebind the restored path and reinstall only approved wrappers. The JSONL cursor includes device/inode as well as accepted-prefix digest: a copied/restored fixture normally has a different identity and is rejected even with identical contents. There is no automatic cursor rebind/reset or replay interface; stop and review the copied source and ledger, preserving the old evidence. On dispatcher startup/restart explicitly reconcile unfinished intents (reserved items do not produce reminder doorbells).

## Development

Run the focused deterministic tests on an isolated temporary host and synthetic source. The example is intended to be imported by tests and checked with the same TypeScript configuration as the host. The activity instrument is only an observation surface: it does not execute or authorize dispatch.

## Synthetic commands

The fixture runner is deliberately explicit. `node examples/activity/cli.ts <absolute-inbox.sqlite> poll <config.json>` polls an append-only local JSONL file. Its config has `sourceKey`, `adapter: "local-jsonl"`, `scopeFingerprint`, `initialCutoff` (ISO timestamp), `mode` (`off`, `list`, `direct`, or `all`), `policyVersion`, `file`, optional `intervalMs`, `reminderMs`, `pageSize`. Each line has `eventId`, `revision`, `conversationKey`, `occurredAt`, `kind`, `title`, `excerpt`, `direct`. The synthetic file is limited to 16 MiB; replaced/truncated accepted prefixes, malformed pages, revision conflicts and changed config are rejected rather than silently resetting a cursor. The status command omits the raw cursor. The low-level `decide` command is fixture-only and restricted to pass without a target reference on unreserved items; task/links go through the triage ledger.

See [policy.md](policy.md) for the explicit mandate and triage helper, and [view.md](view.md) for the read-only instrument. The initial bounded helper does not automatically spawn workers, change task readiness, replay uncertain effects, or transfer a mandate. It creates draft tasks and can assign one approved existing worker for benign local synthetic research. The mandatory human review path for ambiguity is intentional.

```sh
npm run check
node --test --test-timeout=60000 test/activity-*.test.ts
```

The real-host scripted test in `test/activity-flow.test.ts` is the reproducible end-to-end example; no service is installed in the current workspace by running it. Formal model results and abstraction limits are in [model-evidence.md](../../docs/activity-factory/model-evidence.md).

## Native personal attention (real-source default, opt-in)

The intended coordinator listens to a person's provider-native notification inbox, respecting follows, subscriptions, mutes and other notification settings already maintained in the provider. Do not maintain a parallel Apple Pi resource watch list. Real acquisition remains disabled until separately approved; the [workspace installation guide](../../docs/activity-factory/install-in-workspace.md) begins with synthetic proof.

- GitHub: official authenticated-user unread notifications API, without Apple Pi repository filters. `github-attention.ts` provides the bounded passive one-shot; `passive-service.ts` supports the separately approved `github-personal-notifications` config. See [the native setup](../../docs/activity-factory/install-in-workspace.md#github-native-personal-notifications) for limits, private provisioning and manual installation. Offline tests only; no live deployment is implied.
- Slack: [no documented official read API](../../docs/activity-factory/slack-personal-attention.md) for the personal Activity feed and unread DM state; native personal attention is unsupported pending an official equivalent.
- Jira and Confluence: [no documented official read API](providers/atlassian-attention.md) for the personal notification bell inbox; native personal attention remains unsupported. Assigned issues, searches and resource changes are distinct from notifications.

Where appropriate, separately approved human-forwarded or exported native email notifications may provide an alternative local intake, but no mailbox connector or full inbox equivalence is claimed here. Do not silently substitute resource history for personal notifications, or represent unsupported sources as healthy empty inboxes.

## Optional resource scans (separate tools)

The following explicitly scoped metadata/history contracts remain useful for a separate task. They are not the default source for the coordinator and do not implement personal attention. Their own narrower access and consumer restrictions still apply.

`providers/{jira,slack,confluence}.ts` implement `SourceAdapter` over injected semantic read clients, with deterministic mock tests. They are **not live connectors**: no network implementation, authentication, provider registration or service wrapper is included for them. They model authorized bounded metadata/history windows with explicit resource scopes; real API pagination and indexing coverage require separately approved validation. See [checkpoint evidence](../../docs/activity-factory/synthetic-checkpoint.md) for coverage and limitations.

Injected HTTP clients are now available in `providers/*-read-client.ts`. The [Jira shadow runner](jira-shadow.ts) accepts a trusted operator config, separately supplied authorization, explicit injected fetch and cancellation signal for one bounded passive acquisition. It does not auto-discover credentials, install itself or invoke the triager. See each adjacent client document for prerequisites and limitations; offline tests do not validate live API behavior. The standard collector CLI remains local-jsonl-only.

The optional [recurring Jira shadow service recipe](jira-shadow-service.md) is a separately approved passive-only runner with fixed config digest, named credential environment, expiry and bounded cadence/backoff. It is not installed by default, emits no activity doorbells and never invokes triage. Its offline tests do not establish live API or authorization correctness. The one-shot pilot approval does not authorize recurring operation.

The [passive Slack and Confluence shadow runners](passive-shadows.md) provide explicit one-shot bounded intake without dispatch.
