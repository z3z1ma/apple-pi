# Connect Apple Pi hosts

Start Apple Pi on each machine as usual. Add a network file to each host that should see the others. Open **your own Apple Pi**, not the hub. Your agents stay on their original machines, with their own directories, model credentials, terminals and histories. Nothing moves to the relay. Without a network file you have ordinary standalone Apple Pi.

## Join an existing network

1. Get **your machine’s** peer details from the operator. Check the relay address and owner: machines with the same owner have full control of one another. Never install an untrusted configuration.
2. Save the peer JSON as `~/.config/apple-pi/network.json`, owned by you, in a private directory. Use `chmod 600 ~/.config/apple-pi/network.json`. For a TLS relay use its `wss://` origin. For a relay running on this machine use its loopback URL. For a relay reached over SSH see below.
3. Run **`apple-pi`**. That’s also the command next time. If the host already owns your profile, stop it first when safe: opening another view doesn’t change its settings. Look under **Mine** in the rail.

No file means standalone. `APPLE_PI_NETWORK_FILE=off apple-pi` starts without the saved network. Move the file aside for a lasting change. The saved file applies only to normal startup of the default profile, not a custom state directory or the restore command. To select another file explicitly, use `APPLE_PI_NETWORK_FILE=/private/peer.json apple-pi`. Use solo sign-in, not a [named browser roster](team-access.md).

### Private relay over SSH

Set up a trusted OpenSSH host alias with a verified host key and noninteractive key access. On the **peer only**, use the relay’s loopback URL and add the `ssh` field alongside the other peer fields:

```json
{
  "url": "ws://127.0.0.1:5740",
  "ssh": { "host": "my-relay" }
}
```

The alias comes from your local SSH settings, not an invitation. An optional `config` inside `ssh` selects an absolute path to your own trusted SSH config. SSH configs can run programs. Apple Pi uses `ssh -W` directly, verifies the known host key, reconnects on disconnect and closes SSH on shutdown. There’s no local relay port, separate tunnel or launcher to keep running. If offline, check that your SSH alias works in batch mode and allows forwarding to the relay. Never expose the browser host for this.

## Start a private network

The hub is a standalone Rust program and a loopback-only WebSocket relay. It needs a roster, not a model, Apple Pi profile, database, browser login or development machine. It authenticates connections, announces live peers and multiplexes streams between them. **Trust the relay and its operator**: this is not end-to-end encryption. The relay can see traffic and vouches for identities. It keeps no conversation history or offline queue.

