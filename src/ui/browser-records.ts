import { packedRecords } from "../core/browser-records.ts";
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
  const records = packedRecords();
  return (chunk: Uint8Array) => {
    for (const { bytes, width, height } of records.read(chunk)) {
      const body = bytes.subarray(8);
      if (width) receive({ type: "frame", width, height, data: new Blob([body], { type: "image/jpeg" }) });
      else receive(JSON.parse(decoder.decode(body)));
    }
  };
}
