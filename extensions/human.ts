import { Type } from "typebox";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Group } from "./peers.ts";
import { profileProblem } from "./profile.ts";
import { queryRecords, type NativeQuery } from "./records.ts";
import { listTasks, readTask } from "./tasks.ts";

export type Current = () => { group: Group; name: string } | undefined;
type Scalar = string | number | boolean | null;
type RecordSource = Exclude<NativeQuery["source"], "trajectories" | "tasks">;
type ReviewSource = RecordSource | "tasks";

const OBJECT = { additionalProperties: false } as const;
const RECORD_SOURCES: RecordSource[] = ["entries", "messages", "links", "peers", "schema"];
const REVIEW_SOURCES: ReviewSource[] = ["tasks", ...RECORD_SOURCES];
const WIDGET = "apple-pi.review";
const interactive = (ctx: ExtensionContext) => ctx.hasUI && (ctx.mode === "tui" || ctx.mode === "rpc");
const result = (text: string, details: Record<string, unknown>) => ({
  content: [{ type: "text" as const, text }],
  details,
});
const oneLine = (value: unknown, length = 100) => {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
};

function reviewQuery(source: RecordSource): NativeQuery {
  if (source === "entries") return { source, order_by: "seq", descending: true, limit: 50 };
  if (source === "messages") return { source, order_by: "created_at", descending: true, limit: 50 };
  if (source === "links") return { source, order_by: "id", descending: true, limit: 50 };
  return { source, limit: 100 };
}

function reviewLabel(source: RecordSource, columns: string[], row: Scalar[], index: number): string {
  const value = Object.fromEntries(columns.map((column, i) => [column, row[i]]));
  const summary =
    source === "entries"
      ? `${value["trajectory"]} · ${value["seq"]} · ${value["type"]}${value["role"] ? `/${value["role"]}` : ""} · ${oneLine(value["text"], 60)}`
      : source === "messages"
        ? `${value["sender"]} → ${value["recipient"]} · ${oneLine(value["body"], 70)}`
        : source === "links"
          ? `link:${value["id"]} · ${value["author"]} · ${oneLine(value["from_ref"], 35)} ${value["relation"]} ${oneLine(value["to_ref"], 35)}`
          : source === "peers"
            ? `${value["name"]} · ${value["state"]} · ${oneLine(value["session_file"], 70)}`
            : `${value["source"]} · ${value["column"]} · ${value["type"]}`;
  return `${index + 1}. ${summary}`;
}

function reviewDetails(source: RecordSource, columns: string[], row: Scalar[]): string[] {
  const value = Object.fromEntries(columns.map((column, i) => [column, row[i]]));
  if (source === "entries" && typeof value["entry"] === "string") {
    try {
      return [
        `Entry ${value["trajectory"]}/${value["id"]}`,
        ...JSON.stringify(JSON.parse(value["entry"]), null, 2).split("\n"),
      ];
    } catch {
      /* the generic column view below retains the malformed source text */
    }
  }
  if (source === "messages")
    return [
      `Message ${value["id"]} · ${value["sender"]} → ${value["recipient"]} · ${value["created_at"]}`,
      `Native entry: ${value["entry_id"]}`,
      "",
      String(value["body"] ?? ""),
    ];
  return Object.entries(value).map(
    ([column, cell]) => `${column}: ${typeof cell === "string" ? cell : JSON.stringify(cell)}`,
  );
}

function showReview(ctx: ExtensionCommandContext, title: string, lines: string[]): void {
  // A widget is deliberately bounded; native files remain the complete records.
  const omitted = Math.max(0, lines.length - 120);
  ctx.ui.setWidget(
    WIDGET,
    [
      `Apple Pi review · ${title}`,
      ...lines.slice(0, 120),
      ...(omitted ? [`… ${omitted} more lines; inspect the native file for the complete record.`] : []),
      "",
      "/ap-review clear to close",
    ],
    { placement: "aboveEditor" },
  );
}

async function reviewTasks(ctx: ExtensionCommandContext, group: Group, id?: number): Promise<void> {
  const tasks = listTasks(group);
  if (!tasks.length) return ctx.ui.notify("No tasks in this group.", "info");
  let selected = id === undefined ? undefined : tasks.find((task) => task.id === id);
  if (id !== undefined && !selected) return ctx.ui.notify(`No task ${id} in this group.`, "warning");
  return (async () => {
    if (!selected) {
      const options = tasks.map((task) => `task:${task.id} · ${task.status} · ${oneLine(task.title, 80)}`);
      const answer = await ctx.ui.select(`Inspect tasks (${tasks.length})`, options);
      if (answer === undefined) return;
      selected = tasks[options.indexOf(answer)];
    }
    if (!selected) return;
    const task = readTask(group, selected.id);
    const active = task.current_participants.map((p) => p.name);
    showReview(ctx, `task:${task.id}`, [
      `${task.title} · ${task.status}`,
      `Directory: ${task.dir}`,
      `Description: ${task.file}${task.description === null ? " (missing)" : ""}`,
      `Created by: ${task.created_by} · ${task.created_at}`,
      `Updated: ${task.updated_at}`,
      `Parent: ${task.parent_id === null ? "none" : `task:${task.parent_id}`}`,
      `Participants: ${active.length ? active.join(", ") : "none"}`,
      `Focused: ${task.focused.length ? task.focused.join(", ") : "none"}`,
      `Outcome: ${task.outcome ?? "none"}`,
      "",
      ...(task.description ?? "").split("\n"),
    ]);
  })();
}

