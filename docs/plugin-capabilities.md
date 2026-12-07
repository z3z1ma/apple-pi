# Native Apple Pi capability map

The browser harness remains the primary Apple Pi product. The native package is an independent, idiomatic Pi expression of the same workspace philosophy. Comparable user-facing capabilities do not imply importing the host or reproducing its storage, HTTP API, rendering engine or inference loop. Pi owns inference, credentials, ordinary tools, session history and terminal UI. Files and small extension modules provide additional local workspace facilities.

The previous four-tool implementation is a foundation, not the full target. The original native spec and its verification record describe that foundation; this document tracks the capability expansion.

| Harness capability | Native approach |
|---|---|
| Editable stack and readings | Existing native context hooks and per-session files |
| Peer start/fork/send/discovery | Existing native SDK peer implementation |
| Task directories and lifecycle | Files plus explicit task creation, title, participation, status and listing operations |
| Links and passive record discovery | Attributed local records and structured read-only queries; no SQL |
| Human interaction | Pi commands, native input/selection and transcript |
| Ordinary file and shell work | Pi built-ins |
| Formal verification | Local formal engine adapter, independent of the web host |
| Host-only infrastructure | No companion HTTP server, SQLite, browser view engine or second extension framework |

Keep each feature in its own extension module with a narrow integration seam. Preserve native historical records and clearly distinguish live session state, durable workspace files and human-authored input. Do not silently claim exact host compatibility where the native data model differs. This work does not require expanding background automation or process supervision.

## Delivered workspace expansion

The native package now registers 15 additional tools: the four peer tools (`start`, `fork`, `send`, `peers`), seven task tools (`create_task`, `set_task_title`, `work_on`, `leave_task`, `set_task_status`, `tasks`, `read_task`), `link`, `introspect`, `verify`, and `ask_human`. Ordinary filesystem and shell tools remain native Pi tools. The modules are installed identically for foreground and peer sessions; human dialogs are foreground-only.

Task state is ordinary files in the peer-group directory, with session-identified participation and focus, status history, and Markdown descriptions. The link log is attributed JSONL with stable native session provenance. `introspect` projects native records without SQL or executable expressions. `/ap-review` and the task commands expose those records through Pi's own UI. Formal verification reuses the existing local engine adapter, not the host. This expansion does not add background process/PTY tools, task-routed messages, deferred human requests, arbitrary historical fork cuts, or host services; those capabilities are not claimed as implemented.

Validation: 49/49 focused native tests pass, including native SDK task and peer sharing, resumed-group identity, passive queries, human input and cancellation, four formal engine adapters, actual bundled CLI discovery and peer creation. TypeScript and diff checks pass. No new runtime dependencies or host imports were added. README describes the supported surface. The native edition remains separately installable from the repository root.
