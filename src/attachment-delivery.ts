import { mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { isImageMimeType } from "./core/attachments.ts";
import type { Delivery, Store } from "./store.ts";
import { deliveryContent } from "./tasks.ts";

// The attachment ID is resolved against the durable store, never interpreted as a path.
// A fresh private directory is used for each delivered file; the uploaded name remains metadata,
// so untrusted names and existing files cannot determine what the host writes or overwrites.
export function attachmentDeliveryContent(
  store: Store,
  stateDir: string,
  message: Delivery,
): string | (TextContent | ImageContent)[] {
  const text = deliveryContent(message);
  const ids = message.attachments ? (JSON.parse(message.attachments) as string[]) : [];
  if (!ids.length) return text;
  const content: (TextContent | ImageContent)[] = [{ type: "text", text }];
  for (const id of ids) {
    const attachment = store.attachment(id);
    if (!attachment) throw new Error(`Attachment ${id} is missing.`);
    const label = `Attachment ${JSON.stringify(attachment.name)} (${attachment.mimeType}, ${attachment.size} bytes, ID ${id})`;
    if (isImageMimeType(attachment.mimeType)) {
      content.push({ type: "text", text: label });
      content.push({ type: "image", mimeType: attachment.mimeType, data: attachment.bytes.toString("base64") });
    } else {
      const dir = mkdtempSync(join(resolve(stateDir), "attachment-"));
      const file = join(dir, "file");
      writeFileSync(file, attachment.bytes, { flag: "wx", mode: 0o600 });
      content.push({
        type: "text",
        text: `${label}\nLocal file: ${JSON.stringify(file)}\nIf this path is missing, retrieve the original bytes via GET $APPLE_PI_URL/api/attachments/${id} with Authorization: Bearer $APPLE_PI_TOKEN.`,
      });
    }
  }
  return content;
}
