import { useContext, useId, useLayoutEffect, useState, useRef } from "react";
import { workObject } from "../core/work-object.ts";
import { parseReference } from "../references.ts";
import { operation, taskWork, type HostState, type TaskInfo, type TaskLinks, type TaskWork } from "./api.ts";
import { WorkOrigin } from "./related-work.tsx";
import { Copy } from "./controls.tsx";
import { localOwner } from "./identity.ts";
import { isRef, RefChip } from "./ref-chip.tsx";
import { go, paths } from "./route.ts";
import { useTaskFold } from "./task-reading.ts";
import { useTaskRead } from "./task-read.ts";
import { Live, When } from "./time.tsx";
import "./task-links.css";

type Link = TaskLinks["links"][number];
// Read these exact verbs in either direction. Never infer a synonym or change an edge.
const verbs = new Map([
  ["requires", ["Requires", "Required by"]],
  ["produces", ["Produced", "Produced by"]],
  ["addresses", ["Addresses", "Addressed by"]],
  ["cites", ["Cites", "Cited by"]],
  ["routes-to", ["Routes to", "Routed here from"]],
  ["about", ["About", "About this task"]],
  ["follows-up", ["Follows up", "Followed up by"]],
  ["supersedes", ["Supersedes", "Superseded by"]],
]);
function heading(link: Link) {
  const label = verbs.get(link.relation)?.[link.outbound ? 0 : 1];
  return label ?? `${link.outbound ? "→" : "←"} ${link.relation}`;
}
function linkedObject(value: string, state: HostState | undefined) {
  return workObject(value, state?.referenceRules?.rules);
}
function Endpoint({ value, state }: { value: string; state: HostState | undefined }) {
  const task = /^task:[1-9]\d*$/.test(value) && state?.tasks.find((t) => `task:${t.id}` === value);
  if (task)
    return (
      <button className="link linked-task" data-waypoint={value} onClick={() => go(paths.task(task.id))}>
        <bdi>
          {task.title} <span>#{task.id}</span>
        </bdi>
        <span>{task.outcome ?? task.status}</span>
      </button>
    );
  if (value.startsWith("trajectory:") && !value.includes("/"))
    return (
      <button className="link" onClick={() => go(paths.trajectory(parseReference(value).key))}>
        {value.slice(11)}
      </button>
    );
  if (isRef(value) || /^(?:https?:\/\/|task:)/i.test(value) || linkedObject(value, state))
    return <RefChip value={value} />;
  return (
    <span className="link-verbatim">
      {value}
      <Copy value={value} />
    </span>
  );
}
function Relation({ rows, state }: { rows: Link[]; state: HostState | undefined }) {
  const first = rows[0]!;
  const [all, expand] = useTaskFold(`links:${first.outbound}:${first.relation}`);
  const direction = first.outbound ? "From this task" : "To this task";
  return (
    <div className="task-relation">
      <h3 title={`${direction} · ${first.relation}`} aria-label={`${direction}: ${first.relation}`}>
        {heading(first)}
      </h3>
      <div>
        {rows.slice(0, all ? rows.length : 3).map((link) => (
          <div key={link.id} data-link={link.id} className="task-edge">
            <Endpoint value={link.other} state={state} />
            <p className={link.note ? undefined : "byline-only"}>
              {link.note && <>{link.note} </>}
              <span className="edge-by" title={`link:${link.id} · ${direction} · ${link.relation}`}>
                {link.author ?? link.person_name ?? "Human"} · <When at={link.created_at} />
              </span>
            </p>
            {link.task_ref?.includes("@") && <RefChip value={link.task_ref} />}
          </div>
        ))}
        {rows.length > 3 && (
          <button className="link" aria-expanded={all} onClick={() => expand(!all)}>
            {all ? "Show fewer" : `${rows.length - 3} more`}
          </button>
        )}
      </div>
    </div>
  );
}
function Groups({ rows, state, closed }: { rows: Link[]; state: HostState | undefined; closed: boolean }) {
  const groups = Map.groupBy(rows, (link) => `${link.outbound}:${link.relation}`);
  const priority = closed
    ? ["produces", "addresses", "cites", "requires"]
    : ["requires", "addresses", "produces", "cites"];
  const ordered = new Set([...priority.map((verb) => `1:${verb}`), ...groups.keys()]);
  return [...ordered].map((key) => {
    const links = groups.get(key);
    return links && <Relation key={key} rows={links} state={state} />;
  });
}
function Mention({ item, start }: { item: TaskWork; start: (ref: string) => void }) {
  const first = item.sources[0]!;
  return (
    <div className="task-edge">
      <RefChip value={first.ref} />
      <button className="link" onClick={() => start(first.ref)}>
        Link to task
      </button>
      <p>
        <WorkOrigin source={first} name="reference" record={<RefChip value={first.source} />} /> ·{" "}
        {first.author ?? "Human"} · <When at={first.at} />{" "}
        {item.sources.length > 1 && `+${item.sources.length - 1} more`}
      </p>
    </div>
  );
}
function Mentions({
  task,
  state,
  start,
}: {
  task: number;
  state: HostState | undefined;
  start: (ref: string) => void;
}) {
  const { data, failed, retry } = useTaskRead(state, () => taskWork(task), String(task), 5000);
  const [limit, show] = useState(2);
  if (failed)
    return (
      <p role="status">
        Related references unavailable.{" "}
        <button className="link" onClick={retry}>
          Retry
        </button>
      </p>
    );
  // An explicit link already leads to the object's full history. Closure evidence is above.
  const items = data?.filter((item) => item.sources.every((s) => s.kind !== "link" && s.kind !== "completion"));
  if (!items?.length) return null;
  return (
    <div className="task-mentions">
      <h3>From messages and observations · {items.length}</h3>
      {items.slice(0, limit).map((item) => (
        <Mention key={item.object.id} item={item} start={start} />
      ))}
      {items.length > limit && (
        <button className="link" onClick={() => show(limit + 10)}>
          Show more · {items.length - limit} remaining
        </button>
      )}
    </div>
  );
}
function preview(ref: string, state: HostState | undefined) {
  if (!ref) return { valid: false, label: "…" };
  const object = linkedObject(ref, state);
  if (object) return { valid: true, label: object.id, target: object.kind === "custom" ? object.id : ref };
  try {
    parseReference(ref);
  } catch {
    return { valid: false, label: "Use a URL or a reference such as task:42." };
  }
  return { valid: true, label: state?.tasks.find((t) => `task:${t.id}` === ref)?.title ?? ref };
}
function LinkDialog({
  task,
  state,
  initial,
  close,
}: {
  task: TaskInfo;
  state: HostState | undefined;
  initial: string;
  close: (saved: boolean) => void;
}) {
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [relation, setRelation] = useState("");
  const [target, setTarget] = useState(initial);
  const [busy, save] = useState(false);
  const [error, fail] = useState("");
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const to = target.trim();
  const { valid, label, target: resolved } = preview(to, state);
  const ready = live && !busy && valid && relation.trim();
  async function submit(note: string) {
    if (!ready) return;
    save(true);
    fail("");
    try {
      const done = await operation("record", {
        from: `task:${task.id}`,
        relation: relation.trim(),
        to: resolved ?? to,
        note: note.trim() || undefined,
      });
      if (!dialog.current) return;
      if (done?.ref) close(true);
      else fail("Link not confirmed. Check the references and task links.");
    } catch {
      fail("Could not confirm the link. Check existing links before retrying.");
    } finally {
      save(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="task-link-dialog"
      aria-labelledby={id}
      onCancel={() => close(false)}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(String(new FormData(e.currentTarget).get("note")));
        }}
      >
        <h2 id={id}>
          Link from #{task.id} · {task.title}
        </h2>
        <label>
          Relationship
          <input
            required
            list={`${id}-verbs`}
            disabled={busy}
            value={relation}
            onChange={(e) => setRelation(e.target.value)}
            placeholder="Choose or write a verb"
            autoFocus
          />
        </label>
        <datalist id={`${id}-verbs`}>
          {[...verbs.keys()].map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
        <label>
          To
          <input
            required
            list={`${id}-tasks`}
            disabled={busy}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="Task, URL or reference"
          />
        </label>
        <datalist id={`${id}-tasks`}>
          {state?.tasks
            .filter((t) => t.id !== task.id)
            .map((t) => (
              <option key={t.id} value={`task:${t.id}`}>
                {t.title}
              </option>
            ))}
        </datalist>
        <p>
          #{task.id} <strong>{relation.trim() || "→"}</strong> {label}
        </p>
        <label>
          Note (optional)
          <textarea name="note" disabled={busy} rows={2} />
        </label>
        <p>This adds a permanent, shared record. It doesn’t change status or execution.</p>
        {(!live || error) && <p role="alert">{live ? error : "Reconnect to record this link."}</p>}
        <div className="row">
          <button type="button" className="btn" onClick={() => close(false)}>
            {busy ? "Dismiss" : "Cancel"}
          </button>
          <button className="btn primary" disabled={!ready}>
            Record link
          </button>
        </div>
      </form>
    </dialog>
  );
}
type Props = {
  state: HostState | undefined;
  task: TaskInfo;
  links: ReturnType<typeof useTaskRead<TaskLinks>>;
  more: () => void;
};
export function TaskLinksPanel({ state, task, links, more }: Props) {
  const [initial, start] = useState<string>();
  const { data, failed, retry } = links;
  const owner = localOwner();
  if (!owner && data?.total === 0) return null;
  return (
    <section className="task-links" aria-label="Linked work">
      <header className="task-section-head">
        <h2>Linked work</h2>
        {data && <LinkCount total={data.total} />}
        {owner && (
          <button className="link" onClick={() => start("")}>
            Add link
          </button>
        )}
      </header>
      {failed && (
        <p role="status">
          Couldn’t refresh links.{" "}
          <button className="link" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {data && <LinkRows data={data} task={task} state={state} more={more} />}
      {owner && <Mentions task={task.id} state={state} start={start} />}
      {initial !== undefined && (
        <LinkDialog
          task={task}
          state={state}
          initial={initial}
          close={(saved) => {
            start(undefined);
            if (saved) retry();
          }}
        />
      )}
    </section>
  );
}

function LinkRows({ data, task, state, more }: Omit<Props, "links"> & { data: TaskLinks }) {
  return (
    <>
      <Groups state={state} rows={data.links} closed={task.status === "closed"} />
      {data.total > data.links.length && (
        <button className="link" onClick={more}>
          {data.total - data.links.length} older links · show more
        </button>
      )}
    </>
  );
}

function LinkCount({ total }: { total: number }) {
  return total > 0 ? <span className="count">{total} direct</span> : null;
}
