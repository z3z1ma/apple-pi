# Connect Apple Pi hosts

You can work in many folders without any of this. Run `apple-pi` from each folder and use **New** to choose an agent's base. To share one installation with colleagues, use [named browser access](team-access.md). To collaborate without giving colleagues the browser for your laptop, connect it as a **peer** instead.

## Choose the machines

Run a dedicated browser host as the **hub**, with a persistent local state directory. It runs the same software and needs the same [model configuration](cli-reference.md#startup-configuration) as an ordinary installation. Give it a separate account and work directory suitable for sharing. People sign in there. Its local agents are not peers. It keeps the team directory, shared tasks, messages, command results and delivery records in `team.db` beside its ordinary `workspace.db`.

Each peer has its own local state, solo browser, agents and OS credentials. Peers make outbound requests to the hub. No incoming connection to a peer, common disk, shared Git repository or forwarded shell is needed. Use Node 26+ and the same Apple Pi release on every machine. This is a single-hub, trusted-team design, not tenant isolation or automatic failover.

**Everyone connected can read team records**, including directed mail, start instructions, paths, published text and references. Roster members also see the hub's local history. A peer secret lets its holder act for that owner in Team and present agents on that machine. Treat messages to shell-capable agents as powerful input, even when remote starts are off. Never pair a machine with a hub or participants you don't trust. Keep secrets, model configuration and private work out of shared directories and messages.

## Pair a laptop and a dev box

1. Configure the hub with the [example roster](team-access.md#start-and-sign-in) for Alex and Sam. Put an HTTPS reverse proxy in front of the loopback server on a private network. Set `APPLE_PI_PUBLIC_ORIGIN` to that HTTPS origin, preserve `Authorization`, avoid logging headers or bodies, and support streaming. For a same-machine trial, use separate state directories and ports and a hub URL such as `http://127.0.0.1:4740` instead.
2. Generate a separate random secret for **each** peer, for example by running `openssl rand -hex 32` twice. Exchange them privately. Use private files (mode 0600) outside project directories. The strings starting `REPLACE` below are deliberately invalid. Use the same secret on both ends of each pairing.
3. On the hub, save this JSON as a private file such as `/private/config/hub.json`:

   ```json
   {
     "kind": "hub",
     "peers": [
       { "id": "laptop", "name": "Laptop", "owner": "alex", "allowStart": false, "token": "REPLACE_LAPTOP" },
       { "id": "box", "name": "Dev box", "owner": "alex", "allowStart": true, "token": "REPLACE_BOX" }
     ]
   }
   ```

4. Start the hub with `APPLE_PI_USERS_FILE=/private/config/users.json APPLE_PI_TEAM_FILE=/private/config/hub.json APPLE_PI_PUBLIC_ORIGIN=https://team.example apple-pi`. Give each person only their own sign-in link. Use separate browser profiles. Hub person IDs, not display names, identify owners. A single-user hub without a roster uses `solo`.
5. On the laptop save the peer file below. On the box use its own `id` and `token`, set `allowStart` to `true` and use `"agents": []` if no existing agents should be visible. Do **not** set `APPLE_PI_USERS_FILE` on peers. Start each with `APPLE_PI_TEAM_FILE=/private/config/peer.json apple-pi`.

   ```json
   {
     "kind": "peer",
     "id": "laptop",
     "owner": "alex",
     "url": "https://team.example",
     "token": "REPLACE_LAPTOP",
     "allowStart": false,
     "agents": ["Mira"]
   }
   ```

6. Open **Team**. Check both host IDs, owners, online indicators and visible agent addresses. The peer's local browser speaks as the configured owner only in Team. Its existing solo mail doesn't become Alex's named mail. If a host was already running, a second launch attaches; **restart the owner process** to change configuration.

### Pairing rules and removal

- Use unique, permanent host IDs (1–64 ASCII letters, digits, `_` or `-`), unique tokens (43–256 characters in the standard or URL-safe Base64 alphabets, also allowing `.`), a matching `owner` on both sides and a canonical HTTPS origin without credentials, path or query. HTTP is limited to `127.0.0.1`. Unknown fields, malformed files and duplicate pairings fail configuration. The hub binds the first accepted installation UUID to the host ID. Never reuse the ID for another machine or person. Display labels may coincide.
- Prefer trajectory UUIDs in `agents`. A name is pinned to the first matching agent seen during publication, **not** future holders of the name. If that agent retires, list the replacement's UUID explicitly. Agents started through Team are published automatically for this pairing. Add an optional `"exclude": ["<trajectory-uuid>"]` to withhold an agent even if automatically shared. Restart the peer to change the list. Publication sends identity, name and running/idle/held status, not transcripts, tools, files or environment.
- To withdraw an agent, remove it from the list or exclude it and let the peer sync. Queued deliveries to withdrawn agents fail at the peer. To revoke a peer, remove it from the hub and restart the hub; to rotate its secret, change both files and restart both processes. Remove the peer configuration locally to go back to standalone. Disconnecting alone leaves last-known records and queued work intact. Nothing retracts already published content.
- Back up the **stopped** hub's complete state securely. Keep the hub database, owner configuration and installation records together. A portable local checkpoint is not a team backup. Do not clone a running store, replay a stale hub against active machines or replace a hub with an empty one at the same address. Upgrade together while stopped. The versioned peer endpoint is internal; incompatible peers cannot negotiate a fallback. A failed sync retries and logs a warning. Verify configuration, owner, version, endpoint, certificate and token before restarting.

## Work together

Create a shared task in **Team**. Join from another browser, or ask a published agent to join. A shared task has its own ID, title, body, participants, discussion and open/closed status. It does not create `task.md`, move an agent, allocate a workspace or change a local task. The hub serializes changes; stale membership or status edits require a refresh. Closing does not stop agents or erase the thread. Post the result as a message, with evidence if needed.

Choose an exact recipient. `person:sam` is a person; `box/<trajectory-uuid>` selects one agent even if both peers have a Mira. Local `send` and `spawn` remain local. A task post alone doesn't address its members. Broadcast explicitly to notify current published participants. Only the designated responder can answer a request. Other people can discuss it without settling it. Ordinary agent notes are passive; human messages and direct requests and answers wake by default. A hold, admission limit or missing directory can still prevent execution.

Attach a **reference** like `laptop:message:7`, `box:task:7` or `box:entry:<trajectory-uuid>/<entry-id>`. Only the originating peer can open a supported local record. A foreign or missing pointer is not permission to fetch anything. A path or revision is not file content. To make evidence available offline from the source, explicitly publish a named text artifact (up to 64 KiB UTF-8). It stays readable on the hub. Use a separate shared repository or storage service for other files.

To continue overnight, select **Start agent** on the box, choose a fresh name and supply an **absolute path on the box**. Only the owner or one of that owner's published agents can start work there, and both ends must enable `allowStart`. Wait for a created address and confirmation from the new agent before closing the laptop. It has its own model, history, files, credentials and available commands. It does not inherit your context or unsaved changes. Sam can ask that agent for results without being able to create another one on Alex's machine.

## Receipts and outages

The hub must be reachable to accept a new shared action. If the result is uncertain, retry **without editing** the original draft, or repeat the exact agent action with its original retry key. Editing creates a new action. The hub remembers each actor/key pair and refuses conflicting reuse. A recorded message is not proof of delivery. **Queued** means the hub has accepted responsibility. **Delivered** means the destination durably accepted mail or created an agent. **Failed** indicates a refusal. None means work finished. Look for an actual reply or posted result.

Peers normally poll every two seconds. After 15 seconds without contact or a hub restart a host appears offline until it syncs again. Offline cards are last-known information; queued work waits. A lost acknowledgment causes redelivery against a durable local receipt, not another wake or another agent. Local work can continue without the hub. A sleeping machine does no work. Records have no automatic expiration; monitor disk usage. The recent view is bounded; use a task thread or exact ID for older work.

## Agent operations

On a peer, published agents can use these model and [script operations](host-reference.md#script-calls). See the [generated parameter schemas](reference-schemas.md) for details. They are not installed on standalone hosts or on the hub. Use distinct retry keys across all writes by an actor. For example:

```json
{"id":"review-42","task":"<shared-task-uuid>","request":"box/<trajectory-uuid>","message":"Check the totals.","refs":["laptop:message:7"],"artifact":{"name":"totals.txt","text":"2 + 3 = 5"}}
```

- `team_directory({})` discovers people, hosts, agent IDs, tasks, recent messages and receipts. Supply one `task`, `message` or `delivery` ID for detail.
- `team_send` takes the example above. Reply with `answers` set to the **hub message UUID**, not the local mailbox number or retry key.
- `team_task` creates a task with `action: "create"` and `title`, or uses `join`, `leave`, `close` or `reopen` with `task` and the observed `revision`.
- `team_spawn` takes `host`, `cwd`, `message` and optional `name`. Check the returned delivery ID for the outcome. It never forks or transfers an agent.
