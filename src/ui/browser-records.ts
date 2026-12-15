import type { BrowserEvent } from "../browser-contract.ts";

export type BrowserStreamEvent =
  | Exclude<BrowserEvent, { type: "frame" }>
  | {
      type: "frame";
      width: number;
      height: number;
      data: Blob;
    };

// HTTP chunks needn't align with record boundaries. Copy each byte once into
// the current record, never concatenate a growing partial frame on each read.
export function browserRecords(receive: (event: BrowserStreamEvent) => void) {
  const decoder = new TextDecoder();
  const header = new Uint8Array(8);
  const fields = new DataView(header.buffer);
  let target = header;
  let used = 0;
  return (chunk: Uint8Array) => {
    let start = 0;
    while (start < chunk.length) {
      const count = Math.min(target.length - used, chunk.length - start);
      target.set(chunk.subarray(start, start + count), used);
      start += count;
      used += count;
      if (used !== target.length) continue;
      used = 0;
      if (target === header) {
        const length = fields.getUint32(0);
        if (!length || length > 32 * 1024 * 1024) throw new Error("Invalid browser record length.");
        target = new Uint8Array(length);
        continue;
      }
      const width = fields.getUint16(4);
      const height = fields.getUint16(6);
      if (width) receive({ type: "frame", width, height, data: new Blob([target], { type: "image/jpeg" }) });
      else receive(JSON.parse(decoder.decode(target)));
      target = header;
    }
  };
}
