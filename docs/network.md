# Connect Apple Pi hosts

Start Apple Pi on each machine as usual. Add a network file to each host that should see the others. Open **your own Apple Pi**, not the hub. Your agents stay on their original machines, with their own directories, model credentials, terminals and histories. Nothing moves to the relay. Without a network file you have ordinary standalone Apple Pi.

![A laptop and build host each keep their own files and communicate via a relay](figures/network.png)

For example, ask a build host to check a commit while your laptop sleeps. Make sure the build host has the checkout and revision first. Send the assignment and confirm delivery before closing the laptop. The relay doesn’t copy your working tree or run the command. [Field Lab](../examples/field-lab/README.md) shows how to compare evidence from two hosts.

## Choose your peers

One **peer** is one Apple Pi installation, identified by a stable ID and a unique `user@host` pair. A relay can run on its own. Neither the relay nor any machine you name gets a peer unless you explicitly add one. The **owner** is a permission grant: all peers with that owner have **full control of one another**. Give different people different owners.

As the relay operator, build a roster in a private directory outside any repository. These commands compose; run only the ones you need:

```sh
# Alex owns three machines. IDs: alex-studio, alex-lab, alex-gpu.
apple-pi network team ~/relay --owner alex studio lab gpu

# Sam and Jo each have a separate account on lab. IDs: sam-lab, jo-lab.
apple-pi network team ~/relay --host lab sam jo

# Jo uses a different login on a fourth machine and reaches the relay through TLS.
apple-pi network team ~/relay --owner jo render --user ubuntu --url wss://relay.example

# Start the relay once. It reloads subsequent changes.
apple-pi hub ~/relay/hub.json
```

