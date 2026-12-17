# Interactive decisions

Use a **presentation** when exploring the problem can produce a candidate answer. Use a **preview** when a picture or working prototype helps explain the options but doesn’t need to suggest values. Either way, the [question and form](elicitation.md) must work without the HTML.

## Try the rollout example

From an agent working in the repository root, ask:

```json op=browser:elicit
{"path":"examples/decisions/rollout/decision.json"}
```

In **Traffic model**, vary traffic and duration, then choose **Propose settings**. The form hasn’t changed. Use **Compare proposal** in the host to inspect the values before using them. Switch to **Compare plans** and try Canary (5% for 4 hours). Switching resets the simulation, not the host draft. To load your current answers into a view, use **Send draft to view**. This shares a snapshot, not future edits, comments or rationale. Only submitting the host form records the decision. This example does not deploy anything.

The [manifest](../examples/decisions/rollout/decision.json) pairs one answer contract with [a simulator](../examples/decisions/rollout/traffic.html) and [a comparison](../examples/decisions/rollout/plans.html):

```json
{
  "title": "How much traffic should see the new search?",
  "fields": [
    {"id":"percent", "kind":"number", "label":"Traffic (%)", "min":0, "max":100},
    {"id":"hours", "kind":"number", "label":"Hours until review", "min":1, "max":48}
  ],
  "presentations": [
    {"title":"Traffic model", "path":"traffic.html"},
    {"title":"Compare plans", "path":"plans.html"}
  ]
}
```

## Write a presentation

Use a self-contained HTML file with local controls, inline CSS and JavaScript, and embedded data. Start with an informative result even if the human never shares a draft. Here’s a minimal third model for the same contract:

```html
<title>Capacity check</title>
<label>Traffic (%) <input type="range" min="0" max="100" value="5"></label>
<output></output>
<button type="button">Suggest this percentage</button>
<script>
  const slider = document.querySelector('input');
  const draw = () => {
    document.querySelector('output').textContent =
      `${slider.value}% of 800 queries/s ≈ ${8 * slider.value} queries/s`;
  };
  slider.oninput = draw;
  draw();
  document.querySelector('button').onclick = () => {
    window.decision.propose({percent: Number(slider.value)});
  };
  window.decision.onDraft(draft => {
    if (typeof draft.percent === 'number') {
      slider.value = draft.percent;
      draw();
    }
  });
</script>
```

`window.decision.propose(answer)` offers a nonempty set of typed field values. Here the proposal leaves duration to the human. The host checks field IDs, types, bounds and option values against the current question. It does not verify the model’s assumptions. `window.decision.onDraft(callback)` registers for explicitly shared answer snapshots and returns an unsubscribe function. Handle missing fields; don’t auto-propose when receiving a draft. These frames cannot call workspace operations, access the filesystem, load network resources or submit answers. Never ask for secrets or imitate the surrounding controls.

To publish this alternative as another agent, save it as `capacity.html` and use the actual decision ID and revision from `elicitation_get`:

```json op=browser:send
{"to":["decision:17"],"revision":1,"message":"Compare peak load assuming 800 queries/s.","path":"capacity.html"}
```

### Files and limits

- The manifest requires `title` and [typed fields](elicitation.md#ask-a-question). Optional: `description`, `refs`, `presentations`, `visual`. Pass task and audience to `elicit`, not in the file. Each presentation has `title` and either `path` or inline `html`.
- Resolve the manifest or contribution path from the trajectory working directory. Resolve presentation paths from the manifest’s directory. Use regular UTF-8 files of at most 512 KiB each; the final path component cannot be a symlink. The host snapshots the resolved content. Changing a source file does not revise an open decision.
- The spec allows 16 presentations and previews combined, 500 Unicode code points per title, 64,000 per HTML fragment, and 128,000 UTF-16 units in the resolved JSON. Prefer small, accessible examples. Label assumptions and units, show uncertainty, and test narrow layouts, keyboard navigation and boundary values.

## Preview without answer exchange

Use `visual` on an [elicitation](elicitation.md) to show what changes as the reader varies an assumption. Put a `visual` on individual `choice`, `multi_choice` or `ranked_choice` options to compare prototypes. Every visual needs a plain-text `title` and a self-contained `html` fragment. Keep the question and options understandable without the previews.

For example, let a reviewer try different traffic levels before choosing a cache policy. The shared simulator computes requests per second. The option previews show the corresponding freshness windows.

```json op=browser:elicit
{
  "title": "How long can a price be stale?",
  "description": "At 100 requests/s, a 60% hit rate leaves 40 origin requests/s. A 90% hit rate leaves 10. Hit rates are estimates, not guarantees.",
  "visual": {
    "title": "Explore estimated origin traffic",
    "html": "<label>Incoming requests/s <input type=range min=10 max=500 value=100 step=10></label><p><output></output></p><script>const rate=document.querySelector('input'); function draw(){const n=Number(rate.value);document.querySelector('output').textContent=`${n}/s incoming → ${Math.round(n*.4)}/s with short cache or ${Math.round(n*.1)}/s with long cache`} rate.oninput=draw;draw()</script>"
  },
  "fields": [
    {
      "id": "cache",
      "kind": "choice",
      "label": "Price cache policy",
      "options": [
        {
          "value": "short",
          "label": "30 seconds",
          "description": "Fresher prices, about 60% hits",
          "visual": {
            "title": "Maximum staleness",
            "html": "<label>30 seconds out of five minutes<br><meter style='width:100%' max=300 value=30>10%</meter></label>"
          }
        },
        {
          "value": "long",
          "label": "Five minutes",
          "description": "Lower origin load, about 90% hits",
          "visual": {
            "title": "Maximum staleness",
            "html": "<label>Five minutes out of five minutes<br><meter style='width:100%' max=300 value=300>100%</meter></label>"
          }
        }
      ]
    }
  ]
}
```

The reader can enlarge, hide or reset a preview without changing their answer. The host saves the preview source with the question, not the reader's interactions. Only the regular form controls record a decision. Do not imitate those controls or ask for secrets in a preview.

Previews use the HTML view sandbox in preview mode: an opaque origin, inline CSS and JavaScript, no workspace bridge. Use local HTML, SVG or Canvas and embedded data, not external dependencies, `applePi` calls or network requests. Use flexible widths and accessible labels. Previews share neither state nor draft answers. Previews and presentations share the size and count limits above.
