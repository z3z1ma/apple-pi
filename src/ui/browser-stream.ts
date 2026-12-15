import { browserMediaType, type BrowserEvent } from "../browser-contract.ts";
import { readEvents, request } from "./api.ts";
import { browserRecords, type BrowserStreamEvent } from "./browser-records.ts";
export type { BrowserStreamEvent } from "./browser-records.ts";

export async function browserStream(path: string, receive: (event: BrowserStreamEvent) => void, signal: AbortSignal) {
  const response = await request(path, { signal, headers: { accept: browserMediaType } });
  // The owner tunnel deliberately forwards only JSON vs generic Accept. Keep
  // its NDJSON frame coalescing, and interoperate with hosts before negotiation.
  if (response.headers.get("content-type") !== browserMediaType) {
    return readEvents<BrowserEvent>(
      response,
      (event) => {
        if (event.type !== "frame") return receive(event);
        const bytes =
          typeof Uint8Array.fromBase64 === "function"
            ? Uint8Array.fromBase64(event.data)
            : Uint8Array.from(atob(event.data), (c) => c.charCodeAt(0));
        receive({ ...event, data: new Blob([bytes], { type: "image/jpeg" }) });
      },
      signal,
    );
  }
  if (!response.ok) throw new Error(`The host answered ${response.status}.`);
  const read = browserRecords(receive);
  await response.body!.pipeTo(new WritableStream({ write: read }), { signal });
}