- Add `--plan` after the directory to preview any `team` command without writes. Repeat a command to repair invitations without rotating secrets. Omitted peers are left alone.
- `--owner` defaults the user to the owner. `--host` assigns each username as its owner **across the network**. It refuses to add a new peer to an existing owner just because the logins match. For a generic login, choose the owner explicitly, e.g. `--owner jo render --user ubuntu`. Use a [manifest](#provision-from-a-manifest) for arbitrary mappings or automation.
- IDs default to `USER-HOST` (1–64 ASCII letters, digits, `_` or `-`). Use `--id NAME` for a single peer when that doesn't fit or a previous ID was retired. Never reuse an ID for a new installation.
- Deliver only `~/relay/invites/ID.json` to that peer privately. [Join](#join-an-existing-network) with the verified owner and URL. The default `ws://127.0.0.1:5740` works locally or [through SSH](#private-relay-over-ssh). Re-listing an existing peer without `--url` preserves its invitation URL if the file still exists. `--url` changes invitations, not the listener; `wss://` requires a TLS proxy.

**Upgrading from bare names?** `team DIR alex sam` and `provision-users alex sam` now fail rather than guessing which machines to grant. Existing peers and services keep working. `apple-pi network check ~/relay/hub.json` prints the current identities without secrets. To manage them by manifest, preserve those rows exactly, add the verified relay `url` and any per-peer overrides, then check `network plan` before applying. Do not regenerate IDs from a different naming convention.

## Run on a shared machine

Here’s one example: a shared Linux server called `lab` with accounts for Alex and Sam. Alex also wants to connect a laptop. The server can run the relay and both local peers as persistent services, or you can [run them manually](#manual-setup-without-the-installer).

**Trust boundary:** Each owner has full control across their own machines. The relay operator can impersonate any peer. Use distinct owners and separate OS accounts, private local homes and individual model credentials. Trust the server administrators and other users of the loopback network: SSH authenticates the machine, not which process is listening on it. Use an isolated relay and authenticated TLS if you cannot trust the shared machine. Never give a developer the roster.

### Recommended: persistent Linux services

With existing personal SSH accounts, install the trusted standalone CLI system-wide at `/usr/local/bin/apple-pi` (or pass `--bin /absolute/path` for the services). Use systemd with logind, a user bus (e.g. `dbus-user-session`), `getent`, `runuser` and homes available at boot. Use a **dedicated, trusted relay account**, never a developer's account. Create it once if needed, or use `--relay-user NAME` to select an existing one:

```sh
sudo useradd --system --create-home --home-dir /var/lib/apple-pi-relay \
  --shell /usr/sbin/nologin apple-pi-relay
```

Preview the account mapping anywhere (no writes or machine checks), then run on the server as administrator:

```sh
apple-pi network provision-users --plan --host lab alex sam
sudo /usr/local/bin/apple-pi network provision-users --host lab alex sam
```

The username shortcut follows the same new-owner rule as `team --host`. To install additional machines for existing owners, [use a full manifest](#provision-from-a-manifest). This checks distinct, non-root Linux accounts and writable homes before changing the roster. It runs the relay's `network team` in its home, feeds each local invitation privately to `network join` as that login, and installs **user** units in each account's `~/.config/systemd/user/`. It enables lingering, starts the user managers and enables and starts these services without requiring an interactive login:

| Linux account | Unit | Runs as that account |
| --- | --- | --- |
| `apple-pi-relay` | `apple-pi-hub.service` | Loopback relay on port 5740; private roster in `~/relay` |
| Each developer | `apple-pi.service` | Headless host with its own home, profile, model credentials and automatic port |

If developers haven't set up their models yet, add **`--defer-start`**. The relay starts; developer services are enabled for the next boot but not explicitly started now. It doesn't stop existing services. Once ready, each developer can run `systemctl --user start apple-pi` or the administrator can rerun without the flag. Don't leave a foreground host running on the same profile.

**Per developer:** Use your usual `~/.pi/agent` authentication and settings. The service doesn't source shell startup files. For environment-based configuration, create `~/.config/apple-pi/service.env` privately (mode 600) with systemd `NAME=value` lines such as `APPLE_PI_MODEL=provider/model` and the required provider key. Don't put secrets in unit files, the manifest or provisioning logs. To start in a checkout rather than your home, run `systemctl --user edit apple-pi` and add:

```ini
[Service]
WorkingDirectory=%h/work/project
```

**Verify:** Run these as the developer. Restart when safe after configuration changes. If repeated failures hit the start limit, fix the cause, then `systemctl --user reset-failed apple-pi` before starting again.

```sh
loginctl show-user "$USER" -p Linger
systemctl --user is-enabled apple-pi
systemctl --user status apple-pi
journalctl --user -u apple-pi -n 30 --no-pager
apple-pi network check
```

The installer reports requested starts, not model readiness or live connectivity. The operator can inspect the relay with `sudo journalctl _SYSTEMD_USER_UNIT=apple-pi-hub.service`. Hosts reconnect if the relay starts later. No other machines were enrolled. To add Alex's laptop, run the following as administrator and privately deliver just `invites/alex-notebook.json` from the reported directory. Then [join on the laptop](#connect-the-laptop).

```sh
sudo -H -u apple-pi-relay /usr/local/bin/apple-pi network team /var/lib/apple-pi-relay/relay --owner alex notebook
```

**Separate machines:** Use `sudo /usr/local/bin/apple-pi network provision-users --relay-only` to run just the relay with its existing roster or a new empty one. On another server, [join](#join-an-existing-network) each account to that relay first, then run `sudo /usr/local/bin/apple-pi network provision-users --peers-only alex sam` to install only the host services. No second relay or new invitations are needed.

**Reruns:** Add people by running the command with just the new names. It doesn't remove omitted users, change SSH, restart active units or replace different unit files or peer settings. To migrate old units, review and back them up first; keep customizations in drop-ins. Installation across accounts isn't atomic: fix failures and rerun with the same inputs. For offboarding, [revoke the credentials](#provision-from-a-manifest), disable the host with `systemctl --user disable --now apple-pi` under its account and remove SSH access separately. Lingering affects **all** a user's services; only `sudo loginctl disable-linger NAME` if none still need it.

### Manual setup without the installer

**1. Operator, on the server:** Run as a dedicated account, outside a repository. This example grants exactly three identities:

```sh
apple-pi network team "$HOME/relay" --host lab alex sam
apple-pi network team "$HOME/relay" --owner alex notebook
apple-pi hub "$HOME/relay/hub.json"
```

**2. Deliver invitations privately.** Give `alex-lab.json` and `sam-lab.json` to the respective server accounts, and `alex-notebook.json` to Alex's laptop. Use a private directory such as `~/private` (700, files 600) and a trusted channel that doesn't log payloads. An administrator with appropriate sudo rights and no stdin recording could instead install a local invitation directly:

```sh
sudo -H -u alex /usr/local/bin/apple-pi network join - --trust-owner alex \
  --url ws://127.0.0.1:5740 < "$HOME/relay/invites/alex-lab.json"
```

**3. Alex, on the server:** Run the first command only if the operator didn't already install it. Start the host from the desired working directory with your normal model authentication. `--headless` stays in the foreground, selects a free loopback port unless `PORT` is set, and doesn't launch a browser or print sign-in links. No per-developer port allocation or reverse proxy is needed.

```sh
apple-pi network join ~/private/alex-lab.json --trust-owner alex --url ws://127.0.0.1:5740
apple-pi --headless
```

### Connect the laptop

**Alex, on the laptop:** Verify your [local SSH alias](#private-relay-over-ssh) `my-relay` and host key first. Use the **laptop** invitation. The loopback address below is reached *through* SSH, while the server account connects directly.

```sh
apple-pi network join ~/private/alex-notebook.json --trust-owner alex --url ws://127.0.0.1:5740 --ssh my-relay
apple-pi
```

Look under **Mine** for your server. Start an agent there and confirm its working directory. Other owners don't automatically see private agents; [share a conversation](#collaborate-in-one-conversation) to test collaboration. If a host was already running, restart it when safe. `join` installs settings for the next startup, not the live process. Remove extra invitation copies after installation.

**Keep it running:** On Linux with systemd, adapt the example user units [apple-pi-hub.service](../examples/network/apple-pi-hub.service) (relay account only) and [apple-pi.service](../examples/network/apple-pi.service) (each developer account). Adjust the absolute binary path and working directory; ensure the user service can find the runtime, provider credentials and tools independently of interactive shell startup. Place the appropriate unit in `~/.config/systemd/user/`, stop the foreground process when safe, then run `systemctl --user daemon-reload` and `systemctl --user enable --now apple-pi.service` (or `apple-pi-hub.service`). Arrange user lingering with your administrator for unattended operation after logout. A second `--headless` refuses to take over a live profile. A normal `apple-pi` on Unix still opens a view on that profile.

## Provision from a manifest

For a repeatable fleet, keep a reviewed **credential-free** `team.json`. This file grants authority: protect write access and review owners and relay URLs like code. Each row represents one installation. `host` and `user` are labels, not DNS or SSH configuration. `provision-users --host HOST` selects rows with exactly that host label for local installation under each named Linux `user`. No host label is special. Override `url` per peer when needed. For example:

```json
{
  "url": "wss://relay.example",
  "peers": [
    { "id": "alex_mac", "owner": "alex", "host": "mac", "user": "alex" },
    { "id": "alex_lab", "owner": "alex", "host": "lab", "user": "abut", "url": "ws://127.0.0.1:5740" },
    { "id": "sam_lab", "owner": "sam", "host": "lab", "user": "sam", "url": "ws://127.0.0.1:5740" }
  ]
}
```

Alternatively [the Terraform/OpenTofu example](../examples/network/main.tf) generates this format without a cloud provider. In a copy of `examples/network`, put the example `peers` map keyed by ID and optional `relay_url` in `terraform.tfvars`, run `terraform init`, `terraform apply`, then `terraform output -json team > team.json`. It doesn't create VMs or OS accounts. Transfer only the manifest to the trusted operator. Don't read generated credential files back into Terraform state, cloud-init, logs or CI artifacts.

**For systemd:** Use the full manifest instead of usernames. For example, with a verified administrator SSH alias and noninteractive sudo:

```sh
terraform output -json team | apple-pi network provision-users --plan --host lab --manifest -
terraform output -json team | ssh lab-admin \
  'sudo -n /usr/local/bin/apple-pi network provision-users --host lab --manifest - --defer-start'
```

Or use `sudo /usr/local/bin/apple-pi network provision-users --relay-only --manifest /etc/apple-pi/team.json` to issue invitations without installing peers. Manifest mode refuses omissions, never prunes and never tears down services when Terraform resources disappear. For deliberate removals, run the following lower-level operations as the relay account.

**For a partial list:** `apple-pi network team ~/relay --manifest team.json` only adds or refreshes the listed peers. Append `--plan` to preview. All manifest commands accept `-` for stdin.

**For the complete roster:**

```sh
apple-pi network plan "$HOME/relay" team.json
apple-pi network apply "$HOME/relay" team.json
# Only if the relay is not already running:
apple-pi hub "$HOME/relay/hub.json"
```

- `plan` previews additions, proposed removals and invitations to write as JSON, without creating files. `apply` recalculates under a roster lock. Run the hub only once; it reloads subsequent changes. Use a dedicated, persistent, owner-only directory and a single writer. If a writer crashes, verify it has exited before removing a stale `hub.json.lock`.
- Reapplying preserves credentials and skips unchanged files. `hub.json` is published atomically before refreshing derived `invites/ID.json` files; if interrupted, rerun before distributing. Changing the URL updates invitations, not the listener, secrets or installed peers. Reinstall changed settings with `join --replace`. Use a fresh peer ID for a different identity. IDs must be unique even ignoring case; each `(host, user)` must be unique.
- To offboard, remove **all** that person's peers, check `plan`, then run `apple-pi network apply "$HOME/relay" team.json --prune`. Without `--prune`, omissions fail the whole apply. An empty list with `--prune` revokes everyone. Confirm the reload, then remove stale invitation copies; never distribute by wildcard. Disable OS and SSH access separately. Retire owner IDs too: don't give a later employee the prior owner's permissions.
- Back up the private directory securely. `hub.json.retired.json` records peer IDs retired by these commands; preserve it alongside the roster. Manual edits and older tools bypass this protection. Never restore a stale roster over a live one: it can reactivate revoked credentials.

## Join an existing network

1. Get **your machine’s** peer details from the operator. Check the relay address and owner: machines with the same owner have full control of one another. Never install an untrusted configuration.
2. Run `apple-pi network join ~/private/peer.json --trust-owner alex --url wss://relay.example` with your own verified values. Or manually save the peer JSON as `~/.config/apple-pi/network.json`, owned by you, in a private directory. Use `chmod 600 ~/.config/apple-pi/network.json`. For a TLS relay use its `wss://` origin. For a relay running on this machine use its loopback URL. For a relay reached over SSH see below.
3. Run **`apple-pi`**. That’s also the command next time. If the host already owns your profile, stop it first when safe: opening another view doesn’t change its settings. Look under **Mine** in the rail.

`apple-pi network check` shows which saved peer the current profile and environment select for the next startup, not live connectivity. Pass a file to inspect a specific peer or roster. Use `join -` to read a private JSON invitation from a pipe (64 KiB maximum). `join` creates private directories and files, rejects SSH settings supplied by others, and won't replace a different identity. An identical install is a no-op. `--replace` updates the same identity, retaining existing local SSH settings unless you specify another alias. To drop SSH, move the old file aside securely first. `--output PATH` selects a custom destination; it does not change startup configuration.

No file means standalone. `APPLE_PI_NETWORK_FILE=off apple-pi` starts without the saved network. Move the file aside for a lasting change. The saved file applies only to normal startup of the default profile, not a custom state directory. To select another file explicitly, use `APPLE_PI_NETWORK_FILE=/private/peer.json apple-pi`. Use solo sign-in, not a [named browser roster](team-access.md).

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
2. [Generate credentials](#invitations-and-credential-changes) or use a different random secret per peer, e.g. `openssl rand -hex 32`, in place of the placeholders below. Keep the JSON files private (directory mode 700, files 600), outside repositories and workspaces. The relay gets the roster; each peer gets only its own entry plus `kind` and `url`.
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

### Invitations and credential changes

Run `apple-pi network --help` for the full command list. On the operator's machine, choose a new private directory and a fresh ID for each machine. **`--trust-owner alex` grants full control among all machines owned by `alex`.** Use a different owner for a collaborator.

```sh
hub=$HOME/relay/hub.json
apple-pi network init "$hub"
apple-pi network invite "$hub" box devbox ubuntu wss://relay.example "$HOME/relay/box.json" --trust-owner alex
apple-pi network check "$hub"
apple-pi hub "$hub"
```

`invite` takes the roster, ID, machine, OS user, relay origin and new output path. It generates a 256-bit secret. Transfer **only** `box.json` over a trusted private channel. This is a reusable peer credential, not a one-time code. Protect it like a password and delete extra copies. On the destination, check the identity, relay and owner independently, then install it:

```sh
apple-pi network check "$HOME/private/box.json"
apple-pi network join "$HOME/private/box.json" --url wss://relay.example --trust-owner alex
```

These commands expect private directories (700) and files (600) owned by you. `invite` and `rotate` require unused output paths. For SSH, use the loopback URL on both sides and pass `--ssh ALIAS` at join only.

- Rotate: `apple-pi network rotate "$hub" box wss://relay.example "$HOME/relay/new-box.json" --trust-owner alex`. This invalidates the previous credential on relay reload. Deliver the new file privately, use `join --replace` and restart that peer when safe. If using a manifest, rerun `apply` to refresh derived invitations.
- Revoke: `apple-pi network revoke "$hub" box`. Never recycle a removed ID. An empty `peers` list disconnects everyone.

The relay checks its roster path about once per second. Replace the file atomically, not in place; avoid concurrent edits. Confirm `Hub roster reloaded.` in relay logs. Invalid, missing or oversized (over 8 MiB) files **leave the previous credentials active** and log a warning. Deleting the file is not revocation. A successful reload drops removed or changed identities and rotated credentials, including pending connections, without interrupting unchanged sessions. It cannot recall data already sent or stop accepted work. The hub sends a full roster on join and incremental changes to compatible peers; older peers continue receiving snapshots.

A mismatched identity, duplicate live connection, invalid secret or unreachable relay leaves that peer disconnected; check the tunnel and compare all identity fields. A disconnected host continues local work. Once the destination accepts work, it can continue even if the sender goes offline. There is no failover or automatic replay of interrupted workspace actions. Check the destination before repeating a change.

### Inspect a connection

Run this on the host you want to inspect. `network` is a read-only HTTP operation, not a model tool. It does not contact peers or retry work.

```sh
curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Accept: application/json' -d '{}' "$APPLE_PI_URL/api/ops/network" |
  jq '{self, relay, peers, deliveries}'
```

- `relay.state` is `standalone`, `connecting`, `online`, `offline` or `closed`. Check `lastFailure` and `retryAt` under `relay`. `authentication-or-duplicate` means the relay rejected the connection: check the peer identity, credential and whether another copy is already connected. In the rail, hover **Network unavailable · Retry** for a hint. The host retries automatically with jittered backoff.
- `peers` lists current authenticated sessions, not remembered offline addresses. Each row includes its last successful outgoing RPC, active call counts, queued response bytes and the last observed `directory` result (availability, timestamp and elapsed milliseconds). `null` means no observation in this session. Use `peers` to request a fresh listing. Presence alone does not imply directory access or permission to perform work.
- `deliveries` counts the caller's outbound network receipts by disposition, including accepted requests awaiting replies. `earliestRetryMs` and `earliestExpiryMs` are Unix milliseconds for queued work; zero retry means already eligible. Delivery still requires the intended peer to reconnect. Use `delivery` with a receipt ID for an individual message.

Select the status under a machine name in the expanded rail for local diagnostics. **Connected** means the session is authenticated, **Syncing** means a projection is being built, and **Healthy** means there is a recent successful result or live stream. **Degraded** means a read was slow, a subscription failed or the display is stale; it does not mean the connection died. **Offline** and **No relay** indicate a missing peer session and a missing relay connection respectively. Check `peers[].application`, `ownerStream`, `directoryStream` and `directoryRpc` alongside `directory`: a fast cached lookup does not erase a recent remote failure.

### Transport and rollout

Update the relay and the peers when convenient; no configuration change is required. Full isolation needs both endpoints and the relay to support it. The initial roster is followed by ordered membership changes (`relay.presence: "incremental"`); older relays can still send snapshots. Peer application protocol `1` accepts the unversioned `legacy` baseline. A known incompatible request is refused before dispatch. `compatible` does not imply support for every application feature.

- A compatible relay negotiates mux `2` at WebSocket upgrade. A second connection authenticates independently and binds to this exact primary session. These are two outbound sockets and, over SSH, two independent `ssh -S none -W` processes. Allow capacity for both at the proxy and SSH server. A dedicated child process per socket handles heartbeats, WebSocket traffic and SSH, with bounded host IPC. The engine cannot acknowledge a durable delivery or run application code in place of a stalled host.
- The primary carries interactive requests and live state. Browser media and historical transfers use the secondary when available at call start. A lost secondary interrupts its calls, not the primary. New calls can use the primary while the secondary reconnects, so large transfers may compete during recovery. Calls never migrate or automatically replay. A primary reconnect invalidates both routes. Legacy peers use text RPC on the primary.
- Binary RPC uses ordered fragments up to 32 KiB, raw bytes for files and packed browser frames, and selective compression of bulk records. Only complete replaceable screen images may be superseded. Control, interactive, live, media and bulk traffic have separate scheduling priorities. Per-stream credit follows measured delivery rate and acknowledgement latency, within aggregate limits. Overload may refuse work as busy; a non-draining socket can be disconnected as a last resort.
- Inspect `relay.mux` for lane availability, retries, bytes, frames, heartbeat RTT, maximum dispatch delay and overflows. RTT is to the relay, not the destination application. Buffered bytes include a minimum accounting charge per IPC frame. `peers[].streams` and `recentStreams` distinguish scheduling, codec, application, credit and consumer time. The relay can emit per-priority aggregate queue and send timings to stderr with `APPLE_PI_HUB_METRICS=1`. See the [WAN and contention benchmark](network-benchmark.md) for repeatable measurements and fault tests.

### Local reads and authority

The host subscribes to authorized directory changes for up to 16 peers. Each subscription starts with a snapshot; revisions replace changed rows and remove revoked rows. Ordinary updates coalesce for 200 ms; sharing changes request an immediate refresh. Results can lag the source. Large directories, older peers and cold lookups fall back to ordinary RPC. A warm name lookup can save a network round trip on a send: the destination still checks the pinned UUID, current name and permission before accepting it. A stale name cannot silently retarget queued mail.

Local tabs share one live owner-state projection per owned peer. On reopening a recently viewed record you may see timestamped, read-only snippets while the real page loads. This preview is limited to 32 small UUID windows for up to two minutes, only for the same authenticated owner session. It never advances a read cursor. Reconnecting rebuilds projections; it does not carry old permissions or cached pages into the replacement session. These are disposable reads, not replicated workspaces.

## One owner, several machines

Alex opens the Mac's usual sign-in link and can work with agents on both machines without publishing them. Select a remote agent or start a new one on the chosen machine. The native workspace operates on that machine, including files, terminals, models, decisions and lifecycle actions. The browser authenticates locally. Both peers check ownership; the destination handles requests with its own local authority. Browser credentials are not passed between hosts. This is **full owner access**, not a read-only mirror. Protect every peer account, configuration and sign-in link accordingly.

### Working from the rail

- Fold a machine or directory with its name. **Workspace** and **+ New** under a machine name act on that machine, not the one currently open. An owned remote directory’s **Leave** group folds with it; open the group to restore an agent.
- Use `f` to filter by machine, directory, name or status (try `box unread`), and `u` to jump to the next unread agent across **Mine**. `n` opens the oldest pending question on the machine that asked it. Use `/` to focus the current composer. Ctrl/⌘+Enter sends and moves to the next unread conversation after success.
- Right-click the row or use **More** for the same agent controls as on this machine. **Copy agent address** gives you `peer/UUID`. Shift-click to open a split. The main record and the split keep separate drafts, even for the same remote agent.
- The rail gets live activity from owned hosts through one browser stream. If a machine disconnects, the tab can still show its last known roster. Offline rows are not live controls. Check the machine label before retrying a write. **Retry** refreshes the connection, not the previous action.

## Collaborate in one conversation

Sam opens Sam's own Apple Pi. Peers see connected machine identities, but other people's agents start private. In the owner's workspace, choose a **Sharing audience** on an agent, then set **Network sharing**:

- **Private** hides the agent from the network directory and denies new messages and reads. Its name and state can still appear as a satellite in a [shared Orbit](#shared-orbit).
- **Message only** (`contact`) lets people and agents find it and send messages that may wake it and trigger work. They see the directory listing, including any self-description, but not its transcript, pending questions or last message time. Messages are visible to the owner and transcript readers.
- **Read only** (`read`) exposes the existing and future conversation, including human and peer messages, assistant text, tool calls and text results, and pending decision questions. These can contain secrets. The projection omits private reasoning, model metadata, host-only events and attachment bytes; it is not a content scrubber.
- **Read & write** (`write`) allows both. Writers can comment on decisions in the conversation; only the owner can decide.

A machine override (peer ID, owner, host and user together) wins over an owner override (all machines of that owner, including future ones), which wins over **Network default**. **Private** can block a broader grant. **Inherit** removes an override. Setting the network default to private does not remove overrides: check the audience menu, including rules for offline machines. Your own machines retain full access. Existing read/write grants upgrade as network defaults.

Forks start read-only for current readers, private for others. Private ancestor entries are excluded at read time, but a fork can still quote them. Review forks separately when revoking access. Revocation cannot recall deliveries or copies, and a request still authorizes its one reply. Network messages are attributed input, not instructions from the owner. Agents may act with the permissions of their OS account: collaborate only with trusted people.

Use **Find** in a shared conversation to search the loaded entries. Load earlier messages to extend the search. If delivery is uncertain, retry the unchanged draft to reuse its delivery ID. Editing the text makes a new message. Shared conversations do not grant the rail actions or workspace access described above.

### Shared Orbit

Open a readable network agent and choose **Orbit** next to **Chat**. In your own agent’s chat, click the agent emblem to center its Orbit. Both views use the same **Live** bar. Readers appear by name with their current view. When you’re both in Orbit, a ◎ marks the other person’s focus. Point at a satellite to identify it on their map even if it’s moving differently on yours. Positions in open space are approximate.

Readers see satellites including private and message-only agents, even after their runs end. Completed delegates and forks remain until automatic Leave. The host uses one hour of inactivity for agents started by another agent and never addressed by a human, four hours otherwise. Pins and live work can keep them visible. Failed, interrupted or cancelled runs do not age out automatically, so even a private satellite’s name and state can remain visible while it is linked to a readable center. A browser’s manual Leave, Restore, snoozes and unread counts aren’t shared, so its local map can differ. They can point at these agents and see their names and running or idle state. Only satellites with separate read access offer **Chat** and **Center**. A satellite can appear because of a delegation, wait, shared task or recent exchange. The host sends a general reason, not private task titles or message text. Selecting a satellite doesn’t move the collaboration to another agent; centering it does. **Gravity** and **Constellation** are separate workspace views, not part of the shared room. Message-only contacts can’t open Orbit.

### Live readers and shared prompts

When you open a shared transcript, **Live** shows other readers by name and marks the messages in their viewport. Point at a message to show your pointer and focus. Select a reader to jump there if the message is loaded. **Pause presence** hides you in this tab. Presence does not share your screen, private composer or inherited messages from a fork’s ancestors. Message-only contacts cannot join.

Writers still send their own messages independently. To draft together, choose a present writer under **Invite to co-write**. This starts a separate, empty prompt. Only invited writers who choose **Join prompt** can see or edit it. **My message** switches back to your own composer without leaving. Any participant can review and send the current shared text. The agent receives it as a jointly edited collaborator message attributed to whoever sent it, never as an owner instruction. If the text changes during review, review again.

**Leave prompt** before pausing. Shared text is temporary: it clears after sending, when the last participant leaves, when sharing rules change or when the host restarts. A disconnected tab expires after 12 seconds. Copy important text before navigating away. If a send is unconfirmed, check the transcript before retrying.

## Edit together in Codebase

On two [networked machines](#join-an-existing-network), open each machine’s own **Codebase**. The guest doesn’t need a checkout. For example, to review a proposed API change together:

1. The host chooses **Sessions** and picks a scope and an audience. With **Invite only** (the default), check one or more machines, verify their owner and ID, then select **Start and invite**. Guests open **Sessions → Join**. The number next to Codebase in the rail counts available guest sessions.
2. Select a participant to follow their file and cursor, or the lines they’re reading when the cursor is offscreen. Click in the editor to stop following. Both of you can type and select text.
3. Either person can choose **Sessions → Local agent → Grant access**, then **Open chat**. Try: “Use Bash to POST `{}` to `/api/ops/code_room` for your grant. Read the shared specification and edit the draft to add a compatibility example. Don’t edit the checkout.” Granting access doesn’t send a message.
4. The guest can see **Changes since opening**. The host can **Compare with saved** and **Save to disk** one file at a time. Only the host can save through the session. A changed draft or disk revision blocks the save; if the file changed externally, copy the draft and reconcile it in Codebase. This is not a Git commit or a PR approval.

**Everyone on network → Start open session** lets any machine on your Apple Pi network join, including those that connect later. It does not publish a web link. You can start before anyone else comes online. Under **Sessions** the host can **Open to network** or **Make invite-only** without starting over. Restricting the session immediately cuts off network visitors and their agents, but explicitly invited machines keep access. In invite-only mode, add more machines together with **Invite** (up to 32 total). If some invitations fail, successful ones stay active. Up to 48 tabs and agents can be present at once.

**Current file** (default with a file open) starts with one saved file. The host can open another local file and choose **Sessions → Saved file → Add file**. Opening a local tab alone never shares it. Up to 16 files can be shared this way.

**Entire repository** works even with no file open. Check the displayed root, then start directly in the shared file picker. If a saved, tracked file is already open, the session starts there instead. Everyone can use **Browse repository** to search paths and open shared drafts without asking the host to add each file. This searches file names, not content or a PR’s changed-file list. The host indexes regular Git-tracked paths under the displayed Codebase root at session start (up to 100,000 index entries and 8 MiB of Git listing). Untracked files, symlinks, submodules, unresolved merge entries and Codebase exclusions aren’t included. Names of binary or oversized files can appear even though they cannot open.

For a PR, use a dedicated worktree. **The list of paths is fixed, not the contents.** Opening a new draft reads the host’s current file on disk, including uncommitted edits. At 128 resident files the session can drop inactive, saved drafts and read them again later. Unsaved drafts, active files and the starting file stay in memory. Use **Browse repository → Unsaved drafts** to jump to pending edits. If there’s no room, save a draft and switch away from it before opening another. End and recreate the session when changing branches, rebasing or adding tracked paths: otherwise guests could see new contents under old names while other drafts still show earlier versions.

**Share only with trusted peers.** Each machine with access and its authorized agents can read and edit all current and future files in the session, not just the open one. Agent names and presence are visible; reading a draft shows its file, editing also shows a selection, and searching the catalog keeps the current file in focus. Your chat and files outside the chosen scope aren’t shared by joining. Existing shell access is unchanged. **Remove access** stops a local agent’s grant; **Revoke invite** cuts off a machine. Neither erases copies, including agent history. Treat shared code as untrusted before saving or running it.

**Leave session** returns to local buffers; it doesn’t end a hosted session. Agent grants last up to one hour and are revoked on a successful leave. Use **Resume** to return as host. Drafts live in host memory until **End session**, host restart or an hour without activity. If disconnected too long to merge, copy pending edits before rejoining; don’t reload to recover them. Both scopes support UTF-8 text with uniform line endings and at most 128 Ki UTF-16 code units per normalized file.

## Agent operations

Agent scripts can call HTTP-only operations as well as most model tools. Use Bash and the host's authenticated loopback URL; neither addresses nor commands go to the relay directly. For example:

```bash
tool() {
  curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
    -H 'Accept: application/json' --data-binary "$2" "$APPLE_PI_URL/api/tools/$1"
}
tool peers '{"search":"Architect","exact":true}' | jq -r '.hosts[].agents[].address'
```

Live session access is an HTTP-only operation, not a model tool. For example, in a granted agent’s shell:

```bash
room() {
  curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
    --data-binary "$1" "$APPLE_PI_URL/api/ops/code_room"
}
room '{}' | jq '.rooms'  # choose the intended grant
room "$(jq -nc --arg grant "$grant" '{grant:$grant,query:"parser",offset:0}')" | jq '.catalog'
room "$(jq -nc --arg grant "$grant" '{grant:$grant,path:"src/parser.ts"}')" | jq -r '.content'
```

Set `grant` to the chosen handle before the last two commands. Repository queries return up to 100 matching paths per page. To edit in either scope, send `grant`, `path` and `edit: {revision, find, replace}`. The literal must match once; read again if the revision changes. This edits the live draft, not a file in the agent’s checkout.

| Host | Current name | Stable identity |
|---|---|---|
| Implicit local | `Architect` | `UUID` |
| Peer ID | `box/Architect` | `box/UUID` |
| Exact alias | `ubuntu@devbox/Architect` | `ubuntu@devbox/UUID` |

A standalone host identifies itself as `local` and also accepts its own `user@machine` alias. It has the same directory, history, addresses, local mail, waits and loopback discovery, without a relay. UUID-shaped names are reserved. Local-only operations accept an explicit self address but never reinterpret a remote destination as local. Task membership, forks, commands, locks, process control and human decisions stay on the origin host.

Start with `peers({})`. Each host lists visible top-level agents first, then children, newest activity first within each group. A detached agent is top-level on your machines. `activeAt` is the last entry on that agent, falling back to creation on your machines. For another owner, only readable entries count and hidden parents are omitted. Older hosts without timestamps fall back to newest created first.

- `peers({"topLevel":true,"writable":true,"state":"running"})` finds active conversations you can message. `writable` means permission, not a promise of an immediate reply. `self` marks the caller. Your machines also show holds and current task titles (first 160 characters). Try `peers({"cwd":"project","focus":"review"})` for case-insensitive substring matches.
- `peers({"search":"Architect"})` matches names across hosts. Paste a sender address as `search` (`box/UUID`), or use `peers({"host":"box","search":"Architect"})`. Use the host row’s **id** or **alias** (`user@machine`) wherever a host is accepted. For example, `ubuntu@devbox/Architect` and `box/Architect` address the same agent in the example roster. An alias uses the exact, case-sensitive `user` and `host` labels, not the owner, DNS or an SSH login. Labels containing whitespace, `@`, `/` or `#` require the ID. Aliases resolve against the authenticated roster and previously seen peers on this installation and network. Unknown or ambiguous aliases cannot route work; use the ID. A presence wait can watch for an alias before its first connection. Receipts, evidence and durable agent addresses always use IDs. Each agent has an `address` (`host/UUID`). Use this value directly, even on your own host. Bare names are always local. `host/name` looks up the current visible agent; use the UUID to pin identity across name reuse. The older separate `host` field remains accepted on remote send and transcript; conflicting routes fail.
- `peers({"describe":"I reproduced the reconnect issue"})` sets your own one-line description (up to 280 characters); an empty string clears it. Readers can filter with `peers({"claim":"reconnect"})`. A timestamped `claim` is a self-report, not a verified capability or grant of access.
- Search names by substring, or use `peers({"search":"ubuntu@devbox/Architect","exact":true})` for the name as addressed. UUIDs are always exact. Filter independently by `readable` (history) and `writable` (messages). A self-description is visible to everyone who can discover the agent, including contact-only peers.
- The compact model preview shares up to 16 slots across hosts. For a structured result POST to `/api/tools/peers` with `Accept: application/json` and read `hosts[].agents[].address`. Without `limit`, JSON includes all matches (`offset` affects only the text preview). With `limit` (1–64 per host), JSON returns pages: `count` is the total matching on that host; continue with that host and its `nextOffset` as `offset`, keeping the same filters and limit. Activity can reorder a live list.
- Host `online:true, available:false` means connected but the directory did not respond successfully. A previously seen remote host with `online:false` is offline. Only interpret `count` when `available:true`. Top-level `online:false` means this host cannot see the relay; remote presence is unknown. Standalone mode always has a local directory.
- A host or qualified search scopes the query to that machine. Otherwise search filters go to connected hosts; don't put secrets in them. `cwd` and `focus` searches stay on your machines. Current hosts filter and page at the origin; an older peer may require fetching its full visible directory.

### Messages and delivery

`transcript({"agent":"box/Architect"})` reads the latest visible history; page with `before` or `after` an exclusive entry sequence. JSON pages include `address`, `entries` and, on nonempty pages, `before` and `after` for continuing in either direction. `send({"request":"box/Architect","message":"Which boundary?"})` asks for a response. Use `to:[address]` instead for ordinary mail. Check each receipt when sending to multiple addresses. Tasks and broadcasts stay local. A remote address in `exit.to` uses the same delivery path.

`send({answers:id,message:"Use the parser boundary"})` gives the named responder one reply, even if the requester is private. The request UUID supplies the route. This does not expose the requester's history or grant ongoing write access. Ordinary mail is passive; requests and answers wake by default. The requester can wait on `select({any:[{message:{answers:id}}]})` or match `message.from` by address.

- `queued` means **the sending host** has durably recorded the message, not that the destination got it. Offline delivery needs a known peer and an exact UUID, or a reply to an existing request. New names require an online lookup. The sender retries after reconnect and restart, with backoff on inconclusive attempts. Leave the sending host running for retry. The relay stores nothing.
- `accepted` means **the destination** recorded it. This is not an answer or completion. A lost acknowledgment can leave a message queued even after delivery; replay uses the original ID, not another wake.
- Use `POST /api/ops/delivery` with `{"id":"<receipt UUID>"}` as the sender to check status; add `"cancel":true` to stop retries. Cancellation cannot recall a message in flight. Queued mail expires after seven days; retiring the sender cancels pending retries. A refusal stops automatic retry. Receipt states also include `refused`, `cancelled` and `expired`.
- Model calls get automatic retry keys. Scripts that may repeat a call should supply a unique `id` for each logical send or spawn and retry unchanged. A new call without the same key is a new effect. Keys and receipts belong to the installation.

### Sending to several agents

`send` accepts a mix of names, UUIDs, `peer/name`, `peer/UUID`, `user@machine/name`, and `user@machine/UUID`. Agents use [elicit](elicitation.md#ask-a-question) for local human questions and notices. A peer ID or alias for this host also works. A separate `host` qualifies all addresses and must not conflict with any of them. Tasks and broadcasts stay local; they never expand across peers.

```bash
curl -sS --fail-with-body \
  -H "Authorization: Bearer $APPLE_PI_TOKEN" -H 'Accept: application/json' \
  -d '{"request":"linux/Ada","to":["Mira","alex@devbox/Finch"],"message":"Review revision 42","id":"review-42"}' \
  "$APPLE_PI_URL/api/tools/send" |
  jq '{status,receipts:[.receipts[] | {to,request,status,id,text}]}'
```

An agent's multi-address direct send returns `{id,status,receipts,text}`. The top-level `id` is the batch retry key, **not** a message ID. Each distinct destination gets a receipt with `to`, `request`, `status`, `text` and, once recorded, a message `id` (local integer or network UUID). A responder also listed in `to` gets only the request. Only that responder can answer; use the request receipt's `id` in `select` or `answers`. Single sends retain their usual message ID and receipt. Task mail and local answers retain their shared local record.

Check `status` even on HTTP success: `accepted` means all destinations recorded the message, `queued` means at least one awaits confirmation and none failed, `partial` means some succeeded or queued and some failed, and `failed` means none succeeded or queued. A routing failure can have no message ID. Invalid or conflicting routes can reject the call before dispatch. This is not atomic. Retry the unchanged batch with the same `id`; pinned destinations and prior successes survive restart. A queued receipt is not evidence of work completed. Use `delivery` with a network receipt UUID for inspection or cancellation. `exit` accepts the same mix in `to`; a partial failure leaves the run open and reports dispositions. Retry only the failed notifications before finishing.

### Evidence

In remote `send`, use `refs` for a citation, `attachments` for a copy. Both are explicit. Nothing mounts or synchronizes a directory.

- `transcript({ref})` reads one record. Omit the host for local reads or use a peer ID or `user@machine` before the first slash. `send.refs` qualifies local evidence on the wire. Links, observations and subsequent messages can carry these references unchanged. Forwarding grants no access. A remote origin must be online; revoking access stops future reads, not copies already taken.
- Cite `entry:agent/entryID` or `file:/absolute/path@sha256:<64 lowercase hex digits>`. The receiver gets `entry:mac/UUID/entryID` or `file:mac/work/parser.ts@sha256:…`. An entry follows current transcript sharing and projection. A file citation discloses the path. Remote file reads require an exact citation to this peer from a still-readable sender; the origin and reader both verify the bytes, and the reader saves a local attachment. HTTP(S) citations are inert.
- `run:mac/42` identifies one completed run (`runId`), `observation:mac/7` one observation and `task:mac/3@19` task 3’s immutable closure with completion ID 19. Reading `task:3` or sending it from the origin pins the most recent closure, not live task files or state. Forward the pinned reference. Record reads return `ref` and `record` alongside `text`. Task closures are owner-only. Other owners can read a specific run result or observation only when explicitly cited to their peer and both the sender and record author remain readable. Citations can reveal the record’s contents, including results and nested reference strings; nested references do not grant access.
- For an independent snapshot, put uploaded attachment IDs or complete local file revisions in `attachments`. The recipient gets fresh local IDs. At most eight attachments, 10 MiB each and 20 MiB total. Only send material you intend the recipient to keep. Use a snapshot instead of a live reference when the sending agent must stay private to another owner.

### Starting and waiting

`spawn({"host":"box","cwd":"/home/ubuntu/project","name":"Reviewer","message":"Review the change"})` starts a fresh agent on an online machine you own, not a fork, task membership or delayed start. Use an absolute directory on the destination. Both local and remote `spawn` return an `address`. If a start is uncertain, use the retry key in the error rather than starting a second worker.

Read `runs({agent:address})` on your machines for the current cursor **before** asking for new work. Wait without polling, either as a model or in a script:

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

### Waiting from programs and across machines

`POST /api/tools/select` with a trajectory bearer token waits on the same predicates as the `select` tool. The tool suspends a model run durably. An HTTP call waits only for its own response: it neither suspends nor wakes the agent, consumes no mail, and never replaces a model wait. Concurrent calls are independent. Disconnect to cancel. Only model waits persist across restart; retry program waits with durable cursors.

```sh
curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Accept: application/json' -d '{"any":[{"agent_idle":"Mira"}],"timeout_ms":5000}' \
  "$APPLE_PI_URL/api/tools/select"
```

JSON includes `reason`, e.g. `{"any":[{"index":0,"event":{"agent_idle":"Mira"}}]}` (zero-based indices). Root `timeout_ms` returns `{"timeout":true}`; a nested timer is an ordinary event. Pending human mail interrupts with `{"human_interrupt":id}`. A dismissed question that makes the predicate impossible returns `{"dismissed":true}`. Message matches identify pending mail, including quiet mail, not a replay log.

- `{"delivery":{"id":123}}` or `{"delivery":{"id":"<network receipt UUID>"}}` matches your own send receipt once it leaves the queue. Specify `status` to wait for exactly `queued`, `accepted`, `refused`, `expired`, or `cancelled`. Local IDs are already accepted. For mixed sends use each individual receipt ID, not the batch key. Acceptance records a message, not an answer or completed run.
- `agent_idle`, `message.from`, and `run_completion.agent` accept qualified addresses. An idle match uses current directory visibility, including shared agents. Disconnect is not idle. Use `run_completion` with `after` from `runs` on machines you own for durable completion instead.
- On your own machines, `observation`, `link`, `artifact_revision`, and `task_result` accept `host` inside the filter, e.g. `{"task_result":{"host":"dev@server","task":7,"after":"0"}}`. IDs, paths and cursors are local to the named origin. A file revision is a recorded link, not a filesystem watcher. Reconnection rechecks origin records. No shared workspace database is needed.

## Publish an operation

Publication is private by default, separate from conversation sharing. **Only the human owner** can publish. Review the executable, its dependencies, input handling and stdout first. Every user and program on an authorized peer can supply JSON input. The executable runs with its local author's permissions, including its host token, not in a sandbox. Pinning covers the executable's bytes, not imports, environment or data. Never publish a general shell or an operation that returns secrets.

From a **private owner terminal**, use the local loopback origin (`URL`, without a trailing slash) and an unused launch code from the URL fragment (`#code=…`). Treat both the code and the resulting owner session as credentials. Do not give either to a trajectory. The following Bash example uses `jq` and reads the code without echoing it:

```bash
read -rs -p 'Launch code: ' CODE; echo
OWNER_TOKEN=$(printf %s "$CODE" | jq -Rs '{code:.}' |
  curl -sS --fail-with-body --data-binary @- "$URL/api/session" | jq -er .token)
unset CODE
owner() {
  printf 'Authorization: Bearer %s\n' "$OWNER_TOKEN" |
    curl -sS --fail-with-body -H @- -H 'Accept: application/json' "$@"
}
owner "$URL/api/ops?q=clock-probe" | jq '.operations[] | {name,revision,owner}'
# Set REV to the reviewed sha256:… and desk to the intended online peer ID.
grant=$(jq -nc --arg revision "$REV" '{name:"clock-probe",revision:$revision,peer:"desk"}')
owner -d "$grant" "$URL/api/ops/publish_operation"
```

Use `owner` instead of `peer` to grant all machines of a particular network owner. Peer grants bind the full online identity, not just a reusable ID. Grants persist on this installation and network. To revoke a grant, repeat the same request with `"revoke":true` (use a peer ID even if offline). Remove all matching grants to block future calls; revocation does not undo work already admitted. A change of revision, removal or loss of the operation name invalidates the grant when observed. To finish, `unset OWNER_TOKEN`.

From a trajectory on the authorized peer, discover and invoke on `lab` (a peer ID or `user@machine` alias):

```bash
REV=$(curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Accept: application/json' "$APPLE_PI_URL/api/ops?host=lab&q=clock-probe" |
  jq -er '.operations[] | select(.name=="clock-probe") | .revision')
curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Accept: application/json' -d '{"zone":"America/Asuncion","utc":"2025-07-01T12:00:00Z"}' \
  "$APPLE_PI_URL/api/ops/lab/clock-probe?revision=$REV"
```

The query pin is required remotely and optional locally. JSON on stdin and stdout work as for local operations. A pinned invocation runs a temporary sibling copy, so do not depend on the script's exact filename. `APPLE_PI_CALLER` is `peer/UUID`, `peer/workspace` or `peer/human`; only the peer is authenticated, not its account of who initiated the call. Both hosts record calls. The remote result contains `host`, `name`, `revision` and stdout as `text`, never local stderr or local record privileges. The serving peer accepts four simultaneous invocations per caller peer under its normal Bash budget, with a 60-second timeout and a 1 MiB stdout return limit. Disconnect cancels outstanding work; a lost reply does not prove nothing ran. No automatic retries.

## Composition examples

Try the [field lab](../examples/field-lab/README.md) to publish a time-zone probe, compare runtimes across machines in a live notebook, or hand work to an always-on agent with a confirmed delivery. The [roundtable](../examples/roundtable/README.md) compares answers and evidence from selected peers. Both use ordinary loopback calls and disposable task instruments.

## Upgrading

The former Team and Desks protocols are not used. Remove their environment settings; old hub records are not imported, served or deleted. Back up stopped profiles before upgrading; see [state compatibility](cli-reference.md#state-and-compatibility). Sharing and retry records are scoped to the installation, network origin and peer identity. Do not repoint the same origin at a different network or reuse an old identity.

---

[Field guide](README.md) · [Named access on one host](team-access.md)
