# Kubernetes Explorer

Find a stalled rollout, see what changed and read the failing container’s logs without changing the cluster. The page opens on a **synthetic sample**. It never auto-connects, polls, starts an agent or sends a message.

![Sample checkout deployment with one failing pod in revision 43](preview.webp)

## Read a cluster

1. Choose **List contexts**. This reads local kubeconfig context names and their namespace defaults on the host. No cluster request yet.
2. Check the context and choose **Read _namespace_**. The current context appears first. Each context offers its configured namespace, or `default` if unset. Only the named scope is read. For a different namespace, choose **List namespaces** under that context, then choose a result. This optional list requires cluster-wide permission. **Enter name** also works without that permission.

**Refresh** re-reads the same scope. **Switch** or the scope name reopens the picker. It offers the six most recent successful scopes in this page alongside the defaults. A reload starts in the sample, with no saved history; **List contexts** checks kubeconfig afresh. Closing a read dialog discards its result but may not stop the command.

## Follow a failure

Try this in the sample or in a snapshot. The explorer puts failures ahead of warnings and surfaces problems in owned pods even when the controller still reports ready. The first choice is a starting point, not a diagnosis. Use the warning count to narrow the list.

- **Topology** shows the first changed fields between two retained Deployment revisions and highlights a pod needing attention. In the sample, checkout-api went from image tag `2.8.2` to `2.8.3`, memory limit `512Mi` to `256Mi`; the crashing container’s last exit was `OOMKilled` (137). Open **Revision 42 → 43** for the full comparison, or the pod name for its conditions and events.
- **Read previous logs** goes straight to the last 200 lines of the indicated container’s previous instance. The shortcut uses the previous instance for a waiting container with a restart or recorded termination, and offers current logs for running or terminated containers. To choose differently, open a pod’s **Logs** tab. **Warnings & errors** filters by common keywords, not parsed severity. Check a line and choose **Diagnose 1 line** to review a draft; close to keep it in the page.
- **Back** or **Escape** returns through linked resources. Use `/` to search, ↑/↓ and Enter to open a row. Workload search includes pods. Search names, labels (`app=checkout-api`), nodes, termination reasons such as `OOMKilled`, health or event text. In a narrow pane, use the category above the title to reopen the list.
- In the sample, choose the context name for other offline examples. From a snapshot, use **Switch → Offline samples**.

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

**Diagnose** prepares an editable failure analysis, rollout assessment or handoff with scope, time, UID, resource version, collection issues, controller path and up to ten related objects. Event messages are opt-in (up to six); log lines are included only via **Diagnose selected lines**, including any checked lines hidden by a filter. Review and redact before drafting. Optionally choose an agent. **Draft in composer** does not send; verify the recipient, scope and evidence there. **Preview attachment** on a manifest uses the host's separate review before upload. Never attach secrets. Sending may share information with other workspace participants and a paid model. The draft requests reasoning from supplied evidence only; it does not restrict what an agent can do.