1. Assign one stable peer ID to each `(host, OS user)` pair. Assign the **same owner** only to machines you trust with full control of one another. Different people must have different owner IDs. The operator sets these values; matching OS usernames grant nothing. Use unique IDs of 1–64 ASCII letters, digits, underscores or hyphens. Never recycle an ID.
2. Generate a different random secret per peer, e.g. `openssl rand -hex 32`. Replace the placeholders below. Keep the JSON files private (directory mode 700, files 600), outside repositories and workspaces. The relay gets the roster; each peer gets only its own entry plus `kind` and `url`.
3. Start `apple-pi hub /private/hub.json` on the relay machine (from source: `node src/network-hub.ts hub /private/hub.json`). Default port 5740; set `PORT` to change it. Do not run a browser host for this service.
4. For other machines, use [SSH](#private-relay-over-ssh) or a TLS proxy supporting WebSocket upgrade and long-lived connections, with a canonical `wss://` origin. Plain `ws://` is for `127.0.0.1` only.
5. [Join each peer](#join-an-existing-network). Each participant runs their own host. All peers initiate outbound connections and reconnect automatically.

`apple-pi hub` launches the Rust executable. The standalone CLI embeds it; a package built with `npm run pack:build` includes it for the build platform. Source, Git installs and packages without a matching executable need a current Rust toolchain with Cargo to build the relay on demand. Ordinary browser hosts do not need Rust. To run without Node from a checkout:

```sh
cargo run --locked --release --manifest-path hub/Cargo.toml -- /private/hub.json
```

The relay has no knowledge of agent operations. Peers exchange ordered, authenticated streams with per-session routing, bounded queues and flow control. A lost session ends its streams. The application protocol is separate from the WebSocket and SSH adapters; it is the peers that decide whether an operation can be retried.

Example relay file:

```json
{
  "kind": "hub",
  "peers": [
    { "id": "mac", "owner": "alex", "host": "laptop", "user": "alex", "token": "<mac-secret>" },
    { "id": "box", "owner": "alex", "host": "devbox", "user": "ubuntu", "token": "<box-secret>" },
    { "id": "sam", "owner": "sam", "host": "workstation", "user": "sam", "token": "<sam-secret>" }
  ]
}
```

Example peer file on the dev box:

```json
{
  "kind": "peer",
  "url": "ws://127.0.0.1:5740",
  "id": "box",
  "owner": "alex",
  "host": "devbox",
  "user": "ubuntu",
  "token": "<box-secret>"
}
```

Restart the relay after roster changes. Remove a peer or rotate its secret on both ends to revoke credentials. A mismatched identity, duplicate live connection, invalid secret or unreachable relay leaves that peer disconnected; check the tunnel and compare all identity fields. A disconnected host continues local work. Once the destination accepts work, it can continue even if the sender goes offline. There is no failover or automatic replay of interrupted workspace actions. Check the destination before repeating a change.

## One owner, several machines

Alex opens the Mac's usual sign-in link and can work with agents on both machines without publishing them. Select a remote agent or start a new one on the chosen machine. The native workspace operates on that machine, including files, terminals, models, decisions and lifecycle actions. The browser authenticates locally. Both peers check ownership; the destination handles requests with its own local authority. Browser credentials are not passed between hosts. This is **full owner access**, not a read-only mirror. Protect every peer account, configuration and sign-in link accordingly.

### Working from the rail

- Fold a machine or directory with its name. **Workspace** and **+ New** under a machine name act on that machine, not the one currently open. An owned remote directory’s **Leave** group folds with it; open the group to restore an agent.
- Use `f` to filter by machine, directory, name or status (try `box unread`), and `u` to jump to the next unread agent across **Mine**. `n` opens the oldest pending question on the machine that asked it. Use `/` to focus the current composer. Ctrl/⌘+Enter sends and moves to the next unread conversation after success.
- Right-click the row or use **More** for the same agent controls as on this machine. **Copy agent address** gives you `peer/UUID`. Shift-click to open a split. The main record and the split keep separate drafts, even for the same remote agent.
- The rail gets live activity from owned hosts through one browser stream. If a machine disconnects, the tab can still show its last known roster. Offline rows are not live controls. Check the machine label before retrying a write. **Retry** refreshes the connection, not the previous action.

## Collaborate in one conversation

Sam opens Sam's own Apple Pi. Peers see connected machine identities, but other people's agents are private by default. Change **Network sharing** on an agent to let the whole network read, or read and write. Readers see the existing and future conversation, including human and peer messages, assistant text, tool calls and text results, and pending decision questions. These can contain secrets. The projection omits private reasoning, model metadata, host-only events and attachment bytes; it is not a content scrubber. A fork from a shared agent starts read-only, not writable. Sharing is per agent: private ancestor entries are excluded, but a fork can still quote them. Review forks separately when revoking access. Revocation cannot recall already read data.

Writers can contribute directly and comment on decisions in the conversation. The agent receives attributed network input, not an instruction from its owner. Only the owner can submit the actual decision, change sharing, use terminals or otherwise administer the host. Agents can act on messages with the permissions of their OS account: only collaborate with trusted people. A network is not a sandbox.

Use **Find** in a shared conversation to search the loaded entries. Load earlier messages to extend the search. If delivery is uncertain, retry the unchanged draft to reuse its delivery ID. Editing the text makes a new message. Shared conversations do not grant the rail actions or workspace access described above.

## Agent operations

Start with `peers({})`. Each host lists visible top-level agents first, then children, newest activity first within each group. A lifted agent is top-level on your machines. `activeAt` is the last entry on that agent, falling back to creation on your machines. For another owner, only readable entries count and hidden parents are omitted. Older hosts without timestamps fall back to newest created first.

- `peers({"topLevel":true,"writable":true,"state":"running"})` finds active conversations you can message. `writable` means permission, not a promise of an immediate reply. `self` marks the caller. Your machines also show holds and current task titles (first 160 characters). Try `peers({"cwd":"project","focus":"review"})` for case-insensitive substring matches.
- `peers({"search":"Architect"})` matches names across hosts. Paste a sender address as `search` (`box/UUID`), or use `peers({"host":"box","search":"Architect"})`. Use the host row’s **id** or **alias** (`user@machine`) wherever a host is accepted. For example, `ubuntu@devbox/Architect` and `box/Architect` address the same agent in the example roster. An alias uses the exact, case-sensitive `user` and `host` labels, not the owner, DNS or an SSH login. Labels containing whitespace, `@`, `/` or `#` require the ID. Aliases resolve against the authenticated roster and previously seen peers on this installation and network. Unknown or ambiguous aliases cannot route work; use the ID. A presence wait can watch for an alias before its first connection. Receipts, evidence and durable agent addresses always use IDs. Each agent has an `address` (`host/UUID`). Use this value directly, even on your own host. Bare names are always local. `host/name` looks up the current visible agent; use the UUID to pin identity across name reuse. The older separate `host` field remains accepted on remote send and transcript; conflicting routes fail.
- `peers({"describe":"I reproduced the reconnect issue"})` sets your own one-line description (up to 280 characters); an empty string clears it. Readers can filter with `peers({"claim":"reconnect"})`. A timestamped `claim` is a self-report, not a verified capability or grant of access.
- The preview shares up to 64 slots across hosts. `count` is the number of matches on that host. To continue, repeat the filters with that host ID and its `nextOffset` as `offset`. Activity can reorder a live list. For all matches in one call, POST to `/api/ops/peers` with `Accept: application/json` and read `hosts` (offset affects only the text preview). An unavailable directory is not an empty roster.

### Messages and delivery

`transcript({"agent":"box/Architect"})` reads the latest visible history; page with `before` or `after` an exclusive entry sequence. `send({"request":"box/Architect","message":"Which boundary?"})` asks for a response. Use `to:[address]` instead for ordinary mail. Send separately to each remote recipient. Tasks and broadcasts stay local. A remote address in `exit.to` uses the same delivery path.

`send({answers:id,message:"Use the parser boundary"})` gives the named responder one reply, even if the requester is private. The request UUID supplies the route. This does not expose the requester's history or grant ongoing write access. Ordinary mail is passive; requests and answers wake by default. The requester can wait on `select({any:[{message:{answers:id}}]})` or match `message.from` by address.

- `queued` means **the sending host** has durably recorded the message, not that the destination got it. Offline delivery needs a known peer and an exact UUID, or a reply to an existing request. New names require an online lookup. The sender retries after reconnect and restart, with backoff on inconclusive attempts. Leave the sending host running for retry. The relay stores nothing.
- `accepted` means **the destination** recorded it. This is not an answer or completion. A lost acknowledgment can leave a message queued even after delivery; replay uses the original ID, not another wake.
- Use `POST /api/ops/delivery` with `{"id":"<receipt UUID>"}` as the sender to check status; add `"cancel":true` to stop retries. Cancellation cannot recall a message in flight. Queued mail expires after seven days; retiring the sender cancels pending retries. A refusal stops automatic retry. Receipt states also include `refused`, `cancelled` and `expired`.
- Model calls get automatic retry keys. Scripts that may repeat a call should supply a unique `id` for each logical send or spawn and retry unchanged. A new call without the same key is a new effect. Keys and receipts belong to the installation, not a portable backup restored elsewhere.

### Evidence

In remote `send`, use `refs` for a citation, `attachments` for a copy. Both are explicit. Nothing mounts or synchronizes a directory.

- Cite `entry:agent/entryID` or `file:/absolute/path@sha256:<64 lowercase hex digits>`. The receiver gets the origin-qualified reference, such as `entry:mac/UUID/entryID` or `file:mac/work/parser.ts@sha256:…`. A file citation discloses the path. HTTP(S) URLs can also be cited; the host does not fetch those URLs.
- Use `transcript({ref})` with a delivered reference alone. The origin checks current sharing, including the public projection for other owners. A file must have been cited to this peer by a still-readable agent and must still match the hash. The reader verifies the bytes and saves a local attachment. A forwarded reference grants no new access. The origin must be online; revocation stops future reads, not copies already taken.
- For an independent snapshot, put uploaded attachment IDs or complete local file revisions in `attachments`. The recipient gets fresh local IDs. At most eight attachments, 10 MiB each and 20 MiB total. Only send material you intend the recipient to keep. Use a snapshot instead of a live reference when the sending agent must stay private to another owner.

### Starting and waiting

`spawn({"host":"box","cwd":"/home/ubuntu/project","name":"Reviewer","message":"Review the change"})` starts a fresh agent on an online machine you own, not a fork, task membership or delayed start. Use an absolute directory on the destination. Both local and remote `spawn` return an `address`. If a start is uncertain, use the retry key in the error rather than starting a second worker.

Read `runs({agent:address})` on your machines for the current cursor **before** asking for new work. In a model turn, wait without polling:

```js
select({
  all: [
    { run_completion: { agent: linuxAddress, after: linuxCursor } },
    { run_completion: { agent: macAddress, after: macCursor } },
  ],
  timeout_ms: 600000,
})
```

The originating hosts retain completion records. A watch reconciles them after reconnect; a disconnect is not a completion. To wait for connectivity alone use `select({any:[{peer:{host:"box",online:true}}]})`. Presence is a current condition, not a promise that an agent can act. Use `run_completion`, not remote `agent_idle`, for a durable outcome.

For a working script and disposable live comparison view, see [Roundtable](../examples/roundtable/README.md). Scripts use the same addresses and authority as their caller. Read `<state>/reference/host.md` for the installed operations. `select` is model-only; `delivery` is HTTP-only.

## Upgrading

The former Team and Desks protocols are not used. Remove their environment settings; old hub records are not imported, served or deleted. Back up stopped profiles before upgrading; see [state compatibility](cli-reference.md#state-compatibility-and-restore). Sharing and retry records are scoped to the installation, network origin and peer identity. Do not repoint the same origin at a different network or reuse an old identity. A portable restore does not automatically publish agents.
