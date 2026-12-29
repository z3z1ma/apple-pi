import type { ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { isImageMimeType, MAX_ATTACHMENT_BYTES, type Attachment } from "./core/attachments.ts";

export interface AttachmentInput {
  name: string;
  mimeType: string;
  data: string;
}

function matchesImage(bytes: Buffer, mimeType: string): boolean {
  if (mimeType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === "image/jpeg") return bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (mimeType === "image/gif") return ["GIF87a", "GIF89a"].includes(bytes.toString("latin1", 0, 6));
  return (
    bytes.length >= 16 &&
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP" &&
    ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("latin1", 12, 16))
  );
}

function validateAttachmentMetadata(input: AttachmentInput) {
  if (
    !input ||
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 255 ||
    /[/\\\p{Cc}]/u.test(input.name)
  )
    throw new Error("Invalid attachment filename.");
  if (typeof input.mimeType !== "string" || input.mimeType.length > 127 || !/^[\w.+-]+\/[\w.+-]+$/.test(input.mimeType))
    throw new Error("Invalid attachment MIME type.");
}

export function decodeAttachment(input: AttachmentInput): Attachment & { bytes: Buffer } {
  validateAttachmentMetadata(input);
  if (typeof input.data !== "string" || input.data.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4)
    throw new Error("Attachment exceeds 10 MiB or has invalid base64 data.");
  const bytes = Buffer.from(input.data, "base64");
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error("Attachment exceeds 10 MiB.");
  if (bytes.toString("base64") !== input.data) throw new Error("Invalid attachment base64 data.");
  const mimeType = input.mimeType.toLowerCase();
  if (isImageMimeType(mimeType) && !matchesImage(bytes, mimeType))
    throw new Error("Attachment does not match its image MIME type.");
  return { id: randomUUID(), name: input.name, mimeType, size: bytes.length, bytes };
}

// RFC 5987 filename parameter with a conservative fallback for older clients.
function attachmentDisposition(name: string, inline: boolean): string {
  const fallback = name.replace(/[^\w. -]/g, "_");
  const encoded = encodeURIComponent(Buffer.from(name, "utf8").toString("utf8")).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16)}`,
  );
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function sendAttachment(response: ServerResponse, attachment: Attachment & { bytes: Buffer }) {
  const inline = isImageMimeType(attachment.mimeType);
  response.writeHead(200, {
    "content-type": inline ? attachment.mimeType : "application/octet-stream",
    "content-disposition": attachmentDisposition(attachment.name, inline),
    "content-length": attachment.size,
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
    "cache-control": "private, no-store",
  });
  response.end(attachment.bytes);
}
