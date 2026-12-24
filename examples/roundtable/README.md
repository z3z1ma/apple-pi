# Ask remote reviewers the same question

From an Apple Pi agent shell at the repository root, run `apple-pi peers '{"writable":true}'` and choose online remote agents. Replace the example addresses and set `dir` to an open task's directory (the `dir` returned by `task_create`, not `workspace`). **This sends real requests and wakes the reviewers.** Only share a question they're allowed to see.

```sh
set -e
dir=/absolute/path/to/task
mkdir -p "$dir/instruments"
apple-pi run examples/roundtable/ask.mjs search-1 'What could invalidate the search trial?' \
  lab/Ada sam@mac/Bo > "$dir/round.json.tmp"
mv "$dir/round.json.tmp" "$dir/round.json"
cp examples/roundtable/roundtable.html "$dir/instruments/"
```

The script resolves all reviewers before sending, rejects duplicates and sends to pinned `host/UUID` addresses. Use a new key for each round. Sends aren't atomic: if interrupted, retry as the same agent with the same key, question and ordered targets (prefer UUIDs). The key deduplicates retries; it isn't the request ID.

Open the task's **roundtable** page. It reads `round.json` and matches replies by request ID and sender in local SQL. Opening it sends nothing. `queued` and `accepted` are dispatch snapshots, not answers. For current delivery status use `apple-pi control delivery '{"id":"REQUEST_UUID"}'`. Replacing `round.json` switches the page to another round.
