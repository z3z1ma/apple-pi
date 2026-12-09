---
description: Make an important workspace state or decision inspectable through evidence.
---

Identify the question the human actually needs to answer and the next action that depends on it. Inspect available records and artifacts first. Use the least elaborate representation that answers the question, with an explicit unit, time range, denominator or scope wherever needed. Avoid dashboards that merely display everything available.

In the Apple Pi web workspace, consult the generated views reference, then create an appropriate JSON or HTML view in the task's or your own `instruments/` directory. Prefer a validated declarative view and live read-only sources when freshness matters; a frozen inline view suffices for one-off evidence. Include references to the underlying record and make missing or stale data visible. Test data queries, use the available checker, and report limitations. Do not introduce background services or automatically mutating actions without a separate reason and authorization.

If instruments are unavailable, produce an equivalent compact report or table with exact references. Tell the human how to find and interpret the result.
