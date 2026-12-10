import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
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

function AttachmentChip({ file, remove }: { file: Attachment; remove: () => void }) {
  const url = useAttachmentUrl(isImageMimeType(file.mimeType) ? file.id : undefined);
  return (
    <li className="composer-attachment" title={`${file.name} · ${file.size.toLocaleString()} bytes`}>
      {url ? (
        <img src={url} alt={file.name} />
      ) : (
        <span className="attachment-kind" aria-hidden="true">
          FILE
        </span>
      )}
      <span className="attachment-name">{file.name}</span>
      <button type="button" className="remove" aria-label={`Remove ${file.name}`} onClick={remove}>
        ×
      </button>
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
        <ul aria-label="Attachments">
          {files.map((file) => (
            <AttachmentChip key={file.id} file={file} remove={() => remove(file.id)} />
          ))}
        </ul>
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
          input.current?.focus();
        }}
      />
      <button
        type="button"
        className="composer-attach"
        aria-label="Add attachments"
        title="Add attachments"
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
          strokeWidth="1.5"
          strokeLinecap="square"
        >
          <path d="M7 12.8 13.4 6.4a2.2 2.2 0 0 1 3.1 3.1l-7.7 7.7a4.1 4.1 0 0 1-5.8-5.8l8-8a1.9 1.9 0 0 1 2.7 0" />
        </svg>
        <span className="composer-tool-label">Attach</span>
      </button>
    </>
  );
}
