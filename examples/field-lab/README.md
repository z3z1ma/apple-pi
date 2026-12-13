# A field lab across Apple Pi hosts

Try either experiment independently. Run the examples from the checkout in an agent’s shell. You need Bash, `curl` (7.76+), `jq`, `shasum`, Node 26 and [connected hosts](../../docs/network.md). Use a fresh open task on each machine where files are installed. Set `TASK` to **that machine’s** absolute task directory from `task_create`. Neither task files nor bearer tokens are shared between machines.

## Do our runtimes agree on the time?

Paraguay changed its daylight saving rules. For a July 2025 meeting, different versions of the time zone database may choose different offsets in Asunción. Ask each machine for its answer without starting a model.

On each serving host, inspect and install the small, read-only [clock probe](clock-probe.sh):

```bash
mkdir -p "$TASK/operations"
cp -n examples/field-lab/clock-probe.sh "$TASK/operations/"
shasum -a 256 "$TASK/operations/clock-probe.sh"
```

Test it locally:

```bash
curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -d '{"zone":"America/Asuncion","utc":"2025-07-01T12:00:00Z"}' \
  "$APPLE_PI_URL/api/ops/clock-probe"
```

Have the serving human [publish the operation](../../docs/network.md#publish-an-operation) `clock-probe` at the reviewed `sha256:` revision to just the coordinator’s peer ID. The program accepts a zone and UTC instant, and reveals its Node and zone data versions. Publication allows repeated calls and consumes resources; review the executable and its runtime before granting access.

On the coordinator, use the actual roster IDs of one to eight serving hosts. For a one-machine dry run, install the operation locally and pass just your own host ID; you don’t need to publish to yourself.

```bash
examples/field-lab/compare.sh "$TASK" America/Asuncion 2025-07-01T12:00:00Z linux mac
```

[compare.sh](compare.sh) discovers each operation through `GET /api/ops?host=…&q=clock-probe`, checks the revision against the coordinator’s copy and posts the same input to each pinned operation in parallel. It groups peers by offset on stdout. A missing grant, changed script or unavailable host fails the experiment, retaining successful samples. Use a new task for the next run.

Open **clocks** on the coordinator’s task. This [reactive instrument](clocks.json) watches `samples/*.json`; each completed sample appears after an atomic rename. It runs no commands. The table includes exact local sample references for follow-up. These are snapshots of what peers reported, not proof of their environment or a grant to read a file. Compare the zone data versions before attributing a difference to the OS. For independent interpretations, use the [roundtable](../roundtable/README.md). Revoke the grant on each serving host after the experiment.

## Leave a question on an always-on machine

This example **wakes a real agent** and can incur model costs. Get permission first. For a private inbox, grant contact to the sender’s peer without granting history access. Check the result of this exact lookup and copy the intended canonical `peer/UUID` into `TARGET`:

```bash
curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" -H 'Accept: application/json' \
  -d '{"search":"linux/Ada","exact":true,"writable":true}' "$APPLE_PI_URL/api/tools/peers" |
  jq -r '.hosts[].agents[].address'
```

Choose a fresh retry key. Send a self-contained question, not a path on a laptop that may be asleep.

```bash
examples/field-lab/handoff.sh july-check-1 "$TARGET" \
  'Why might America/Asuncion be GMT-03:00 rather than GMT-04:00 in July 2025? Reply using answers.'
```

[handoff.sh](handoff.sh) writes the `send` receipt to stderr and waits up to a minute with HTTP `select` for the delivery disposition. Only `accepted` exits successfully: the destination recorded the request, not necessarily a result. The laptop can now sleep. Keep the worker host running for answer redelivery. HTTP `select` neither consumes replies nor suspends the agent.

A timeout is not cancellation. Keep the sender online, check `delivery` with the receipt ID or retry the **identical** command from the same agent. Do not use a fresh key for an uncertain delivery.

## Test with scripted agents

From the checkout, with Cargo and the browser test prerequisites installed, run `npm run build && node --test test/network-roundtable.test.ts`. The tests use disposable hosts, not your live workspace.
