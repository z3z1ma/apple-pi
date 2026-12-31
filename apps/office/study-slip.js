import "./study-slip.css";

const edition = "Apple Pi · Reading slip 1";
function check(ok) {
  if (!ok) throw Error("Not a complete reading slip. Nothing was changed.");
}
function field(v, max = 4096) {
  check(typeof v === "string" && v.length <= max);
  return v;
}
function excerpt(p) {
  const { ref, title, quote, start, prefix = "", suffix = "" } = p;
  check(Number.isSafeInteger(start) && start >= 0 && quote);
  return {
    ref: field(ref),
    title: field(title),
    quote: field(quote),
    start,
    prefix: field(prefix),
    suffix: field(suffix),
  };
}
function mark(n) {
  return { ...excerpt(n), note: field(n.note ?? ""), ...(n.other ? { other: excerpt(n.other) } : {}) };
}
function decode(text) {
  check(text.length <= 4000000);
  const v = JSON.parse(text);
  check(v.edition === edition && Array.isArray(v.refs) && v.refs.length <= 2 && Array.isArray(v.notes));
  check(new Set(v.refs).size === v.refs.length);
  const scroll = Object.create(null);
  for (const [ref, y] of Object.entries(v.scroll))
    if (Number.isFinite(y)) scroll[field(ref)] = Math.min(1, Math.max(0, y));
  const size = Number.isInteger(v.size) && v.size >= 14 && v.size <= 24 ? v.size : 18;
  const aim = Number.isFinite(v.aim) ? Math.min(1, Math.max(0, v.aim)) : 0.35;
  return { refs: v.refs.map((r) => field(r)), notes: v.notes.map(mark), scroll, size, aim, lit: v.lit !== false };
}
function description(next, cards) {
  const titles = next.refs.map((r) => cards.find((c) => c.ref === r)?.title ?? "Off shelf");
  return `${titles.join("  /  ") || "No open papers"} · ${next.notes.length} ${next.notes.length === 1 ? "note" : "notes"}`;
}
export function keepSlip(value, cards, restore) {
  const d = document.createElement("dialog");
  d.className = "slip-wallet";
  d.setAttribute("aria-labelledby", "slip-heading");
  d.innerHTML = `<button type="button" class="slip-close" aria-label="Close reading slip">×</button>
  <small>Library　/　Private</small><h2 id="slip-heading">Reading slip</h2>
  <p>Keep a copy before reloading. It includes bookmarks, notes, and quotations with up to 40 characters on either side. Only papers on the current shelf can reopen.</p>
  <strong></strong><textarea spellcheck="false" aria-label="Reading slip" readonly></textarea>
  <footer><button type="button" class="slip-mode">Restore a copy</button><button type="button" class="slip-ok">Copy slip</button></footer><div role="status"></div>`;
  const get = (q) => d.querySelector(q),
    area = get("textarea"),
    info = get("strong"),
    status = get("[role=status]"),
    mode = get(".slip-mode"),
    ok = get(".slip-ok");
  let pasting = false,
    pending;
  function reset() {
    pending = null;
    status.textContent = "";
    area.readOnly = !pasting;
    area.value = pasting ? "" : JSON.stringify({ edition, ...value }, null, 2);
    area.placeholder = "Paste a saved reading slip here…";
    info.textContent = pasting ? "Review before replacing the current notebook." : description(value, cards);
    mode.textContent = pasting ? "Current slip" : "Restore a copy";
    ok.textContent = pasting ? "Review" : "Copy slip";
    if (pasting) area.focus();
  }
  area.oninput = () => {
    pending = null;
    ok.textContent = "Review";
    status.textContent = "";
    info.textContent = "";
  };
  function review() {
    try {
      pending = decode(area.value);
      info.textContent = description(pending, cards);
      ok.textContent = "Replace notebook";
      status.textContent = "This replaces all current notes, including unsaved changes.";
    } catch {
      status.textContent = "Not a complete reading slip. Nothing was changed.";
    }
  }
  ok.onclick = () => {
    if (!pasting) {
      area.focus();
      area.select();
      status.textContent = document.execCommand("copy")
        ? "Copied. Paste it somewhere private."
        : "Press ⌘C or Ctrl+C to copy the selected slip.";
    } else if (!pending) review();
    else {
      d.close();
      restore(pending);
    }
  };
  mode.onclick = () => {
    pasting = !pasting;
    reset();
  };
  get(".slip-close").onclick = () => d.close();
  d.onclose = () => d.remove();
  document.body.append(d);
  reset();
  d.showModal();
}
