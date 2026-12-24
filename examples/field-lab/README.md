# Do our clocks agree?

Paraguay changed its daylight saving rules. Ask different installations of Node how they interpret the same instant. The **tool** creates a task, a **control** shows connectivity, and an **operation** runs the probe. No model has to interpret the output.

## Try one machine

In an agent shell here, review `clock-probe.sh` first. It reads one JSON object from stdin and prints the UTC offset, Node version and time zone database version. It needs Node on `PATH`; the commands below also use `jq`.

```bash
set -euo pipefail
task=$(apple-pi task_create '{"title":"Compare time zone data"}')
lab=$(jq -er '.dir' <<<"$task")
jq '.id' <<<"$task"
mkdir -p "$lab/operations"
install -m 755 clock-probe.sh "$lab/operations/clock-probe.sh"
```

Once the host has discovered the file, check that the descriptor’s `task` matches your task ID. Operation names are unique across the host. The executable runs as the task creator, from the task directory, even if another agent calls it. Closing the task removes the operation from discovery.

```bash
apple-pi operations clock-probe
apple-pi operation clock-probe '{"zone":"America/Asuncion","utc":"2025-07-01T12:00:00Z"}' | jq '.text | fromjson'
```

## Compare machines

On each participating host, install the same probe. Only a human owner can publish its exact revision to the calling peer with the `publish_operation` control. On the calling machine, check connectivity and discovery, replacing `lab-a` and `lab-b` with roster IDs:

```bash
apple-pi control network '{}'
apple-pi operations clock-probe --host lab-a
./compare.sh "$lab" America/Asuncion 2025-07-01T12:00:00Z lab-a lab-b
```

`compare.sh` uses Bash, `shasum` and `jq`. It checks each advertised revision against the local script and pins the call to that digest. The pin covers the file, **not** the remote runtime. The script keeps successful samples even if a peer fails. Use a fresh task directory for each comparison; `clocks.json` displays the samples there.

If the offsets differ, `handoff.sh RETRY_KEY PEER_ID/UUID QUESTION` sends a request with a stable retry key and waits for acceptance, not the answer. Use the receipt ID with the `message.answers` predicate of `select` for the reply.
