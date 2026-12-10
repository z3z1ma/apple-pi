export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 8;
export const MAX_TOTAL_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export function isImageMimeType(mimeType: string): boolean {
  return ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mimeType);
}

export function validateAttachmentSelection(
  ids: string[],
  lookup: (id: string) => Attachment | undefined,
): Attachment[] {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id))
    throw new Error("Attachments must be an array of IDs.");
  if (ids.length > MAX_ATTACHMENTS) throw new Error(`At most ${MAX_ATTACHMENTS} attachments per message.`);
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate attachment IDs.");
  const attachments = ids.map((id) => {
    const attachment = lookup(id);
    if (!attachment) throw new Error(`Unknown attachment: ${id}`);
    return attachment;
  });
  if (attachments.reduce((size, attachment) => size + attachment.size, 0) > MAX_TOTAL_ATTACHMENT_BYTES)
    throw new Error("Attachments exceed 20 MiB in total.");
  return attachments;
}
