import type { TeamAction, TeamMessage, TeamTask } from "../core/team.ts";
import { go, paths } from "./route.ts";
import { useTeamDraft, type Submit } from "./team-actions.ts";

export type Compose =
  | { kind: "task" }
  | { kind: "start"; host: string }
  | { kind: "send"; to?: string }
  | { kind: "reply"; message: TeamMessage };

type Props = {
  scope: string;
  mode: Compose;
  task: TeamTask | undefined;
  choose: (mode: Compose, retainSelect?: boolean) => void;
  names: Map<string, string>;
  submit: Submit;
};
type Fields = Record<string, string>;
type Draft = ReturnType<typeof useTeamDraft>;
const broadcast = "broadcast";

function route(mode: Compose, fields: Fields, task: TeamTask | undefined) {
  if (mode.kind === "reply") return { answers: mode.message.id };
  const target = mode.kind === "send" ? mode.to : undefined;
  return {
    ...(task && { task: task.id }),
    ...(target === broadcast ? { broadcast: true } : target && { to: [target] }),
    ...(fields.request && target && { request: target }),
  };
}
function action(mode: Compose, fields: Fields, task: TeamTask | undefined): TeamAction {
  const { title, name, cwd, message = "", refs, filename, content } = fields;
  if (mode.kind === "task") return { kind: "task", title: title!, body: message };
  if (mode.kind === "start") return { kind: "start", host: mode.host, cwd: cwd!, message, ...(name && { name }) };
  return {
    kind: "send",
    message,
    ...route(mode, fields, task),
    ...(refs?.trim() && {
      refs: refs
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    }),
    ...(filename && { artifact: { name: filename, text: content! } }),
  };
}

function EvidenceFields({ draft }: { draft: Draft }) {
  const { fields, field } = draft;
  return (
    <details className="team-extra" open={Boolean(fields.filename || fields.content || fields.refs) || undefined}>
      <summary>References & published text</summary>
      <label>
        References · one per line
        <textarea {...field("refs")} rows={2} placeholder="hostId:message:7" />
      </label>
      <p className="team-note">References identify records on their original host. No files are copied.</p>
      <label>
        Artifact name
        <input {...field("filename")} maxLength={255} required={!!fields.content} placeholder="findings.txt" />
      </label>
      <label>
        Publish text · up to 64 KiB
        <textarea {...field("content")} rows={3} required={!!fields.filename} maxLength={65536} />
      </label>
    </details>
  );
}

function Address({
  mode,
  names,
  choose,
  task,
  draft,
}: Pick<Props, "mode" | "names" | "choose" | "task"> & { draft: Draft }) {
  if (mode.kind === "reply")
    return (
      <p>
        Answering {mode.message.from.name} ({mode.message.from.address}) · {mode.message.id}
        <br />
        {mode.message.message}
      </p>
    );
  if (mode.kind !== "send") return null;
  const target = mode.to ?? "";
  const direct = !["", broadcast].includes(target);
  return (
    <>
      <div className="team-line">
        <select
          aria-label="Recipient"
          value={target}
          required={!task}
          onChange={(e) => {
            choose(e.target.value ? { kind: "send", to: e.target.value } : { kind: "send" }, true);
          }}
        >
          <option value="">{task ? "Task only · no notifications" : "Choose a person or agent…"}</option>
          {task && <option value={broadcast}>Broadcast to task members</option>}
          {direct && !names.has(target) && <option value={target}>Unavailable · {target}</option>}
          {Array.from(names, ([address, name]) => (
            <option key={address} value={address}>
              {name}
            </option>
          ))}
        </select>
        {direct && (
          <label>
            <input
              type="checkbox"
              checked={!!draft.fields.request}
              onChange={(e) => draft.set("request", e.target.checked ? "yes" : "")}
            />{" "}
            Request an answer
          </label>
        )}
      </div>
      {direct && <p className="team-note">To {target}</p>}
    </>
  );
}

function Creation({ mode, draft }: { mode: Compose; draft: Draft }) {
  if (mode.kind === "task")
    return (
      <label>
        Shared task title
        <input required maxLength={200} {...draft.field("title")} />
      </label>
    );
  if (mode.kind !== "start") return null;
  return (
    <>
      <h2>New agent on {mode.host}</h2>
      <p className="team-note">
        Starts a fresh agent under that host’s account. No local history or credentials are transferred.
      </p>
      <label>
        Directory on {mode.host}
        <input required {...draft.field("cwd")} placeholder="Absolute path on target host" />
      </label>
      <label>
        Agent name (optional)
        <input {...draft.field("name")} maxLength={64} />
      </label>
    </>
  );
}

function buttonLabel(mode: Compose, fields: Fields) {
  switch (mode.kind) {
    case "task":
      return "Create shared task";
    case "start":
      return "Start agent";
    case "reply":
      return "Send answer";
    case "send":
      return fields.request ? "Send request" : "Send";
  }
}
export function TeamForm({ scope, mode, choose, task, names, submit }: Props) {
  const draft = useTeamDraft(scope, submit);
  const writing = mode.kind === "send" || mode.kind === "reply";
  return (
    <form
      className="team-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const result = await draft.send(action(mode, draft.fields, task));
        if (!result || !form.isConnected) return;
        if (mode.kind === "task") go(paths.team(result.id));
        else if (mode.kind === "start" && task) go(paths.team());
        else if (mode.kind !== "send") choose({ kind: "send" });
      }}
    >
      <Creation mode={mode} draft={draft} />
      <Address mode={mode} names={names} choose={choose} task={task} draft={draft} />
      <textarea
        aria-label={mode.kind === "task" ? "Task description" : "Team message"}
        placeholder={mode.kind === "task" ? "Description (optional)" : "Write a message…"}
        rows={3}
        maxLength={16384}
        required={mode.kind !== "task"}
        {...draft.field("message")}
      />
      {writing && <EvidenceFields draft={draft} />}
      <div className="team-line">
        <button className="btn primary">{buttonLabel(mode, draft.fields)}</button>
        {mode.kind !== "send" && (
          <button type="button" className="btn" onClick={() => choose({ kind: "send" })}>
            Cancel
          </button>
        )}
        <span className="team-note">Shared with the whole team</span>
      </div>
    </form>
  );
}
