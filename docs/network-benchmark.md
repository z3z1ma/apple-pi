# Network benchmark

Run `npm run --silent bench:network` in a checkout with Node 26, npm dependencies and Cargo. The [driver](../scripts/bench-network.mjs) builds the locked release Rust relay, creates disposable credentials and uses only private loopback listeners. It never opens your workspace, resolves a configured host or uses a live account. The first Cargo build may need to fetch dependencies. No browser, model, remote machine or privileged traffic control is required.

## Profiles

Each invocation writes one JSON result to stdout. Keep the command, revision and machine load with it. Use a quiet machine, run multiple trials and collect at least 100 samples before interpreting p99. The small defaults are a smoke test.

```sh
# Roster scale. One peer measures joining only.
for n in 1 10 100 1000; do
  npm run --silent bench:network -- --peers "$n" --rtt 10
done

# Hold 2,000 concurrent logical RPCs while interactive and bulk calls compete.
npm run --silent bench:network -- --peers 1000 --streams 2000 --browsers 4 --mib 100 --timeout 300

# A shared 100 Mbps link plus fault injection, including a five-second host freeze.
npm run --silent bench:network -- --rtt 94 --samples 100 --mib 4 --faults

# Long, lossy path and slower link. Loss is a fraction, not a percentage.
npm run --silent bench:network -- --peers 10 --streams 100 --rtt 200 --mbps 50 --loss 0.01 --seed 42

# Optional strict regression gates; a miss prints the data and then exits nonzero.
npm run --silent bench:network -- --samples 100 --max-p95 5 --max-p99 20
```

- `--peers` (3, maximum 1024) counts authenticated identities. `localCount` uses the production [peer transport](../src/network-transport.ts), including a target in a separate Node worker. The remaining peers are independent authenticated WebSockets consuming incremental presence and answering pings. They load the real relay without allocating a million application channels. Allow enough file descriptors on both processes for every connection, e.g. a soft limit of 4096 at 1,000 peers.
- `--streams` (0) opens that many live RPCs and waits for a first reply on each. The driver scales up the number of full clients to keep at most 40 held calls per directed pair. Increase `--peers` if there is not enough room. `--faults` needs an additional observer.
- `--samples` (12) controls sequential small RPCs per phase. After warming both lanes, the driver measures idle calls, parks the requested streams, leaves a bulk reader stalled after its first record, and starts a transcript-sized transfer plus `--browsers` (2) concurrent media streams. The second measurement starts only after every transfer has delivered data. The load runs until the probes finish and at least `--mib` (2) MiB of bulk data arrive. The [synthetic handlers](../test/network-lab-load.ts) exercise real priorities, fragmentation, compression policy and credit with sequenced, high-entropy 64 KiB and 16 KiB records. They do not measure browser rendering, database work or durable delivery.
- `--faults` additionally pauses a separate observer's socket during an 8 MiB request, checks an unrelated RPC and verifies delivery after resuming. It blocks the target application thread for `--freeze` (5000 ms) and checks that its authenticated session survived. It cuts the target's SSH stdio tunnels, replaces caller credentials during a stream (checking rejection of the old credentials), and restarts the relay on the same port. Each interruption must fail the existing call, establish a fresh session and complete a new RPC. Production clients use normal retry jitter; observers rejoin in batches of 32. The real SSH connector launches a private loopback pipe fixture, **not** system SSH; this tests interruption and recovery, not SSH cryptography or authentication. This profile requires a POSIX executable script environment.
- `--timeout` (120 seconds after the build) bounds the experiment. Increase it for slower links or long soak runs. Broken payload order, lost sessions under load and failed recovery are errors regardless of latency budgets.

## Reading the result

The [WAN proxy](../test/network-wan.ts) sits between the target and the hub. All other clients sit next to the hub. `--rtt` (40 ms) adds half the delay each way; `--mbps` (100 decimal Mbps per direction) is a shared FIFO serialization budget across both sockets. Separate connections can still compete for the same bottleneck. `--loss` (0) draws from a seeded generator (`--seed 42`) per simulated segment of up to 1460 bytes. A hit delays the containing slice by one additional RTT (minimum 10 ms), holding later bytes on that connection in order. No bytes are discarded from TCP. This approximates retransmission stalls, **not** congestion control or a packet-level network. Identical input chunking repeats the loss trace; OS chunking, timers and retry jitter vary between runs.

| Field | Meaning |
| --- | --- |
| `joinMs` | Startup to full roster visibility at the driver clients, excluding compilation and relay startup. |
| `unloaded`, `loaded.latency` | Nearest-rank RPC percentiles and maximum in ms, including scheduling, serialization and the simulated link. |
| `overhead.idleP95`, `overhead.loadedP99` | Idle p95 minus configured RTT; loaded p99 minus measured idle median. `--max-p95` and `--max-p99` require strictly lower values in ms when nonzero. They are goals, not guarantees. |
| `loaded.payloadMbps` | Verified bulk plus media application bytes per elapsed second in decimal megabits. Excludes the stalled reader, framing and abandoned in-flight data. |
| `upload`, `download` | Target-to-relay and relay-to-target proxy totals, including handshakes; loss events and maximum scheduled slice delay, not measured transit time. |
| `mux`, `metrics` | Caller lane counters before fault injection; one-second Rust relay intervals by priority (queue and socket send in microseconds). Short runs may have no complete interval. These are not end-to-end RTTs; do not add percentiles. |
| `peakRss`, `rss` | Driver process RSS in bytes, including the target worker but excluding the Rust relay and child engine processes. Sampled peak and roughly one-second history, not a whole-system memory bound. |
| `recovery` | Milliseconds for the unrelated probe, freeze-inclusive RPC and each interruption through the first successful probe. Rotation includes roster reload and rejection; restart includes observer rejoining. |

For application-level guarantees, also run the [mail relay tests](../test/network-mail-relay.test.ts) and [transport tests](../test/network-transport.test.ts). A successful synthetic RPC is not evidence of a committed message.
