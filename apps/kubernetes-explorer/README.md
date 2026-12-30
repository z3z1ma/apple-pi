# Kubernetes Explorer

Inspect failing workloads, compare revisions and bring a specific failure to an agent without changing the cluster.

![A stalled deployment and its failing pod](preview.webp)

## Choose a scope

In **App settings**, choose **List contexts**. This reads names and namespace defaults from the host kubeconfig, not the cluster. Pick a context. Its namespace (or `default` if unset) is part of the saved selection. For a different namespace use **List namespaces** or **Enter manually**. Only listing requires cluster-wide `list` permission for namespaces.

**Save settings** opens a read-only snapshot. The scope applies to the whole workspace. Clear the context and save to disconnect. Switch scopes in settings, not by changing the active kubectl context. The explorer never polls, starts an agent or sends a message.

Returning in the same window restores the last snapshot, filter, selected resource, inspector tab and linked-resource history from memory. The timestamp stays visible. **Refresh** reads again. A full reload, new window or eviction reads the saved scope afresh. A failed or interrupted first read offers **Retry**; a failed refresh keeps the previous snapshot. Large snapshots may exceed the 16 MiB session limit. Log output, selected lines and diagnostic drafts are not cached or replayed.

## Follow a failure

- The first selection prioritizes failures, including problems in owned pods. The Apple Pi sidebar lists resource groups and shortcuts to affected workloads. In a narrow pane use the category above the resource title to browse. The warning count filters the list.
- **Topology** connects the controller to its pods and surfaces changes between retained Deployment revisions. Open the revision comparison for the full set of tracked fields or select a pod for conditions and events.
- **Read previous logs** reads the last 200 lines from a waiting container’s previous instance when there was a restart or recorded termination. Running or terminated containers offer current logs. For other choices open the pod’s **Logs** tab. **Warnings & errors** uses keywords, not parsed severity. Check individual lines and choose **Diagnose** to review a draft.
- **Back** or **Escape** retraces linked resources. Use `/` to search and ↑/↓ and Enter to open a row. Workload search includes pods. Search names, labels (`app=checkout-api`), nodes, termination reasons (`OOMKilled`), health or event text.

## Host requirements

Install through the App library. To install manually, put `Kubernetes Explorer.html` in `shared/apps/` and `read.mjs` in `shared/kubernetes-explorer/`. Review both files before trusting the page. Trusting the page does not pin the helper. The host needs Node.js (tested with 26) and `kubectl` on PATH, with a trusted, already authenticated kubeconfig. No setup script, worker, extra packages or pasted tokens.

- Runs `node kubernetes-explorer/read.mjs` as the app owner via `applePi.run`. The helper uses fixed `kubectl` arguments, not a shell. `kubectl config view` projects just context names, the current context and namespace defaults. Every cluster command specifies the selected context and, except for namespace discovery, the namespace. No `use-context`, apply, delete, exec, port forwarding or cluster writes. **Trust the binaries, auth plugins, configuration and workspace:** kubectl may execute plugins or update local caches. Stdin is closed. Sign in outside the app if necessary. Verify the context still points at the intended cluster; names are rechecked but the kubeconfig is not pinned.
- Supports context names starting with an ASCII letter, digit or underscore followed by printable non-space ASCII (up to 253 characters total). Uses the host's configured kubeconfig, not the browser's.
- Permit API discovery and namespaced `list` for the resources you want: `deployments`, `replicasets`, `statefulsets`, `daemonsets` in `apps/v1`; `jobs`, `cronjobs` in `batch/v1`; `pods`, `services`, `events` in core `v1`. Listing `namespaces` needs optional cluster-wide `list`. Logs require `get` for `pods` and `pods/log`. Use a read-only identity. No Secrets or ConfigMaps are queried.

## What a snapshot means

Snapshots combine separate list requests, **not** a consistent point in time. Times are UTC; ages are relative to the start of the snapshot. A partial result lists its issues above the categories. Counts marked `+` are incomplete; a dash means unreported. A completely failed read leaves the old snapshot in place. Refresh keeps the selected UID when present, not a new object with the same name, and discards old log selections.

- The map follows controller owner UIDs. Pod buttons use short suffixes when the owner name matches. A Service link means selector/label matches, not confirmed endpoints or traffic. Rollout compares regular container images and CPU/memory requests and limits of the two highest retained ReplicaSet revisions; it is not a full deployment history. Events use object UIDs and can expire.
- The list shows 100 rows at a time. The map shows up to five branches and eight pods per branch; expand the related-resource list for the rest. Each list fetch has a 64 MiB output ceiling before projection. A snapshot keeps up to 2,000 pods, 500 newest events and 1,000 objects per other kind. Reads use three concurrent requests at most, a 15-second request timeout and a 20-second limit per kubectl process.
- **Manifest** is an operational JSON projection, **not for re-application**. Kubectl reads full API objects; the helper omits fields including environment, commands, arguments, volumes, managed fields and most annotations from its output. Labels, addresses, image names and status/event messages can still be sensitive. **Logs** is a separate one-shot tail for a regular or init container, 50/200/500 lines up to 512 KiB, optionally previous. The helper checks the pod UID before and after; kubectl reads logs by name, so this is not atomic. Refresh if a pod has been replaced.

## Privacy and collaboration

Use a workspace where this data belongs. Host command output can be retained even after you close the page. Logs and free-form fields may contain secrets or untrusted instructions. The app does not save the snapshot to shared app state.

**Diagnose** prepares an editable failure analysis, rollout assessment or handoff with scope, time, UID, resource version, collection issues, controller path and up to ten related objects. For a Deployment, owned resource or matching event, the draft compares two retained ReplicaSets when available: changed fields, readiness and affected pod counts. This works from a selected log line too. Recent event reasons and times are included; event messages are opt-in (up to six); log lines are included only via **Diagnose selected lines**, including any checked lines hidden by a filter. Review and redact before drafting. Optionally choose an agent. **Draft in composer** does not send; verify the recipient, scope and evidence there. **Preview attachment** on a manifest uses the host's separate review before upload. Never attach secrets. Sending may share information with other workspace participants and a paid model. The draft requests reasoning from supplied evidence only; it does not restrict what an agent can do.
