import type { DeliveryDetails } from "./api.ts";
import { Citation } from "./citation.tsx";
import { SentAttachments } from "./record-attachments.tsx";

export function NetworkEvidence({ details }: { details: DeliveryDetails | undefined }) {
  return (
    <>
      {details?.networkRefs?.map((value, i) =>
        /^(entry|file|task|run|observation):/.test(value) ? <Citation key={`${value}:${i}`} value={value} /> : null,
      )}
      <SentAttachments ids={details?.attachments} previews={false} />
    </>
  );
}
