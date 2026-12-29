import sans from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2";
import mono from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2";

// The same fingerprinted Latin faces as app.css. Share concurrent reads and
// immutable bytes across exports and frames, but retry failures on the next open.
function font(url: string) {
  let cached: Promise<ArrayBuffer | null> | undefined;
  return () =>
    (cached ??= fetch(url, { mode: "same-origin" })
      .then((response) => {
        if (!response.ok) throw new Error(response.statusText);
        return response.arrayBuffer();
      })
      .catch(() => {
        cached = undefined;
        return null;
      }));
}

const geist = font(sans);
const geistMono = font(mono);

export async function geistBase64() {
  const bytes = await geist();
  return bytes && new Uint8Array(bytes).toBase64();
}

// Start in parallel with /frame. Structured cloning copies the bytes only to
// the authenticated port, not through the document POST or on theme changes.
export function frameFonts() {
  const fonts = Promise.all([geist(), geistMono()]);
  return (port: MessagePort) =>
    fonts.then(([sans, mono]) => port.postMessage({ fonts: { "Geist Variable": sans, "Geist Mono Variable": mono } }));
}
