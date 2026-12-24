# One rollout decision, two ways to explore it

[The rollout manifest](rollout/decision.json) defines two required numbers: traffic share and hours until review. Two self-contained HTML presentations use the same fields. The native form also works on its own.

From an Apple Pi agent shell with the agent's working directory at the repository root, run this **only when you intend to ask a person**:

```sh
apple-pi elicit '{"path":"examples/decisions/rollout/decision.json"}'
```

Try **Compare plans → Propose** on Canary (5% for 4 hours). Choose **Compare proposal → Apply to draft** in the host. Switch to **Traffic model** and choose **Send draft to view** to see 2,400 searches and 12 estimated extra misses. The host snapshots both pages relative to the manifest. `window.decision.propose` offers values for review; `onDraft` receives only explicitly shared drafts, which can be partial. Neither submits an answer.

Use the returned `elicitation.id` in `apple-pi elicit '{"get":42}'` (replace `42`). Only an `answered` decision's `answer` is the human choice. Nothing deploys. To withdraw a pending example, use `apple-pi elicit '{"cancel":42,"revision":1}'` with its current ID and revision.
