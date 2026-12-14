# Interactive decision previews

Use `visual` on an [elicitation](elicitation.md) to show what changes as the reader varies an assumption. Put a `visual` on individual `choice`, `multi_choice` or `ranked_choice` options to compare prototypes. Both placements work in `consult.elicitation` too. Every visual needs a plain-text `title` and a self-contained `html` fragment. Keep the question and options understandable without the previews.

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

Previews use the HTML view sandbox in preview mode: an opaque origin, inline CSS and JavaScript, no workspace bridge. Use local HTML, SVG or Canvas and embedded data, not external dependencies, `applePi` calls or network requests. Use flexible widths and accessible labels. Previews share neither state nor draft answers. The limits are 16 previews per question, 500 characters per title, 64,000 per HTML fragment and 128,000 for the entire serialized specification.
