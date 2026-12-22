import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import {
  isImageMimeType,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
  type Attachment,
} from "../core/attachments.ts";
import { uploadAttachment } from "./api.ts";
import { useAttachmentUrl } from "./attachment-url.ts";
import { readDraft, saveDraft, type Message } from "./drafts.ts";
import "./composer-attachments.css";

export function clipboardFiles(data: DataTransfer): File[] {
  const files = Array.from(data.files);
  return files.length
    ? files
    : Array.from(data.items).flatMap((item) => {
        const file = item.kind === "file" ? item.getAsFile() : null;
        return file ? [file] : [];
      });
}

function dataOf(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.readAsDataURL(file);
  });
}

function checkFiles(files: File[], attached: Attachment[]) {
  if (files.length + attached.length > MAX_ATTACHMENTS) throw new Error(`Attach up to ${MAX_ATTACHMENTS} files.`);
  if (files.some((file) => file.size > MAX_ATTACHMENT_BYTES))
    throw new Error(`Each file must be at most ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MiB.`);
  const size = [...files, ...attached].reduce((sum, file) => sum + file.size, 0);
  if (size > MAX_TOTAL_ATTACHMENT_BYTES)
    throw new Error(`Attachments must total at most ${MAX_TOTAL_ATTACHMENT_BYTES / 1024 / 1024} MiB.`);
}

