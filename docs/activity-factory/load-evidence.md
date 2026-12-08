# Offline synthetic load evidence (G4 subset)

Executed on Apple Silicon arm64, Node v26.7.0, local temporary SQLite and host directories. Implementation base `cb887af95de1903ccf0503238066ad52fe714b2d` at end of measurement, with the new test uncommitted. No production source, credential, external mutation or real model was used. This measures orchestration, not model judgment or production SLA.

## Reproduction

```sh
node --test test/activity-load.test.ts
ACTIVITY_EXTENDED_SOAK=1 node --test test/activity-load.test.ts
```

The default run includes three deterministic two-source burst/replay tests, ten failure-cycle isolation, and ten seeded durable-page recovery schedules. The opt-in run adds a 60-second idle soak to seed 11. Tests use actual host service wrappers for burst/replay/idle, faux provider requests, actual host task/link operations via `HostPort`, SQLite ledger and a fixture-only oracle inside the faux response. The oracle deliberately stalls first response 150ms to allow the second source to ring while owner is busy, then drains pending in bounded batches until empty. This bypasses the triage CLI process boundary (covered separately by `activity-flow.test.ts`); it does not estimate token usage or per-item model latency. Source isolation and seeded cuts use poll hooks in-process, not OS-level kills.

## Observed extended run

Command `ACTIVITY_EXTENDED_SOAK=1 node --test test/activity-load.test.ts` returned 4 pass, 0 fail, 0 skip (75.52s) before the fifth, seeded-cut test was appended. The three bursts each accepted 100 unique revisions and 100 initial duplicate deliveries, across two local append-only JSONL sources (13 records/page, 30ms interval, 30s reminder). Each completed 100 dispositions: 2 task creates, 18 existing-task dispositions, 80 passes; host effects exactly 2 task rows, 20 links, 0 sends. Replay another 100 duplicate deliveries and >=14 additional page/poll cycles per source (4 replay pages plus >=10 further cycles) added zero dispositions/effects/inferences. Final backlog 0; observed maximum backlog 100. Final integrity check `ok`, no outstanding source errors. Recorded actual faux requests including the pending notification after the first drain: 2 per seed.

| seed | append → first inference (ms) | append → settled drain (ms) | commit → decision p50/p95/max (ms) | idle duration (ms) | idle polls A/B | added idle inferences |
|---|---:|---:|---|---:|---|---:|
| 11 | 63 | 434 | 276/302/306 | 60025 | 1881/1879 | 0 |
| 29 | 44 | 373 | 272/283/288 | 619 | 20/20 | 0 |
| 47 | 28 | 368 | 263/282/285 | 657 | 21/20 | 0 |

All burst drains below proposed 30s threshold. The extended seed exceeds both >=60s and >=20 idle polls, no added effects/inferences. Latencies are wall clock (including deliberate busy interval); commit timestamps are item receipt timestamps written in the page transaction, not separately timed disk-fsync completion. Time-to-first-inference starts before writing first source; second source appended only after the first inference starts. The observed two requests are actual faux provider calls, not notification-line counts. No standalone acquisition-to-commit latency, CPU/RSS, token costs, board cycling or SQLite busy histogram collected here.

The isolation test completed ten synthetic transient reads failing with exponential backoff in 10.245s. Failing source cursor remained NULL at version 0; unchanged error rang once. Healthy source completed 915 reads and 20 fixture pass decisions, all while the unhealthy source was failing. The test uses two poll loops and DB connections in one process; no claim about actual host inference counts in this fault fixture.

## Seeded recovery schedules

Command `node --test --test-name-pattern='seed 11|interleavings' test/activity-load.test.ts` on updated test returned 2 pass, 0 fail, 0 skip (2.47s). Seeded test: ten schedules (seeds 1–10), 10 post-commit cuts without doorbell, 5 initially invalid pre-commit pages, 120 recovered items, zero pending and no duplicate decision on replay. Recovery/validation duration total 54ms (per schedule p50/p95/max 4/5/5ms). Each cut closes and reopens the connection, then runs the actual collector startup reminder and fixture pass classification. Cut is thrown by the explicit post-commit hook; no actual process kill or transport failure is simulated by this test. Work-effect recovery and authority failures are separately covered by `activity-recovery.test.ts` and other tracer tests. This seeded exercise does not discharge every failure in the planning matrix (notably disk-full, concurrent host death, checkpoint restore and actual service crash approval).

Additional run `node --test --test-name-pattern='seed 29|seed 47|interleavings' test/activity-load.test.ts`: 3 passed, 0 failed; both replay poll deltas explicitly `[14,14]`, each 2 inference requests. Earlier harness bring-up failed because direct host operations require trajectory **name**, not its UUID; corrected the test port. No implementation failure asserted from that test harness defect. No retry masking in final tests.
