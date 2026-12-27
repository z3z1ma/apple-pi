import { sharedToolNames } from "../core/operation-names.ts";

// Name the operations, not their arguments. The full command stays in the disclosure.
const verbs: Record<string, string> = {
  status: "Inspect checkout",
  log: "Read history",
  show: "Inspect revision",
  diff: "Review changes",
  add: "Stage changes",
  commit: "Git commit",
  push: "Git push",
  fetch: "Fetch",
  switch: "Switch branch",
  checkout: "Check out",
  merge: "Merge",
  rebase: "Rebase",
  worktree: "Manage worktree",
  branch: "Git branch",
  grep: "Search repository",
  restore: "Restore files",
  "rev-parse": "Resolve revision",
};
const programs: Record<string, string> = {
  ls: "List files",
  find: "Find files",
  tree: "Explore directory",
  pwd: "Check directory",
  cat: "Read files",
  head: "Read files",
  tail: "Read tail",
  rg: "Search files",
  grep: "Search files",
  sed: "Process text",
  awk: "Process text",
  sort: "Sort",
  wc: "Count",
  cp: "Copy files",
  mv: "Move files",
  mkdir: "Create directory",
  rm: "Remove files",
  chmod: "Change permissions",
  python: "Run Python",
  python3: "Run Python",
  node: "Run Node",
  bash: "Run Bash",
  sh: "Run shell",
  zsh: "Run Zsh",
  curl: "Make request",
  sqlite3: "Run SQLite",
  cargo: "Run Cargo",
  tsc: "Check types",
  oxfmt: "Format",
  oxlint: "Lint",
  apply_patch: "Apply patch",
};
const tools: Record<string, string> = {
  send: "Send message",
  introspect: "Query workspace",
  peers: "Check agents",
  spawn: "Start agent",
  fork: "Fork conversation",
  transcript: "Read transcript",
  select: "Wait for events",
  checkpoint: "Save working context",
  observe: "Record observation",
  lock: "Manage claim",
  link: "Link evidence",
  state: "Shared state",
  runs: "Check runs",
  stats: "Read usage",
  task: "Manage task",
  task_control: "Task execution",
  deadline: "Change deadline",
  delivery: "Manage delivery",
  delivery_get: "Check delivery",
  delivery_cancel: "Cancel delivery retries",
  agent_control: "Manage agents",
  stop: "Stop agents",
  retire: "Retire agents",
  record: "Record evidence",
  task_usage: "Check task cost",
  task_join: "Join task",
  task_leave: "Leave task",
  task_rename: "Rename task",
  task_status: "Change task status",
  task_results: "Read task results",
  task_draft: "Return task to draft",
  task_ready: "Mark task ready",
  task_block: "Block task",
  task_close: "Close task",
  task_create: "Create task",
  decision_update: "Update decision",
  elicit: "Contact person",
  elicitation_get: "Read decision",
  elicitation_cancel: "Cancel decision",
  exit: "Finish run",
  verify: "Verify file",
};
function label(dict: Record<string, string>, key = "") {
  return Object.hasOwn(dict, key) ? dict[key] : undefined;
}
// A shell line identifies the tool, not its payload (it may read stdin).
// The script-call record carries the exact arguments and result. Retired CLI names label historical records only.
function applePiTitle(arg?: string) {
  if (arg === "tools" || arg === "controls" || arg === "operations") return `Inspect ${arg}`;
  if (arg === "control") return "Call control";
  if (arg === "operation") return "Call operation";
  if (arg && sharedToolNames.includes(arg)) return label(tools, arg) ?? "Call tool";
  return "Run Apple Pi";
}
function namedScript(line: string, cmd: string, arg?: string, sub?: string) {
  if (cmd === "apple-pi") return applePiTitle(arg);
  if (cmd === "git") {
    const verb = line
      .trim()
      .replace(/^git\s+(?:(?:-[Cc]\s+\S+|--[\w-]+(?:=\S+)?)\s+)*/, "")
      .split(/\s+/, 1)[0];
    return label(verbs, verb) ?? "Run Git";
  }
  if (["npm", "pnpm", "yarn", "bun"].includes(cmd)) {
    const task = arg === "run" ? sub : arg;
    return (
      label(
        {
          test: "Run tests",
          build: "Build",
          check: "Check project",
          lint: "Lint",
          start: "Start project",
          quality: "Check quality",
          install: "Install dependencies",
        },
        task,
      ) ?? "Run " + cmd
    );
  }
  return null;
}
function operation(line: string) {
  const [bin, arg, sub] = line.trim().split(/\s+/, 3);
  const cmd = bin?.split("/").at(-1);
  if (!cmd || ["cd", "export", "set", "env"].includes(cmd) || cmd.includes("=")) return null;
  const script = namedScript(line, cmd, arg, sub);
  if (script) return script;
  if (["cat", "echo", "printf"].includes(cmd) && /\s>[^&]/.test(line)) return "Write file";
  return label(programs, cmd) ?? "Run command";
}
function shellSummary(command: string) {
  const source = command.trim().slice(0, 4096);
  const parts = source.split(/&&|;|\n/).slice(0, 24);
  const ops = new Set<string>();
  let partial = source.length < command.trim().length || parts.length === 24;
  for (const part of parts) {
    const verb = operation(part);
    if (verb) ops.add(verb);
    if (part.includes("<<")) {
      partial = true;
      break;
    }
    if (/[`]|\$\(/.test(part)) partial = true;
  }
  if (ops.size > 1) ops.delete("Run command");
  if (ops.size > 1) ops.delete("Run Git");
  return { ops, partial };
}
type Call = { name: string; arguments?: Record<string, unknown> };

function agentKey(action: unknown) {
  return action === "stop" || action === "retire" ? action : "agent_control";
}
function recordKey(args: Record<string, unknown>) {
  if (args.decision !== undefined) return "decision_update";
  return args.from !== undefined ? "link" : "observe";
}
function elicitKey(args: Record<string, unknown>) {
  if (args.get !== undefined) return "elicitation_get";
  return args.cancel !== undefined ? "elicitation_cancel" : "elicit";
}

// Presentation only: keep the actual tool name and arguments intact in the record.
export function actionKey({ name, arguments: args }: Call) {
  if (!args) return name;
  if (name === "task" && typeof args.action === "string") return `task_${args.action.trim().toLowerCase()}`;
  if (name === "agent_control") return agentKey(args.action);
  if (name === "delivery") return args.cancel === true ? "delivery_cancel" : "delivery_get";
  if (name === "record") return recordKey(args);
  if (name === "elicit") return elicitKey(args);
  return name;
}

export function actionTitle(call: Call) {
  const command = call.arguments?.command;
  if (typeof command !== "string") return label(tools, actionKey(call)) ?? call.name.replaceAll("_", " ");
  const { ops, partial } = shellSummary(command);
  const [one, two] = [...ops].sort((a, b) => importance(b) - importance(a));
  const tail = ops.size > 2 ? ` +${ops.size - 2}` : partial ? " …" : "";
  return (one ? (two ? `${one} · ${two}` : one) : "Run command") + tail;
}

// Describe the consequential operations first. A shell line names an intent, not a successful outcome.
function importance(label: string) {
  if (["Git commit", "Git push", "Merge", "Rebase", "Restore files", "Switch branch", "Check out"].includes(label))
    return 3;
  if (
    ["Manage worktree", "Stage changes", "Remove files", "Build", "Check quality", "Check types", "Run tests"].includes(
      label,
    )
  )
    return 2;
  if (["Write file", "Copy files", "Move files", "Format", "Lint"].includes(label)) return 1;
  return 0;
}