type UploadStatus = { uploading: boolean; error: string };
const idle: UploadStatus = { uploading: false, error: "" };
const statuses = new Map<string, UploadStatus>();
const listeners = new Set<() => void>();
const writers = new Map<string, (fn: (m: Message) => Message) => void>();
const statusOf = (context: string) => statuses.get(context) ?? idle;
function setStatus(context: string, status: UploadStatus) {
  if (!status.uploading && !status.error) statuses.delete(context);
  else statuses.set(context, status);
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function append(context: string, attachment: Attachment) {
  const add = (m: Message) => ({ ...m, attachments: [...m.attachments, attachment] });
  const write = writers.get(context);
  if (write) write(add);
  else saveDraft(context, add(readDraft(context)));
}

// The upload belongs to its original draft, even when the composer unmounts on a terminal page.
async function upload(context: string, files: File[], attached: Attachment[]) {
  if (!files.length || statusOf(context).uploading) return false;
  setStatus(context, { uploading: true, error: "" });
  try {
    checkFiles(files, attached);
    for (const file of files) {
      const attachment = await uploadAttachment(file.name, file.type || "application/octet-stream", await dataOf(file));
      append(context, attachment);
    }
    setStatus(context, idle);
    return true;
  } catch (error) {
    setStatus(context, { uploading: false, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

export function addDraftFiles(context: string, files: File[]) {
  return upload(context, files, readDraft(context).attachments);
}

export function useComposerAttachments(
  context: string,
  message: Message,
  update: (fn: (m: Message) => Message) => void,
) {
  useLayoutEffect(() => {
    writers.set(context, update);
    return () => {
      writers.delete(context);
    };
  }, [context, update]);
  const status = useSyncExternalStore(subscribe, () => statusOf(context));
  return {
    add: (files: File[]) => upload(context, files, message.attachments),
    uploading: status.uploading,
    busy: () => statusOf(context).uploading,
    error: status.error,
    dismiss: () => setStatus(context, { ...statusOf(context), error: "" }),
  };
}

function fileSize(size: number) {
  if (size < 1024) return `${size} B`;
  const mib = size >= 1024 * 1024;
  const amount = size / (mib ? 1024 * 1024 : 1024);
  return `${amount.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${mib ? "MiB" : "KiB"}`;
}

const fileLimit = `${fileSize(MAX_ATTACHMENT_BYTES)} per file`;
const attachHelp = `Choose files, paste into the draft or drop here. Up to ${MAX_ATTACHMENTS} files, ${fileLimit}, ${fileSize(MAX_TOTAL_ATTACHMENT_BYTES)} total.`;

function AttachmentReview({ file, url, close }: { file: Attachment; url: string | undefined; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();
  useLayoutEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="attachment-review"
      aria-labelledby={title}
      aria-describedby={description}
      onClose={close}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      onDragOver={(event) => {
        event.stopPropagation();
        event.preventDefault();
        event.dataTransfer.dropEffect = "none";
      }}
      onDrop={(event) => {
        event.stopPropagation();
        event.preventDefault();
      }}
    >
      <header>
        <div>
          <h2 id={title} dir="auto">
            {file.name}
          </h2>
          <p id={description}>
            {file.mimeType} · {exactSize(file.size)}
          </p>
        </div>
        <button type="button" className="btn" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </header>
      {url && <img src={url} alt={file.name} draggable={false} />}
    </dialog>
  );
}

function exactSize(size: number) {
  return `${size.toLocaleString()} ${size === 1 ? "byte" : "bytes"}`;
}

function AttachmentChip({ file, remove }: { file: Attachment; remove: () => void }) {
  const url = useAttachmentUrl(isImageMimeType(file.mimeType) ? file.id : undefined);
  const [reviewing, review] = useState(false);
  const suffix = /\.[a-z0-9]{1,10}$/i.exec(file.name)?.[0] ?? "";
  return (
    <li className="composer-attachment">
      <button
        type="button"
        className="attachment-inspect"
        aria-haspopup="dialog"
        title={`${file.name} · ${exactSize(file.size)}`}
        onClick={() => review(true)}
      >
        {url ? (
          <img src={url} alt="" />
        ) : (
          <svg
            aria-hidden="true"
            width="22"
            height="22"
            viewBox="0 0 22 22"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path d="M4 2.5h14v17H4zM7 7h8M7 11h8M7 15h5" />
          </svg>
        )}
        <span className="attachment-copy">
          <bdi className="attachment-name">
            <span>{file.name.slice(0, file.name.length - suffix.length)}</span>
            {suffix}
          </bdi>
          <span className="attachment-info">
            {fileSize(file.size)} · {url ? "Preview" : "Details"}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="remove"
        aria-label={`Remove ${file.name}`}
        title="Remove from draft"
        onClick={(event) => {
          // Keep keyboard focus in the tray, off destructive controls and the send-on-Enter field.
          if (event.detail === 0) {
            const item = event.currentTarget.closest("li");
            const adjacent = item?.nextElementSibling ?? item?.previousElementSibling;
            (
              adjacent?.querySelector<HTMLButtonElement>(".attachment-inspect") ??
              event.currentTarget.form?.querySelector<HTMLButtonElement>(".attachment-picker")
            )?.focus();
          }
          remove();
        }}
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.5">
          <path d="m4 4 8 8m0-8-8 8" />
        </svg>
      </button>
      {reviewing && <AttachmentReview file={file} url={url} close={() => review(false)} />}
    </li>
  );
}

export function ComposerAttachments({
  files,
  remove,
  uploading,
  error,
  dismiss,
}: {
  files: Attachment[];
  remove: (id: string) => void;
  uploading: boolean;
  error: string;
  dismiss: () => void;
}) {
  if (!files.length && !uploading && !error) return null;
  return (
    <div className="composer-attachments">
      {files.length > 0 && (
        <>
          <div className="attachment-budget" aria-live="polite" aria-atomic="true">
            <strong>
              {files.length} of {MAX_ATTACHMENTS} files
            </strong>
            <span>
              {fileSize(files.reduce((total, file) => total + file.size, 0))} of {fileSize(MAX_TOTAL_ATTACHMENT_BYTES)}
            </span>
            <span>{fileLimit}</span>
          </div>
          <ul aria-label="Attachments">
            {files.map((file) => (
              <AttachmentChip key={file.id} file={file} remove={() => remove(file.id)} />
            ))}
          </ul>
        </>
      )}
      {uploading && <p role="status">Adding attachments…</p>}
      {error && (
        <p role="alert">
          {error}{" "}
          <button type="button" className="link" onClick={dismiss}>
            Dismiss
          </button>
        </p>
      )}
    </div>
  );
}

export function AttachmentButton({
  disabled,
  add,
  input,
}: {
  disabled: boolean;
  add: (files: File[]) => void;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        type="file"
        name="attachments"
        hidden
        multiple
        ref={picker}
        disabled={disabled}
        onChange={(event) => {
          add(Array.from(event.target.files ?? []));
          event.target.value = "";
          input.current?.focus({ preventScroll: true });
        }}
      />
      <button
        type="button"
        className="composer-attach attachment-picker"
        aria-label="Add attachments"
        aria-description={attachHelp}
        title={`Add attachments · ${attachHelp}`}
        disabled={disabled}
        onClick={() => picker.current?.click()}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        >
          <path d="M17.5 9.5 10 17a4.95 4.95 0 0 1-7-7l7-7a3.18 3.18 0 1 1 4.5 4.5l-7 7a1.41 1.41 0 0 1-2-2L12 6" />
        </svg>
        <span className="composer-tool-label">Attach</span>
      </button>
    </>
  );
}
