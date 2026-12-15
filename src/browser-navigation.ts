import type { ChromePage } from "./browser-chrome.ts";

export function browserURL(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 16384) throw new Error("Enter a web address.");
  const raw = value.trim();
  if (raw === "about:blank") return raw;
  const url = parseAddress(raw);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("Use an HTTP or HTTPS address without embedded credentials.");
  return url.href;
}

function parseAddress(raw: string) {
  const address = raw.startsWith(":") ? `localhost${raw}` : raw;
  const local = /^(localhost|127(?:\.\d+){0,3}|0\.0\.0\.0|\[::1\])([:/?#]|$)/i.test(address);
  const scheme = /^[a-z][\w+.-]*:/i.test(address) && !/^[\w.-]+:\d+([/?#]|$)/.test(address);
  return URL.parse(scheme ? address : `${local ? "http" : "https"}://${address}`);
}

export async function navigate(page: ChromePage, action: string, url: unknown) {
  switch (action) {
    case "navigate": {
      const result = await page.send("Page.navigate", { url: browserURL(url) });
      if (result.errorText && result.errorText !== "net::ERR_ABORTED") throw new Error(result.errorText);
      break;
    }
    case "back":
    case "forward": {
      const { entries, currentIndex } = await page.send("Page.getNavigationHistory");
      const entry = entries[currentIndex + (action === "back" ? -1 : 1)];
      if (entry) await page.send("Page.navigateToHistoryEntry", { entryId: entry.id });
      break;
    }
    case "reload":
      await page.send("Page.reload");
      break;
    case "stop":
      await page.send("Page.stopLoading");
      break;
    default:
      throw new Error("Unknown browser action.");
  }
  return {};
}

const inputs = new Set([
  "Input.dispatchTouchEvent",
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.insertText",
]);
type Input = { method: string; params: Record<string, unknown> };
function checked(event: Input): Input {
  if (!event || !inputs.has(event.method) || !event.params || typeof event.params !== "object")
    throw new Error("Invalid browser input.");
  return event;
}
function motion({ method, params }: Input) {
  return method === "Input.dispatchMouseEvent" && (params.type === "mouseMoved" || params.type === "mouseWheel");
}

export async function input(page: ChromePage, events: unknown) {
  if (!Array.isArray(events) || events.length > 128) throw new Error("Invalid browser input batch.");
  const batch = events.map(checked);
  // Chrome can take a paint cycle to acknowledge motion. Write a small window
  // in order on the same CDP pipe so Chrome can sample it at display speed.
  // A key, button or text insertion is a barrier in both directions. Each send
  // still goes through the driver's guard, including after every await.
  for (let i = 0; i < batch.length;) {
    const start = i;
    if (motion(batch[i]!)) {
      while (i < batch.length && i - start < 8 && motion(batch[i]!)) i++;
    } else i++;
    await Promise.all(batch.slice(start, i).map(({ method, params }) => page.send(method, params)));
  }
  return {};
}
