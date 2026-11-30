## file

Microsoft 365 returns wall-clock dateTime plus a mailbox timeZone, frequently a Windows identifier. windows-iana supplies maintained CLDR mappings; Intl supplies the offset for the meeting date (not today's offset). Explicit offsets bypass conversion. A missing or unparseable date returns NaN, which the reader skips; an unsupported zone or an unresolvable local time throws a visible read error. Neither path invents a reminder using the runtime machine's local zone. Repeated local times at a DST fallback remain ambiguous because the connector omits the offset; this conversion does not prove which occurrence the service intended.
Why: conversion failure and a missing timestamp have different observable outcomes; documentation must not promise a visible error for the NaN path.
Coupled: components/session-state/src/activity-sources.ts
Verify: components/session-state/tests/outlook-regressions.test.ts
