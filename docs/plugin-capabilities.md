# Native Apple Pi capability map

The browser harness remains the primary Apple Pi product. The native package is an independent, idiomatic Pi expression of the same workspace philosophy. Comparable user-facing capabilities do not imply importing the host or reproducing its storage, HTTP API, rendering engine or inference loop. Pi owns inference, credentials, ordinary tools, session history and terminal UI. Files and small extension modules provide additional local workspace facilities.

The original four-tool implementation was a foundation, not the current surface. For the current setup, workflow, tool signatures (all 26), commands, lifecycle, refusal behavior and tests, see the [native Pi reference](native-reference.md). The [generated registry](reference-schemas.md) contains exact schemas and callable legacy aliases. The original [spec](plugin-spec.md) and [plan](plugin-plan.md) are historical records.

| Harness capability | Native approach |
|---|---|
| Editable stack, checkpoint and diagnostics | Native context hooks, custom history records and per-session files |
| Peer spawn/fork/send/discovery, select and handoff | Independent native SDK sessions, live mailbox and tool termination |
| Task directories, lifecycle, state and claims | Files with explicit operations, versioned transactional state, explicit task outcomes and same-process advisory claims |
| Links and passive record discovery | Attributed local records and structured read-only queries; no SQL |
| Human interaction | Pi commands, native input/selection and transcript |
| Ordinary file and shell work | Pi built-ins |
| Formal verification | Local formal engine adapter, independent of the web host |
| Host-only infrastructure | No companion HTTP server, SQLite, browser view engine or second extension framework |

Keep each feature in its own extension module with a narrow integration seam. Preserve native historical records and clearly distinguish live session state, durable workspace files and human-authored input. Do not silently claim exact host compatibility where the native data model differs. This work does not require expanding background automation or process supervision.

## Important differences from the browser host

Native select waits within a live Pi run (no process supervision), and `any` selects the first matching branch instead of reporting every matching branch. Native peers and undelivered mail are not restored on restart. Run settlement is separate from explicit task closure. Native claims are same-process advisory holdings, not OS locks; admission and budgets are not OS supervision or hard caps. Context edits preserve the native JSONL history. See the [native reference](native-reference.md) for operational details and the [browser host reference](host-reference.md) for host-only behavior.
