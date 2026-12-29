import {
  previewTtlMs,
  previewByteLimit,
  previewDataLimit,
  previewMaxWidth,
  previewMaxHeight,
  previewPrefix,
  type AppPreview,
} from "../core/app-preview.ts";
import type { Host } from "../host.ts";
import { refuse } from "../server-http.ts";
import { historyDb } from "./history.ts";

export const maxPreviewBody = previewDataLimit + 4096;

// The frame is either a VP8 keyframe or a lossless VP8L bitstream.
function frameSize(take: (tag: string) => Buffer | undefined) {
  const lossy = take("VP8 ");
  if (lossy) {
    if (lossy.length <= 10 || lossy.readUIntBE(3, 3) !== 0x9d012a) return;
    return { width: lossy.readUInt16LE(6) & 0x3fff, height: lossy.readUInt16LE(8) & 0x3fff };
  }
  const lossless = take("VP8L");
  if (lossless && lossless.length > 5 && lossless[0] === 0x2f) {
    const bits = lossless.readUInt32LE(1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

// Accept only the still-image layout produced by canvas encoders. Check the
// frame itself as well as the optional extended WebP canvas dimensions.
function validFrame(bytes: Buffer) {
  let offset = 12;
  function take(tag: string) {
    if (offset + 8 > bytes.length || bytes.toString("latin1", offset, offset + 4) !== tag) return;
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + (size & 1);
    return bytes.subarray(start, start + size);
  }
  const canvas = take("VP8X");
  if (canvas) {
    if (canvas.length !== 10 || canvas[0]! & 2) return false; // animation
    take("ICCP");
    take("ALPH");
  }
  const size = frameSize(take);
  if (!size || offset !== bytes.length) return false;
  if (canvas && (canvas.readUIntLE(4, 3) + 1 !== size.width || canvas.readUIntLE(7, 3) + 1 !== size.height))
    return false;
  return withinBounds(size.width, size.height);
}

function withinBounds(width: number, height: number) {
  return width > 0 && height > 0 && width <= previewMaxWidth && height <= previewMaxHeight;
}

function webp(image: unknown) {
  if (typeof image !== "string" || !image.startsWith(previewPrefix)) return refuse(400, "Expected a WebP preview.");
  const bytes = Buffer.from(image.slice(previewPrefix.length), "base64");
  if (bytes.length > previewByteLimit) return refuse(413, "Preview too large.");
  if (
    bytes.length < 30 ||
    bytes.toString("latin1", 0, 4) !== "RIFF" ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString("latin1", 8, 12) !== "WEBP" ||
    !validFrame(bytes) ||
    previewPrefix + bytes.toString("base64") !== image
  )
    return refuse(400, "Invalid WebP preview.");
  return bytes;
}

export function appPreviews(
  host: Host,
  person: string,
  path: string | null,
  input?: Omit<AppPreview, "at">,
): AppPreview[] {
  const views = host.views();
  const current = (item: Pick<AppPreview, "path" | "trajectory" | "revision">) =>
    views.some((v) => v.path === item.path && v.trajectory === item.trajectory && v.revision === item.revision);
  const db = historyDb(host);
  const now = Date.now();
  if (input !== undefined) {
    if (!input || !current(input)) return refuse(409, "App changed before preview capture.");
    const { path, trajectory, revision, image } = input;
    // First capture wins until expiry, even when two panes submit concurrently.
    db.prepare(`INSERT OR REPLACE INTO previews(person,path,trajectory,revision,at,image)
      SELECT :person,:path,:trajectory,:revision,:now,:image WHERE NOT EXISTS (
        SELECT 1 FROM previews WHERE person=:person AND path=:path AND trajectory=:trajectory
          AND revision=:revision AND at > :cutoff AND at <= :now
      )`).run({ person, path, trajectory, revision, now, image: webp(image), cutoff: now - previewTtlMs });
    return [];
  }
  const rows = db
    .prepare(`SELECT path,trajectory,revision,at,image FROM previews
    WHERE person=? AND (? IS NULL OR path=?) ORDER BY rowid DESC`)
    .all(person, path, path) as (Omit<AppPreview, "image"> & { image: Uint8Array })[];
  return rows.flatMap(({ image, ...item }) => {
    if (current(item)) return [{ ...item, image: previewPrefix + Buffer.from(image).toString("base64") }];
    db.prepare("DELETE FROM previews WHERE person=? AND path=?").run(person, item.path);
    return [];
  });
}
