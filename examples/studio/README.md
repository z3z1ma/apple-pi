# Studio: catch up without a status meeting

[studio.json](studio.json) puts open questions, blocked tasks and live commands next to recent replies and closed tasks. Select a run to inspect its evidence and cost. The check-in and follow-up buttons **draft** messages for you to review; they don't send them.

From this directory in an agent shell, install the view in a new task:

```bash
set -euo pipefail
apple-pi check-view studio.json
desk=$(apple-pi task_create '{"title":"Studio"}' | jq -er '.dir')
mkdir -p "$desk/instruments"
cp studio.json "$desk/instruments/"
```

Open Studio in Tasks. The task holds the view, but its SQL reads the whole workspace. An empty history is fine. To try a single point of contact, give an agent the optional [coordinator brief](coordinator.md). It grants no extra permissions.
