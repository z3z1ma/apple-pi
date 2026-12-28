import { fileName, short } from "./file-facts.ts";

// Set before any view mounts, including a split opened later. A normal route change or reload must not
// silently enable a broken page again. Only the reader's explicit action clears the tab's recovery mode.
const key = "apple-pi-safe-views";
function recovery() {
  if (typeof window === "undefined") return false;
  if (window === window.top && new URLSearchParams(location.search).get("safe") === "1")
    sessionStorage.setItem(key, "1");
  return sessionStorage.getItem(key) === "1";
}
export const safeViews = recovery();

export function pauseViews() {
  sessionStorage.setItem(key, "1");
  (window.top ?? window).location.reload();
}

function resume() {
  const top = window.top ?? window;
  const url = new URL(top.location.href);
  url.searchParams.delete("safe");
  sessionStorage.removeItem(key);
  top.location.replace(url.href);
}

export function ViewSource({ title, text, revision }: { title: string; text: string; revision?: string }) {
  return (
    <section className="fallback" aria-label="Safe mode for apps and views">
      <div className="fact-line">
        Safe mode · {fileName(title)} {revision && <span title={revision}>@ {short(revision)}</span>}{" "}
        <button className="btn small" type="button" onClick={resume}>
          Enable apps and views and reload
        </button>
      </div>
      <details>
        <summary>Source</summary>
        <pre>{text}</pre>
      </details>
    </section>
  );
}