function invalidReviewArgs(word: string, idText: string | undefined, args: string): boolean {
  return !!(
    (word && !REVIEW_SOURCES.includes(word as ReviewSource)) ||
    (idText !== undefined && word !== "tasks") ||
    args.trim().split(/\s+/).length > 2
  );
}
async function chooseReviewSource(ctx: ExtensionCommandContext): Promise<ReviewSource | undefined> {
  const selected = await ctx.ui.select(
    "Review native Apple Pi tasks and records",
    REVIEW_SOURCES.map((name) => name.charAt(0).toUpperCase() + name.slice(1)),
  );
  return selected?.toLowerCase() as ReviewSource | undefined;
}
async function reviewSource(
  ctx: ExtensionCommandContext,
  group: Group,
  word: string,
  idText: string | undefined,
): Promise<void> {
  const source = word ? (word as ReviewSource) : await chooseReviewSource(ctx);
  if (source === undefined) return;
  if (source === "tasks") {
    const id = idText === undefined ? undefined : Number(idText);
    if (id !== undefined && (!Number.isSafeInteger(id) || id < 1))
      return ctx.ui.notify("Task ID must be a positive integer.", "warning");
    await reviewTasks(ctx, group, id);
    return;
  }
  await reviewRecords(ctx, group, source);
}
async function reviewRecords(ctx: ExtensionCommandContext, group: Group, source: RecordSource): Promise<void> {
  const result = queryRecords(group, reviewQuery(source));
  if (!result.rows.length) return ctx.ui.notify(`No ${source} records in this group.`, "info");
  if (source === "schema") {
    showReview(
      ctx,
      "schema",
      result.rows.map((row) => `${row[0]}.${row[1]}: ${row[2]}`),
    );
    return;
  }
  const options = result.rows.map((row, index) => reviewLabel(source, result.columns, row, index));
  const selected = await ctx.ui.select(`Inspect ${source} (${result.rows.length} shown)`, options);
  if (selected === undefined) return;
  const row = result.rows[options.indexOf(selected)];
  if (!row) return;
  showReview(ctx, source, reviewDetails(source, result.columns, row));
}

/**
 * Human-only native UI and a direct foreground question tool. This module does not
 * queue work, route messages, or manufacture an answer when a dialog is dismissed.
 */
export function installHuman(pi: ExtensionAPI, current: Current): void {
  pi.registerTool({
    name: "ask_human",
    label: "Ask the human",
    description:
      "Ask the foreground human an explicit question through Pi's native dialog. With `options`, the human chooses one; otherwise they enter text. Only the foreground agent with interactive UI may ask. Cancellation returns no answer; never infer or invent one.",
    parameters: Type.Object(
      {
        question: Type.String({ minLength: 1 }),
        options: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1, uniqueItems: true })),
      },
      OBJECT,
    ),
    async execute(_id, { question, options }, _signal, _update, ctx) {
      const problem = profileProblem(pi, ctx);
      if (problem) throw Error(problem);
      const me = current();
      if (!me || me.group.closed) throw Error("No live Apple Pi group; no question was shown.");
      if (me.name !== "main")
        throw Error(
          "Only the foreground agent can ask the human; background peers must report back instead of opening UI.",
        );
      if (!interactive(ctx))
        throw Error(
          "ask_human requires Pi's dialog-capable interactive UI; no question was shown and no answer was recorded.",
        );
      const answer = options
        ? await ctx.ui.select(question, options, { blockedKind: "question" })
        : await ctx.ui.input(question, undefined, { blockedKind: "question" });
      if (answer === undefined)
        return result("The human dismissed the question; no answer was given.", { answered: false });
      return result(`Human answer:\n${answer}`, { answered: true, answer });
    },
  });

  pi.registerCommand("ap-review", {
    description:
      "Inspect native tasks and records in a small widget: /ap-review [tasks|entries|messages|links|peers|schema|clear]",
    handler: async (args, ctx) => {
      const problem = profileProblem(pi, ctx);
      if (problem) return ctx.ui.notify(problem, "warning");
      if (!interactive(ctx)) return ctx.ui.notify("/ap-review requires Pi's dialog-capable interactive UI.", "warning");
      const me = current();
      if (!me || me.group.closed) return ctx.ui.notify("No live Apple Pi group to review.", "warning");
      const [word = "", idText] = args.trim().toLowerCase().split(/\s+/);
      if (word === "clear") {
        ctx.ui.setWidget(WIDGET, undefined);
        return;
      }
      if (invalidReviewArgs(word, idText, args)) {
        return ctx.ui.notify(
          `Usage: /ap-review [${REVIEW_SOURCES.join("|")}|clear] (tasks optionally followed by an ID)`,
          "warning",
        );
      }
      try {
        await reviewSource(ctx, me.group, word, idText);
      } catch (error) {
        ctx.ui.notify(`Review failed: ${error instanceof Error ? error.message : String(error)}`, "warning");
      }
    },
  });
}
