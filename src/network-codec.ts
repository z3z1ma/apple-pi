import { isUtf8 } from "node:buffer";
import { promisify } from "node:util";
import { deflateRaw, inflateRaw } from "node:zlib";

// The first 16 bytes are the opaque call ID. Remaining fields are version,
// kind (high bit = more), zero-based fragment index and payload length, big endian.
export const HEADER_SIZE = 24;
const version = 2;
const moreBit = 0x80;
const recordLimit = 32 * 1024 * 1024;
const compressionLimit = 1024 * 1024;
// Wire numbers are array indices. Never renumber existing kinds.
const kinds = [
  undefined,
  "open",
  "openBytes",
  "text",
  "bytes",
  "ack",
  "cancel",
  "end",
  "error",
  "utf16",
  "deflateText",
  "deflateBytes",
] as const;
export type RecordKind = Exclude<(typeof kinds)[number], undefined>;
export type Packet = { id: string; kind: RecordKind; index: number; more: boolean; payload: Buffer };

function capacity(max: number) {
  return Number.isSafeInteger(max) ? Math.min(max, 32768) - HEADER_SIZE : 0;
}

function validControl(kind: RecordKind, fragmented: boolean, length: number) {
  if (kind === "error") return !fragmented && length <= 2048;
  if (kind === "ack" || kind === "cancel" || kind === "end") return !fragmented && length === 0;
  return true;
}

export function decode(frame: Buffer, max: number): Packet | undefined {
  const size = capacity(max);
  const length = frame.length - HEADER_SIZE;
  if (size <= 0 || length < 0 || length > size || frame[16] !== version) return;
  const tag = frame.readUInt8(17);
  const kind = kinds[tag & ~moreBit];
  const more = !!(tag & moreBit);
  const index = frame.readUInt32BE(18);
  if (!kind || frame.readUInt16BE(22) !== length || (more && length !== size)) return;
  if (!validFragment(kind, index, more, length, size)) return;
  return { id: frame.toString("hex", 0, 16), kind, more, index, payload: frame.subarray(HEADER_SIZE) };
}

function validFragment(kind: RecordKind, index: number, more: boolean, length: number, size: number) {
  if (index && !length) return false;
  const end = index * size + length;
  if (end > recordLimit || (more && end === recordLimit)) return false;
  return validControl(kind, more || index !== 0, length);
}

function encodeValue(kind: RecordKind, value: string | Buffer) {
  const encoding = kind === "utf16" ? "utf16le" : "utf8";
  const length = typeof value === "string" ? Buffer.byteLength(value, encoding) : value.length;
  if (length > recordLimit || !validControl(kind, false, length)) throw new Error("Invalid network record length.");
  return typeof value === "string" ? Buffer.from(value, encoding) : value;
}

export function* fragments(id: string, kind: RecordKind, value: string | Buffer, max: number): Generator<Buffer> {
  const size = capacity(max);
  if (size <= 0 || !/^[0-9a-f]{32}$/.test(id)) throw new Error("Invalid network frame parameters.");
  if (kind === "text" && typeof value === "string" && !value.isWellFormed()) kind = "utf16";
  const bytes = encodeValue(kind, value);
  if (!validControl(kind, bytes.length > size, bytes.length)) throw new Error("Network control frame too large.");
  const tag = kinds.indexOf(kind);
  let offset = 0;
  do {
    const length = Math.min(size, bytes.length - offset);
    const frame = Buffer.allocUnsafe(HEADER_SIZE + length);
    frame.write(id, 0, 16, "hex");
    frame[16] = version;
    frame[17] = tag | (offset + length < bytes.length ? moreBit : 0);
    frame.writeUInt32BE(offset / size, 18);
    frame.writeUInt16BE(length, 22);
    bytes.copy(frame, HEADER_SIZE, offset, offset + length);
    yield frame;
    offset += length;
  } while (offset < bytes.length);
}

export function readText(kind: RecordKind, payload: Buffer): string {
  if (kind === "utf16") {
    if (payload.length % 2) throw new Error("Incomplete UTF-16 record.");
    return payload.toString("utf16le");
  }
  if (!isUtf8(payload)) throw new Error("Invalid UTF-8 record.");
  return payload.toString();
}

const deflate = promisify(deflateRaw);
const inflate = promisify(inflateRaw);

// Only bulk callers opt in. Skip high-entropy binary (e.g. encoded media)
// and keep plain records unless compression saves at least an eighth.
export async function pack(
  kind: "text" | "bytes",
  value: string | Buffer,
): Promise<{ kind: RecordKind; value: string | Buffer }> {
  const length = Buffer.byteLength(value);
  if (length < 4096 || length > compressionLimit) return { kind, value };
  if (typeof value === "string" && !value.isWellFormed()) return { kind, value };
  if (Buffer.isBuffer(value) && new Set(value.subarray(0, 2048)).size > 224) return { kind, value };
  const compressed = await deflate(value, { level: 1 });
  if (compressed.length + 4 > length * 0.875) return { kind, value };
  const result = Buffer.allocUnsafe(4 + compressed.length);
  result.writeUInt32BE(length);
  compressed.copy(result, 4);
  return { kind: kind === "text" ? "deflateText" : "deflateBytes", value: result };
}

export function expandedSize(kind: RecordKind, payload: Buffer): number | undefined {
  if (kind !== "deflateText" && kind !== "deflateBytes") return;
  const length = payload.readUInt32BE();
  if (!length || length > compressionLimit) throw new Error("Invalid expanded record length.");
  return length;
}

export async function unpack(kind: RecordKind, value: Buffer, max: number): Promise<Buffer | string> {
  const length = expandedSize(kind, value);
  if (!Number.isSafeInteger(max) || value.length > Math.min(max, recordLimit))
    throw new Error("Network record too large.");
  if (length !== undefined) {
    if (length > max || value.length >= length) throw new Error("Invalid compressed record length.");
    value = await inflate(value.subarray(4), { maxOutputLength: length, rejectGarbageAfterEnd: true });
    if (value.length !== length) throw new Error("Incomplete compressed record.");
  }
  return kind === "bytes" || kind === "deflateBytes" ? value : readText(kind, value);
}
