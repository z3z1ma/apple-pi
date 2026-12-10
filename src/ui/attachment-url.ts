import { useEffect, useState } from "react";
import { attachmentBlob } from "./api.ts";

// The browser token stays in the Authorization header, never in an image or download URL.
export function useAttachmentUrl(id: string | undefined): string | undefined {
  const [loaded, setLoaded] = useState<{ id: string; url: string }>();
  useEffect(() => {
    if (!id) return;
    let active = true;
    let url: string | undefined;
    attachmentBlob(id).then(
      (blob) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setLoaded({ id, url });
      },
      () => {},
    );
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return loaded?.id === id ? loaded?.url : undefined;
}
