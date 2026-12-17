# Host performance laboratory

Run from a source checkout with dependencies installed and the supported Node version.
No model account, network workspace, browser installation or existing database is needed.

```sh
npm run --silent bench:host > sample.json
npm run --silent bench:host -- --agents 16 --depth 200 --rounds 2 > comparison.json
```

The launcher supplies a private temporary home, fresh state and working directories, a minimal environment
and a loopback server on an ephemeral port. It deletes the entire temporary tree on ordinary exit and failure.
There is no option for attaching to an existing profile. A hard kill can leave an `apple-pi-bench-*` directory
on the temporary volume. Run on an otherwise idle machine and record the revision, hardware and competing load.
Compare several runs of the **same profile**; a smoke run checks functionality, not capacity.

## Fixture and limits

| Integer option | Smoke default | `--large` default | Meaning |
| --- | ---: | ---: | --- |
| `--agents` | 16 | 10,000 | Seeded agents, including a read-only probe target |
| `--depth` | 32 | 1,000 | Entries per agent, even, at most 100,000 |
| `--bytes` | 512 | 10,000 | Mean ASCII content bytes per entry, 64–50,000 |
| `--streams` | 4 | 50 | Concurrent faux providers, fewer than agents, at most 50 |
| `--slow` | 1 | 3 | Additional event subscribers that never drain, at most 12 |
| `--rounds` | 1 | 4 | Sequential repetitions on the same host, at most 20 |

Small runs cap at 2,500 agents, 50,000 entries, 64 MB of content, eight streams and three rounds.
For the roster target, use `--agents 2500 --depth 10`. Larger profiles require **explicit** `--large`.
This changes **all** unspecified defaults. The full command below is for dedicated hardware only:

```sh
# Very expensive! 10 million real entries, 100 GB payload plus JSON, indexes, WAL and transcript mirrors.
TMPDIR=/path/to/dedicated/scratch npm run --silent bench:host -- --large > scale.json
```

The scratch directory must already exist. The full profile requires more than 441 GB free at preflight;
this is an estimate, not a quota. Seeding can take hours. Free space is checked again between batches.
The generator uses the store's normal write path with batches of at most 256 entries and mirrors the JSONL.
It alternates larger user records with short assistant replies, then installs a stack edit at the head so
working sets stay small as lifetime history grows. Content is repetitive, not a real-world search vocabulary.
The fixture closes before a fresh host opens it. `dbBytes` measures the database alone, not total scratch use.

## Optional loopback remote measurement

Build the production Rust relay once in the checkout before using `--remote`. The harness uses only this
prebuilt binary, binds it to an ephemeral loopback port and creates random credentials for three temporary peers.

```sh
cargo build --locked --release --manifest-path hub/Cargo.toml --target-dir hub/target
npm run --silent bench:host -- --remote --rounds 2 > loopback.json
```

During load, the independent worker sends the same authenticated RPC first to an echo peer, then to the
loaded host. Both routes use the Rust relay and production WebSocket/RPC stack. The host performs an exact
compact directory lookup for Bench0; the echo peer returns a cached byte-for-byte copy of the same answer.
The client checks both replies. `remoteAdded` is the distribution of **paired** `remote` minus `echo` round trips,
not a difference of percentiles. It estimates the cost beyond an unloaded reply, including host scheduling;
small negative samples from jitter are retained. It does not simulate a WAN, TLS, SSH or an actual remote machine.

## What runs and what counts

An independent worker opens one draining and several stalled HTTP event feeds, warms a transcript page and
issues three closed-loop requests on separate persistent connections. One request per lane can be in flight;
pauses between completions are 5 ms for the control probe, 15 ms for a page and 100 ms for a search miss.
The client measures through JSON decoding; server diagnostics exclude scheduling time before request handling.
These are wire clients, not a measurement of DOM rendering. Check `diagnostics.events` for actual socket stalls.

Each round waits for all seeded workers to reach the faux provider, then releases them together to stream
roughly 2.4 KB each at 500 simulated tokens/s. Two whole-history score reports race a separate agent executing
a shell command, a context checkpoint and a fork. The branch yields. This exercises real SDK sessions,
transactions, reports, command execution and event fanout, not a paid provider or a portable workspace backup.
Background WAL activity depends on run duration and is reported in `diagnostics.writer`.

The JSON report gives milliseconds, sample counts, nearest-rank percentiles for request samples, and
`targets` as `[observed, exclusive upper bound]`. `--strict` makes any listed miss fail the command.
Without it, missed timing goals are reported but only operational or correctness failures are fatal.

