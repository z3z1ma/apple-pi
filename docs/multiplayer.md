# Multiplayer Apple Pi: one host per user per machine, shared work across hosts

**Scope: standalone browser product.** This document records the product requirements and acceptance scenarios. For current setup and exact behavior see the [CLI reference](cli-reference.md), [workspace guide](workspace-guide.md), [named access and following](team-access.md) and [connected hosts](network.md). The native Pi extension is separate.

## The outcome

I want to start Apple Pi from any directory, see my agents across projects, and start another one where the work belongs. I should be able to do that alone, without a company service. When I connect to my team, I want to speak as myself, see what colleagues and their agents are doing, follow them, and ask for or contribute work without copying conversations between tools. My agents should still use the development machines I've already set up, including their GitHub and AWS identities.

If I'm leaving for the day, I can ask a laptop agent to get work continuing on an always-on machine. I should be able to check the result from another browser while my laptop is asleep. I am **not** asking Apple Pi to make my laptop available remotely, reproduce it, or move a running agent.

> Agents stay on the host where they began. Work travels through communication.

This is an internal tool for trusted engineering peers. Optimize for ordinary collaboration, not operating a multi-tenant service. The test of the design is whether existing primitives compose to solve the examples below, including cases nobody anticipated. There is no mandated project hierarchy, team size, management agent or handoff workflow.

## Decisions and vocabulary

| Term | Meaning and authority |
| --- | --- |
| Person | A human participant, recognizable across their sessions and hosts. The author of a request need not be the owner of the host that acts on it. A tab is neither a person nor an execution identity. |
| Host | An independently useful Apple Pi installation for an OS user on a machine. It owns its local state, agents, tools, credentials, model sessions, histories and processes. Its identity survives ordinary restart; it is not a PID, hostname, launch directory or individual run. A person may have several hosts. |
| Agent / trajectory | UI / model terms for the same persistent reasoning process. It may conduct many runs. Its originating host is permanent and remains authoritative for its history. A host disconnect is not retirement. Display names alone do not identify a remote agent. |
| Base directory | The host-local location where an agent is based. Not the host state directory, a security boundary, a task, a Git repository requirement or a declaration of a project. A command or terminal changing directories does not rebase its agent. |
| Task | A body of work. Participants can be based in different directories on the same host. Sharing a directory implies neither task membership nor common purpose. An existing local task's artifact directory and optional execution workspace are separate concepts. |
| Hub | Authenticates live peers, announces identities and multiplexes streams. No UI, model, profile, workspace, agent or collaboration store. |

A **host** here is the durable installation; existing records of individual host process lifetimes remain useful for interruptions and attribution. A **workspace** in existing documents may mean the local store, launch directory or task execution directory. Do not turn that ambiguity into one global project selection. In particular, a task reference, a file location and an execution target answer different questions.

## Settled requirements

### One person, one installation, many directories

- Default host state to `~/.apple-pi` for the OS user, independent of where `apple-pi` is invoked. Retain the explicit `APPLE_PI_STATE_DIR` override and exclusive ownership of a state directory. No competing host processes managing the same state. Distinct machines must not operate on the same live store, including when home directories are network-mounted.
- The ordinary CLI remains useful without joining a hub or configuring accounts. Use the host account's username for the default person's label, not the literal `human`. A server's OS username is not the identity of everyone opening its UI.
- An installation can serve multiple directories concurrently. At creation the user can see and choose where the agent will work. A remote choice resolves on the target host, not in the browser's filesystem. Never assume that the same path on another host denotes the same content. Git worktrees, subdirectories and non-repository directories are legitimate locations.
- Preserve normal local `spawn` and `fork` semantics: a fresh trajectory versus an exact inherited context. Default to caller/source working directory, subject to existing explicit `cwd` and task workspace selection. `namespace: true` requires a task and excludes explicit `cwd`; selecting it is distinct from joining a task. Joining or leaving a task does not move an agent. See [task execution workspaces](task-workspaces.md).
- Directory-sensitive behavior must have an unambiguous target: ambient instructions (`AGENTS.md`, `INVARIANTS.md`), project prompts, agent execution, terminal creation, Codebase, file search/watch/save, change inspection and Git actions. Neither the first launch directory nor the last person's selection may silently govern another agent or view. A pending save, terminal or Git operation keeps its original target or fails visibly. The host state home is **not** a default project root.
- A missing or inaccessible location does not delete the trajectory, history or incoming mail. Report the problem; do not silently recreate the directory or run in an unrelated fallback. Distinguish an offline host from a reachable one reporting a local error.

### Named collaboration without enterprise sign-in

