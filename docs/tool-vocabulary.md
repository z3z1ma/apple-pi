# Canonical tool vocabulary

Apple Pi is a substrate for reasoning processes. The tool vocabulary names mechanisms, not predefined workflows. Fundamental operations are short words; named families use a consistent object-first prefix. Names describe the actual semantics, not a literal imitation of Unix system calls. The browser and native editions share names where their capabilities correspond.

| Previous spelling (compatibility alias) | Canonical spelling |
|---|---|
| `start` | `spawn` |
| `workspace_sql` | `introspect` |
| `finish` | `exit` |
| `completions` | `runs` |
| `create_task` | `task_create` |
| `set_task_title` | `task_rename` |
| `work_on` | `task_join` |
| `leave_task` | `task_leave` |
| `set_task_status` | `task_status` |
| `task_completions` | `task_results` |
| `task_execution` | `task_control` |
| `task_state` | `state` |
| `claim` | `lock` |
| `context_checkpoint` | `checkpoint` |
| `diagnostics` | `stats` |
| `set_budget` | `budget` |
| `set_deadline` | `deadline` |

The remaining browser model tools are `bash`, `monitor`, `terminal`, `fork`, `send`, `select`, `yield`, `task_usage`, `attentiveness`, `observe`, `link`, `introspect`, `verify`, `elicit`, `elicitation_get`, `elicitation_cancel`, `consult`, `consultation_get`, `consultation_cancel`, and `ephemeral_get`. `stop`, `retire`, `budget`, `deadline`, `elicitation_answer`, `consultation_decide`, `consultation_followup`, `ephemeral_ask`, and `ephemeral_cancel` are additional host control operations, not model tools. `exit` ends a reasoning run, not the persistent process; retirement remains distinct. A task is a logical record with a purpose and artifacts, not merely a process group. `lock` is advisory, not an OS lock or a permission.

The corresponding `select` leaves use `run_completion`, `task_result`, `task_control`, `state`, `lock_release`, and `lock_available`. Their former spellings (`agent_completion`, `task_completion`, `task_execution`, `task_state`, `claim_release`, and `claim_available`) remain accepted. Other leaves are unchanged.

The names in historical transcripts, database tables, recorded links and stored result fields are not rewritten. Compatibility aliases continue to resolve prior scripts, calls and instruments; canonical names are used in new documentation and model declarations. The native Pi edition has its own [capabilities and limitations](plugin-capabilities.md), including additional native-only discovery and human interaction tools.

The [generated operation and command schemas](reference-schemas.md) enumerate the current declarations and caller availability. Compatibility aliases dispatch the same built-in operations; they are not separately advertised.
