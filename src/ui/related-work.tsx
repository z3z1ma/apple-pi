import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { workObject, type WorkObject } from "../core/work-object.ts";
import { relatedWork, type TaskWork, type WorkSource } from "./api.ts";
import { localOwner } from "./identity.ts";
import { Copy } from "./controls.tsx";
import { gitCommitPath } from "./git-path.ts";
import { AddressText, RefFace } from "./ref-face.tsx";
import { openSplit, paths } from "./route.ts";
import { useTaskRead } from "./task-read.ts";
import { fullTime } from "./time.tsx";
import { useViewRoot } from "./view-root.ts";
import { Workspace } from "./views/host.tsx";
import "./related-work.css";

const names = {
  repository: "Repository",
  build: "Build",
  discussion: "Discussion",
  release: "Release",
  code: "File",
  security: "Advisory",
  project: "Project",
  package: "Package",
  document: "Document",
  design: "Design",
  incident: "Incident",
  pull: "PR",
  issue: "Issue",
  jira: "Jira",
  slack: "Slack",
  confluence: "Confluence",
  commit: "Commit",
};
function kindName(object: WorkObject) {
  return object.name ?? (object.kind === "custom" ? "Reference" : names[object.kind]);
}
function workContext(object: WorkObject) {
  if (object.kind === "custom") return `${kindName(object)} · ${new URL(object.id).hostname}`;
  if (object.name) return object.name;
  const site =
    object.url && !object.url.startsWith("https://github.com/") ? new URL(object.id).hostname.split(".")[0] : null;
  return `${kindName(object)}${site ? " " + site + " ·" : ""}`;
}
export function workLabel(object: WorkObject) {
  const context = workContext(object);
  return object.kind === "custom" ? `${object.label} · ${context}` : `${context} ${object.label}`;
}
function WorkFace({ value, object }: { value: string; object: WorkObject }) {
  const detail = <span className="work-context">{workContext(object)}</span>;
  const { label } = object;
  const id = <bdi>{label.length > 64 ? `${label.slice(0, 30)}…${label.slice(-30)}` : label}</bdi>;
  return (
    <RefFace value={value} work={object.kind}>
      {object.kind === "custom" ? (
        <>
          {id} · {detail}
        </>
      ) : (
        <>
          {detail} {id}
        </>
      )}
    </RefFace>
  );
}

function Destination({ object, children, close }: { object: WorkObject; children: ReactNode; close?: () => void }) {
  const root = useViewRoot();
  if (object.url)
    return (
      <a className="external-ref" href={object.url} title={object.url} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  return (
    <button
      type="button"
      title={`Open ${object.id} in Git · ${root}`}
      onClick={() => {
        close?.();
        openSplit(gitCommitPath(object.id.slice(4), root));
      }}
    >
      {children}
    </button>
  );
}

// The destination stays a native link. The adjacent control asks Apple Pi, not the provider.
export function WorkChip({ value, object }: { value: string; object: WorkObject }) {
  return (
    <span
      className="ref work-ref"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <Destination object={object}>
        <WorkFace value={value} object={object} />
      </Destination>
      <Inspector key={object.id} value={value} object={object} compact />
    </span>
  );
}

export function RelatedWork({ value }: { value: string }) {
  const object = workObject(value, useContext(Workspace).state?.referenceRules?.rules);
  return object && <Inspector key={`${object.id}:${value}`} value={value} object={object} />;
}

function Inspector({ value, object, compact }: { value: string; object: WorkObject; compact?: boolean }) {
  const [shown, setShown] = useState(false);
  const label = `Linked work for ${workLabel(object)}`;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={label}
        title={`${label} · Copy or attach`}
        className={compact ? "work-more" : "btn small"}
        onClick={() => setShown(true)}
      >
        {compact ? (
          <svg
            aria-hidden="true"
            width="15"
            height="15"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <circle cx="10" cy="10" r="8" />
            <path d="M9 9h1v5m-1.5 0h3M10 6v.3" />
          </svg>
        ) : (
          "Linked work"
        )}
      </button>
      {shown && createPortal(<WorkDialog object={object} value={value} close={() => setShown(false)} />, document.body)}
    </>
  );
}