- Solo mode is the default. Offer opt-in file-based people and distinct ways to enter as those people, without requiring an external identity provider. Keep account identity, session and connection separate. Bind the actor at authentication, not from a name in a draft or message body. Preserve author identity in durable records, shared UI and the input an agent receives. Never retrospectively assign an anonymous historical action based on a name match.
- Two people can see shared work concurrently, speak to the same agent as themselves, address each other and agents, and see who said or decided what. A question explicitly for one person is not answerable by any other signed-in human merely because both were once represented as `human`. Keep navigation, drafts and attention personal; one viewer reading, archiving or following is not a shared lifecycle change.
- Provide presence, a way to see where someone is working, opt-in following and cursors on compatible shared surfaces. A follower can leave without affecting the leader. Following shares location, not typing, control, private drafts, or authority to execute. It never retargets a pending write. Do not present a cursor on unrelated content just because a path or viewport position matches.

### Cooperation across ordinary hosts

- An existing standalone installation can opt into a hub. People and agents can discover visible peers, their owners, hosts and reachability, address a particular peer despite duplicate names, and exchange attributed messages, requests, answers and usable evidence. A local address must not silently resolve to a similarly named remote agent.
- A person or permitted agent can ask a chosen host to start a **new** agent there. The destination is responsible for creation and local execution; return an unambiguous address or an explicit failure/pending outcome. Remote creation is not a transfer, a remote fork of the caller's stack, or a child whose life depends on the caller's connection. Retrying an uncertain create must not create two agents for one request.
- Preserve the meaning of [mail and requests](process-substrate.md#process-and-mailbox): ordinary peer mail is passive by default; explicit wakes, directed requests/answers and human messages retain their wake semantics. A task-only post is not an implicit broadcast. A response cites the intended request and only its designated responder disposes of it. Routing must not manufacture duplicate deliveries or wakes on reconnect. Local holds, retirement and admission constraints still apply; transport acknowledgment is not authority to resume work.
- People collaborate in the originating conversation. Readers see the shared transcript; writers can contribute, including comments on pending decisions, but only the owner can decide. Shared forks default to read-only. A directed request grants one reply, not a relationship.
- A host disconnected from the hub can keep performing local work. A powered-off host cannot execute; report unavailable or last-known state, not successful completion or automatic failover. Losing the originating laptop after another host accepts work does not stop the other host. Keep recorded, delivered, answered and completed distinguishable. Do not claim a send succeeded if no participant in the system took durable responsibility for it.
- Hosts are developer-managed and intentionally heterogeneous. `gh`, AWS CLI, project environment and other tools operate in the receiving host's normal account and environment. They may be missing, signed out or configured differently. The agent can investigate, report a limitation, ask for help or change approach. The hub does not forward the requester's credentials or infer which machine can perform a task. Agents may share observations; those are not certified capabilities.

### Practical trust boundary

Authenticate people and connected hosts; identify owner, requester and executing host separately. Being able to watch or message another person's agent does not itself grant terminal access, host administration or the ability to start arbitrary work on their machine. The receiving host governs initiation and control. Bash-capable agents can act with the power of the account running them, and messages can influence their actions. This is **not** an isolation guarantee. Keep credentials and environments on their hosts; do not make joining the hub an implicit upload of every local file, prompt or record. Decide the actual sharing and control policy before connecting real personal machines.

## Implementation choices

- One host owns the installation. Repeat launches use a local account-private socket and fresh sign-in links, not a shared browser token. The folder is a per-view suggestion. Choose a machine in New and browse directories on that machine.
- A base is an absolute path with a best-effort filesystem identity check. Ambient files and Codebase use that base; Git identifies the corresponding worktree. Retry is explicit, not a search for similar folders.
- Named browser sessions have stable person IDs and owner or member access. File changes and revocations require restart. In human-authored notes, local `human` is shared; `person:<id>` targets one person. Agents use `elicit` for shared or directed questions and notices. Old anonymous actions stay anonymous. [Decisions](elicitation.md) preserve the intended responder. Live presence is opt-in per tab on a common standalone browser server. Code cursors require compatible saved content and owner access.
- Each connected Apple Pi shows all agents belonging to its owner with normal workspace authority. Other people see agents grouped by owner and machine only when shared. [Network operations](network.md) use ordinary conversations, not shared hub records.
- Capacity planning, replicated storage, external identity providers and managed deployment are future decisions, not requirements for running a team.

## Acceptance examples and observable seams

Use disposable state homes and synthetic model responses where appropriate. The following are desired outcomes, not reports of passing tests. Exercise both normal use and interruptions.

| Scenario | Exercise and observe |
| --- | --- |
| A. Two directories, one person | Launch from A and B under one account. Use two browser views and New to work in both. Give each a different `AGENTS.md` marker and identically named files. Inspect the recorded inference input and an agent's `pwd`; only the intended rules and location apply. Browse and save in A while selecting B elsewhere. Only A changes. Both agents remain visible after a host restart. With proposed reattach, both CLI invocations reach one live owner. |
| B. Local topology and failure | Spawn normally, fork from a recorded point, and start a task-namespaced peer. Check their respective directories through agent records and commands. Joining a task changes none. Remove a temporary worktree while idle. History and mail remain available, work does not run in the launch folder, and retry after restoring it is possible. |
| C. Two people, one agent | Alex and Sam enter via separate sessions, both message Ada, including a message whose text claims to be the other person. Ada's next recorded input and both viewers identify the actual senders. Sam cannot dispose of Alex's directed question. A reconnect preserves attribution and does not expose the other person's draft. Solo still works without the roster or hub. |
| D. Two hosts, one owner | Both machines have Ada. Open either from one UI, send a request to the intended UUID and retry around a lost acknowledgment. Verify one delivery, a scoped reply and no duplicate wake. Local work proceeds during a hub outage. |
| E. Keep working overnight | Alex asks the laptop agent to continue elsewhere. It finds or starts a different agent on Alex's dev box. For example it pushes a commit and sends the revision, findings and next question. After the recipient confirms it has what it needs, close the laptop. The second agent continues and records a result, readable from another connected host. Reconnect: two distinct histories and identities persist. Retry an interrupted start without a second creation. No automatic continuation if nothing was sent. |
| F. Different machines, no code | Repeat with a research question and sources, no Git or equivalent checkouts. A recipient lacking a tool can say so, answer partially or ask a colleague. The system does not block joining or messaging on a tool inventory. A request from Sam runs under the recipient's configured account, not Sam's. |
| G. Follow without control | Sam follows Alex from an agent into a shared task. On a compatible file both see the intended cursor; another revision shows no misleading cursor. Sam navigates away independently. Disconnect Alex's tab: presence expires without a message or model wake. No draft, terminal input, or pending save target changes hands. |

**Public test boundaries:** use the [CLI and startup configuration](cli-reference.md), browser interactions across independent sessions, the agent's recorded input/history and the [model and script operations](host-reference.md) (`GET /api/tools` and `GET /api/ops`, eligible `POST /api/tools/<name>` and `POST /api/ops/<name>` with caller credentials), [published operation schemas](reference-schemas.md), [coordination projections](coordination-projections.md) and observable filesystem effects. Use the model seam for model-only tools. Where a remote capability is missing today, exercise its agreed extension at these boundaries, not raw database rows. The bundled UI's current snapshot/delta transport and internal SQLite schema are not new public APIs. Existing browser identity, stream reconstruction, task-workspace and request-routing tests are regression evidence, not proof of federation.

## Explicit exclusions

- No moving, rebinding, exporting or live-failing-over a trajectory for collaboration. No custom Git handoff, mandatory commits, automatic dirty-file transfer, terminal migration, or remote shell protocol. A branch is one possible agent choice, not an acceptance requirement.
- No doctor command, machine preparation, capability registry, parity assertions, shared home, scheduler, credential synchronization, or VM per agent. No SaaS tenant isolation program, mandatory enterprise SSO, or blanket per-command review. No required real-time text coediting, device-synced drafts or screen sharing.
- No project registry, mandatory top-level agent count, forced task creation or requirement to distribute every local operation, query, claim or wait.
- **No product migration for the old per-directory layout.** Assume fresh installations. No detection, importer, merger, migration UI or compatibility work for that layout. The sole user's two existing stores on this machine are a separate manual operator matter, ideally consolidated with histories intact. No cutover is authorized here. This does not by itself change the existing bounded database schema policy.

## Decision provenance and baseline

- **December 13 correction:** the hub is networking only. The earlier hub UI, shared task service and publication-centric design are superseded. A person joins by running their own Apple Pi.

- **User direction, task 61 (11–12 December 2026):** original shared UI and eventual ECS/Postgres goal; follow-up on file-based users and host username; internal-team trust and cultivated hosts; final correction, “An agent/trajectory should be bound to the host it was initiated on”; subsequent machine-plus-user state-home decision and manual-only cutover. Task 61's `scope.md` (revision SHA-256 `84c4525f3b3a2bf83c5a3232063a1ed2e7b492dae7c44187127b2f3d7d6c1c1b`) and separate `local-cutover.md` record that discussion. Earlier migration and remote-runner proposals are superseded. No access to those notes is needed to use this document.
- **Observed standalone baseline, checkout `7f3432d1`:** the [CLI](cli-reference.md#startup-configuration) defaults to launch-relative state and one live owner. The browser at that revision supported multiple launch sessions and a shared live view, but treats people as one privileged human. Per-trajectory cwd exists; ambient rules and several Codebase/Git/prompt operations still use the host launch directory. See the [workspace guide](workspace-guide.md), [context lifecycle](context-lifecycle.md) and [execution workspace contract](task-workspaces.md). Those were baseline gaps, not desired invariants.
- **Design constraints:** [process substrate](process-substrate.md) favors mechanisms over prescribed organization. [Architecture decisions](architecture-governance/decisions.md) ADR-001–005 and ADR-007–009 distinguish runtime authority, history from working context, operation and browser boundaries, schema evolution, reference resolution, drafts and configuration validation. The older [historical spec](spec.md) is not the current contract.