| Metric | Scope | Target |
| --- | --- | --- |
| `control` | Authenticated `GET /api/session` | p95 < 5 ms, p99 < 20 ms |
| `page` | Most recent 50 entries or the full shorter record | p95 < 20 ms |
| `loop` | Node event-loop histogram at 1 ms resolution during load | p99 < 10 ms |
| `remoteAdded` | Paired RPC overhead with `--remote` | p95 < 10 ms |
| `restore` | 32 isolated session reconstructions before load | p95 < 25 ms |
| `dirtyRoster` | 32 warm store projections after changing one row | p95 < 1 ms at 2,500 agents |
| `diagnostics.streams.p99UpdateMs` | SDK update handler, excluding transport and preview timer | < 20 ms |

`firstWake` and `laterWake` show the broader send-to-provider interval, including scheduling, writer startup,
SDK hooks and the scripted provider's payload handling. `state` times a full state read after each round.
`previewGap` measures gaps between coalesced previews, **not** token receipt latency. The diagnostics snapshot
uses the server's own sampling cadence and windows. WAN latency, external provider transport and query-plan
scan counts require separate tests. A lone p99 from a short run can be a single outlier; always check `n` and `max`.

After shutdown the harness reopens SQLite read-only, verifies every emitted entry by trajectory, sequence
and ID, reconciles total counts, and checks completed model requests, checkpoints, commands and branches.
This checks normal operation, not crash recovery. A five-minute client deadline bounds the live load, not seeding.

## Reading a result and operating the host

In the owner UI, open **Usage history → Host performance**. Compare the current and last minute,
then open the model, event connection, report and writer counters. See the
[diagnostics fields](workspace-reference.md#host-performance-diagnostics) for the short windows
around a provider failure. Compare a stall with *concurrent* activity, not just the largest value since
startup. A quiet SDK can mean the provider is still thinking; a late SDK event alone does not establish
a broken connection. The transport's receive-to-read measurement starts in the fetch worker and ends at
the host's stream reader. It is not time on the wire or time to a painted token.

- **Session restore** uses the actual durable leaf, latest model and effort, resolved system declaration
  and last assistant/tool batch. It does not use the editable stack as the SDK's transcript. Short timed
  waits can keep a single-use seed (up to 16 × 256 KiB); the leaf is checked before reuse. A legacy system
  prefix is replayed once when missing. Extensions needing full session history and an incompatible SDK
  index use full replay. Run the session restore tests on SDK upgrades.
- **Inference preparation** reuses message projections and the token and SHA-256 state of an unchanged
  dispatch prefix. Retries at the same carrier, edits and ambient changes can force a rebuild. Editable
  files still require complete byte checks. A staged context is published only after the inference commit
  and an intervening edit wins. Keep the trajectory directories and their parent on one filesystem.
  The SDK's final provider payload can differ from the host stack and is hashed independently in full.
- **Durability** comes from SQLite, not a preview or the JSONL mirror. Inference records, provider payload
  hashes and message batches use an ordered child writer. The SDK waits for acknowledgement before the
  next dependent step. Each batch uses one transaction with separate job savepoints; a response, outcome,
  usage, indexes and expected transcript size commit together. An ambiguous acknowledgement is not a
  reason to replay a provider request or tool. A missing or short mirror is rebuilt from SQLite. Watch
  `queued`, `rejected`, `commitMaxMs` and `walPending`; sustained pending frames can indicate a long-lived
  reader. A separate process attempts passive WAL checkpoints. Synchronous control transactions and
  non-message edits can still contend for SQLite's one write lock.
- **Read pressure** is managed separately for agent SQL, interactive reads and bulk history. The host
  scales back under sustained loop or memory pressure. Closed or overloaded queues reject work instead of
  accumulating it indefinitely. Some reports intentionally read all matching history, in a separate process.
- **Transport** isolates supported Node OpenAI Responses and Codex HTTP streams with 256 KiB of charged
  read-ahead per response. Custom networking, proxies, WebSockets, other providers and Bun retain the SDK
  transport. Preview coalescing never replaces the final durable entry.

### Optional acceleration for existing history

New entries and stack versions get narrow metadata rows alongside the authoritative payload. Missing rows
fall back to the original JSON. There is no need to rewrite a workspace or move its database to another
volume. The first open can take longer while SQLite creates additive indexes. For faster historical
reports, after opening once with the new version and **stopping the host cleanly**, run from the checkout:

```sh
node scripts/backfill-record-headers.ts /path/to/workspace.db
```

Use the correct workspace path, take a backup first and allow spare space for the metadata and WAL.
The command does not delete, compress or archive payloads. It commits small batches, rejects an active
host, and can be interrupted and rerun. It skips already populated rows but traverses keys again on rerun.
This is optional maintenance, not part of startup or benchmarking.
