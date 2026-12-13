# A temporary cross-machine roundtable

One agent asks a question of selected agents, then compares replies and their evidence side by side. This is an example, not a host workflow. It uses [connected hosts](../../docs/network.md), trusted collaborators and ordinary Apple Pi operations. No new service, shared task database or network-enabled HTML is required.

From the coordinator agent's shell in a checkout, choose a **fresh** task directory and round key. Replace the addresses below with specific writable remote agents from `peers`. Prefer `host/UUID` over `host/name`. Check the owners and what may be shared before sending: this wakes real agents, may incur costs, and the question and responses may be visible to readers of shared conversations. Do not include secrets.

```sh
# Set TASK to the absolute path returned by task_create.
mkdir -p "$TASK/instruments"
node examples/roundtable/ask.ts parser-1 'How does your parser handle a trailing comma?' \
  linux/Ada mac/Ada sam/Reviewer > "$TASK/round.tmp" &&
  mv "$TASK/round.tmp" "$TASK/round.json" &&
  cp -n examples/roundtable/roundtable.html "$TASK/instruments/"
```

The script resolves all recipients before sending. A later failure can still leave a partial round: retry the same command unchanged from the same agent. Do not change the targets, order, question or key on retry. Delivery receipts are not answers. Open **roundtable** on the task to see the replies arrive, even if the coordinator was offline when they were written. The view reads the local receipt IDs and attributed answers, not a remote filesystem; a displayed reference is not itself access. Use `transcript({ref})` on an exact received reference to verify the permitted evidence before drawing conclusions.

The coordinator can inspect `round.json` and use `select` (as a model tool or a non-consuming [HTTP wait](../field-lab/README.md)) for still-pending replies, substituting each request UUID, for example:

```json
{"all":[{"message":{"answers":"<first-id>"}},{"message":{"answers":"<second-id>"}}],"timeout_ms":600000}
```

Check already-delivered mail before waiting. A timeout or missing answer isn't a vote. A reviewer replies once with `send({answers: requestUUID, message: "…", refs: [...]})`; it needs no general write access to the coordinator. For a laptop handoff, pick an always-on machine, wait for acceptance before sleeping and keep the answering host running for redelivery. For a private collaboration, share only the receiving agent for contact with the coordinator’s peer, without granting history access; do not grant machine access. Remove the HTML file to retire the visualization; this does not unsend mail.

For a disposable demonstration with scripted agents rather than paid models, build the UI and run `node --test test/network-roundtable.test.ts` from the checkout (requires Cargo and the browser test prerequisites).
