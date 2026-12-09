---
description: Isolate an ordinary software bug or performance regression with a fast feedback loop.
---

For the reported functional or performance defect, establish a repeatable observation before guessing at the fix. Find the shortest safe test or local invocation that detects the exact symptom; measure the baseline if it is slow behavior. Run it, record the verdict and reduce noise from setup, time, random data and unrelated components. For an intermittent failure, quantify its frequency rather than calling one successful run a fix. Keep credentials and personal data out of all artifacts. For suspected security vulnerabilities, restrict investigation to defensive inspection and remediation, not exploit development or reproduction.

Narrow the ordinary failing scenario while checking that it still exhibits the same symptom. Rank competing causes, state what each predicts and use targeted observations or controlled changes to distinguish them. Change one variable at a time. If the feedback loop is unavailable, explain what's missing and which conclusions remain provisional.

For a confirmed cause, add a regression test at a seam that captures the actual behavior, apply the smallest appropriate fix and rerun both the focused check and original scenario. Remove temporary diagnostics. Report the cause, evidence, change and what remains unverified.
