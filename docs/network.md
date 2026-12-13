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

Use the Node CLI. The hub is a separate, loopback-only WebSocket relay. It needs a roster, not a model, Apple Pi profile, database, browser login or development machine. It authenticates connections, announces live peers and multiplexes streams between them. **Trust the relay and its operator**: this is not end-to-end encryption. The relay can see traffic and vouches for identities. It keeps no conversation history or offline queue.

1. Assign one stable peer ID to each `(host, OS user)` pair. Assign the **same owner** only to machines you trust with full control of one another. Different people must have different owner IDs. The operator sets these values; matching OS usernames grant nothing. Use unique IDs of 1–64 ASCII letters, digits, underscores or hyphens. Never recycle an ID.
2. Generate a different random secret per peer, e.g. `openssl rand -hex 32`. Replace the placeholders below. Keep the JSON files private (directory mode 700, files 600), outside repositories and workspaces. The relay gets the roster; each peer gets only its own entry plus `kind` and `url`.
3. Start `apple-pi hub /private/hub.json` on the relay machine (from source: `node src/network-hub.ts hub /private/hub.json`). Default port 5740; set `PORT` to change it. Do not run a browser host for this service.
4. For other machines, use [SSH](#private-relay-over-ssh) or a TLS proxy supporting WebSocket upgrade and long-lived connections, with a canonical `wss://` origin. Plain `ws://` is for `127.0.0.1` only.
5. [Join each peer](#join-an-existing-network). Each participant runs their own host. All peers initiate outbound connections and reconnect automatically.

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
- `peers({"search":"Architect"})` matches names across hosts. Paste a sender address as `search` (`box/UUID`), or use `peers({"host":"box","search":"Architect"})`. The `host` parameter on operations is the host row’s **id**, not its hostname. For remote mail prefer the agent UUID; for local mail omit `host` and use the name.
- The preview shares up to 64 slots across hosts. `count` is the number of matches on that host. To continue, repeat the filters with that host ID and its `nextOffset` as `offset`. Activity can reorder a live list. For all matches in one call, POST to `/api/ops/peers` with `Accept: application/json` and read `hosts` (offset affects only the text preview). An unavailable directory is not an empty roster.
- Read `transcript({"host":"box","agent":"Architect"})`; page with `before` or `after` an entry sequence. Omit `host` for local use.
- Use `send({"host":"box","request":"Architect","message":"Which boundary?","id":"review-1"})`. For ordinary mail use `to:["Architect"]` instead of `request`. Cross-host mail is text to one agent; local task numbers, broadcasts, attachments and refs do not cross hosts.
- The recipient can `send` with `host` set to the requesting peer, `answers` set to the returned network message UUID and no `to`. This grants one reply to that request, even if the requester is private. It does not reveal the requester's transcript or grant ongoing write access. Wait with `select` using `message.answers` and that UUID. Ordinary agent mail is passive by default; requests and answers wake by default.
- To start on another machine you own, use `spawn({"host":"box","id":"review-worker-1","cwd":"/home/ubuntu/project","name":"Reviewer","message":"Review the change"})`. This creates a fresh agent there, not a fork or task membership.
- Supply a unique retry `id` for each logical send or spawn and retry uncertain delivery with exactly the same arguments. The hosts persist reservations and receipts, not the relay. Acceptance is not completion. Without a network, local operations work as before.

## Upgrading

The former Team and Desks protocols are not used. Remove their environment settings; old hub records are not imported, served or deleted. Back up stopped profiles before upgrading; see [state compatibility](cli-reference.md#state-compatibility-and-restore). Sharing and retry records are scoped to the installation, network origin and peer identity. Do not repoint the same origin at a different network or reuse an old identity. A portable restore does not automatically publish agents.