type Dismiss = { close: () => void };
function WorkDialog({ value, object, close }: { value: string; object: WorkObject } & Dismiss) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { pick, focusComposer } = useContext(Workspace);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function attach(ref: string) {
    if (!pick(ref)) return setFailed(true);
    dialog.current?.close();
    close();
    focusComposer?.();
  }
  const label = workLabel(object);
  const target = object.url ?? object.id;
  return (
    <dialog
      className="work-dialog"
      ref={dialog}
      onCancel={close}
      aria-label={`Linked work for ${label}`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <h2 className="ref-heading">
          <WorkFace value={value} object={object} />
        </h2>
        <button type="button" className="btn small" onClick={close}>
          Close
        </button>
      </header>
      <div className="work-body">
        <div className="work-addresses">
          {target !== object.id && (
            <Address label="Cited location" value={target} object={object} attach={attach} close={close} />
          )}
          <Address
            label="Canonical reference"
            value={object.id}
            object={{ ...object, url: object.url && object.id }}
            attach={attach}
            close={close}
          />
          {value !== target && (
            <details>
              <summary>Original reference · normalized for opening</summary>
              <code>{value}</code>
            </details>
          )}
        </div>
        {failed && <p role="alert">Couldn’t attach to the draft. Try again or copy the reference.</p>}
        {localOwner() ? (
          <LinkedTasks id={object.id} close={close} />
        ) : (
          <p>Only a local host owner can inspect linked tasks.</p>
        )}
      </div>
    </dialog>
  );
}

function Address({
  label,
  value,
  object,
  attach,
  close,
}: { label: string; value: string; object: WorkObject; attach: (ref: string) => void } & Dismiss) {
  return (
    <div className="work-address">
      <div>
        <span>{label}</span>
        <Copy value={value} label={`Copy ${label.toLowerCase()}`} />
        <button
          type="button"
          className="link"
          aria-label={`Attach ${label.toLowerCase()} to draft`}
          onClick={() => attach(value)}
        >
          Attach
        </button>
      </div>
      <Destination object={object} close={close}>
        <bdi>
          {value.startsWith(object.id) ? (
            <>
              <AddressText value={object.id} />
              <wbr />
              <strong>{value.slice(object.id.length)}</strong>
            </>
          ) : (
            value
          )}
        </bdi>
      </Destination>
    </div>
  );
}

function LinkedTasks({ id, close }: { id: string } & Dismiss) {
  const { data, failed, retry } = useTaskRead(undefined, () => relatedWork(id), id, 0);
  if (failed)
    return (
      <p role="alert">
        Couldn’t load linked tasks.{" "}
        <button type="button" className="link" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (!data) return <p role="status">Finding linked tasks…</p>;
  if (!data.length) return <p role="status">No task links or recorded citations here.</p>;
  return (
    <section>
      <h3>
        Linked tasks <span>{data.length}</span>
      </h3>
      {data.map((row) => (
        <TaskSources row={row} close={close} key={row.task} />
      ))}
    </section>
  );
}

function TaskSources({ row, close }: { row: TaskWork } & Dismiss) {
  const [limit, setLimit] = useState(3);
  return (
    <article>
      <button
        type="button"
        className="link"
        onClick={() => {
          close();
          openSplit(paths.task(row.task));
        }}
      >
        {row.title} <span>#{row.task}</span>
      </button>
      {row.sources.slice(0, limit).map((source, i) => (
        <Source source={source} name={kindName(row.object)} key={i} close={close} />
      ))}
      {row.sources.length > limit && (
        <button type="button" className="link" onClick={() => setLimit(limit + 20)}>
          Show more · {row.sources.length - limit} remaining
        </button>
      )}
    </article>
  );
}

function SourceLocation({ value }: { value: string }) {
  const object = workObject(value, useContext(Workspace).state?.referenceRules?.rules);
  if (!object?.url || object.url === object.id) return null;
  return <Destination object={object}>{object.url.slice(object.id.length)} ↗</Destination>;
}

export function WorkOrigin({ source, name, record }: { source: WorkSource; name: string; record: ReactNode }) {
  const { kind, inbound, relation } = source;
  if (kind !== "link" && kind !== "message-link")
    return (
      <>
        {source.focused ? "During task · " : "Cited in "}
        {record}
      </>
    );
  const endpoint = kind === "message-link" ? record : "Task";
  return (
    <>
      {inbound ? name : endpoint} → <bdi>{relation}</bdi> → {inbound ? endpoint : name}
    </>
  );
}

function Source({ source, name, close }: { source: WorkSource; name: string } & Dismiss) {
  const { open } = useContext(Workspace);
  const { kind, source: ref, author, at, note, taskRef } = source;
  const pin = /^task:\d+@\d+/i.exec(taskRef)?.[0].toLowerCase();
  function record(value: string) {
    return (
      <button
        type="button"
        className="link"
        onClick={() => {
          close();
          open(value);
        }}
      >
        {value}
      </button>
    );
  }

  return (
    <div className="work-source">
      <div>
        <WorkOrigin source={source} name={name} record={record(ref)} />{" "}
        {(kind === "link" || source.linkRef) && <code>{source.linkRef ?? ref}</code>}
        {pin && pin !== ref && <> · {record(pin)}</>}
      </div>
      {note && <p>{note}</p>}
      <div className="work-by">
        {author ?? "Human"} ·{" "}
        <time dateTime={at} title={fullTime(at)}>
          {new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
        </time>
        <SourceLocation value={source.ref} />
      </div>
    </div>
  );
}
