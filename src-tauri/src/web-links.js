// WKWebView sends target=_blank anchor navigations through the workspace-only
// navigation policy first. A user-initiated window.open goes directly to the
// shell's new-window handler, which validates the URL and denies the popup.
(() => {
  if (location.protocol !== "http:") return;
  // frameElement is null across origins, including sandboxed HTML views.
  if (window !== window.top && !window.frameElement?.matches("iframe.workspace-pane, iframe[data-network]")) return;
  function follow(event) {
    if (!event.isTrusted || event.defaultPrevented || event.button !== (event.type === "click" ? 0 : 1)) return;
    const link = event.target.closest?.('a[target="_blank"][href]');
    if (!link || !["http:", "https:"].includes(link.protocol) || link.origin === location.origin) return;
    event.preventDefault();
    window.open(link.href, "_blank", "noopener,noreferrer");
  }
  document.addEventListener("click", follow, true);
  document.addEventListener("auxclick", follow, true);
})();
