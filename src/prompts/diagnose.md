---
description: Isolate a bug or regression and make the fix convincing.
---
Find the smallest reliable way to tell when this goes wrong. I want an explanation that predicts both the failure and a nearby case that works. If different fixes have failed, test the premise they shared before trying another. Fix the cause within scope and show that the original symptom is gone for the reason we think. If it’s intermittent, one good run won’t tell us that. Keep credentials and personal data out of the reproducer and diagnostics.
