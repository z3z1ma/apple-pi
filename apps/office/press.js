import "./press.css";
import { beater, setBlock, titleOf } from "./press-forme.js";
import { typeCase, caseHTML } from "./press-case.js";
import { bed, bedHTML, imprint } from "./press-bed.js";
import { createCopy } from "./press-copy.js";

const shell = `<div class="lp-shop">
<header>
<button class="lp-close" aria-label="Leave Saltworks" title="Leave Saltworks · Esc">×</button>
<h2>Saltworks</h2><span class="lp-byline">Letterpress</span>
<select class="lp-design" aria-label="Start from another design (undoable)"><option value="">Layouts…</option><option value="coast">South Shore</option><option value="tide">Tide table</option><option value="bloom">Field notes</option><option value="blank">Blank sheet</option></select>
<button class="lp-undo" aria-label="Undo" title="Undo">↶</button><button class="lp-redo" aria-label="Redo" title="Redo">↷</button>
</header>
${bedHTML}${caseHTML}
</div>
<dialog class="lp-proof" aria-label="Printer’s proof"><div class="lp-view">
<div class="lp-paperwell" tabindex="0" aria-label="Proof. Scroll to pan while zoomed."><canvas class="lp-result" width="1350" height="1800"></canvas></div>
<div class="lp-actions"><button class="lp-again">← Edit</button><button class="lp-zoom" aria-pressed="false">Zoom</button><span role="status" class="lp-note"></span><button class="lp-save">Print to Photos</button></div></div></dialog>`;
function printer(q, api, model, copy) {
  const shop = q("shop"),
    dialog = q("proof"),
    result = q("result"),
    note = q("note"),
    save = q("save"),
    zoom = q("zoom"),
    well = q("paperwell");
  let timer, trigger, proof;
  function magnify(on, x = 0.5, y = 0.5) {
    well.classList.toggle("lp-large", on);
    zoom.setAttribute("aria-pressed", String(on));
    zoom.textContent = on ? "Fit" : "Zoom";
    if (on)
      well.scrollTo(x * result.offsetWidth - well.clientWidth / 2, y * result.offsetHeight - well.clientHeight / 2);
    else well.scrollTo(0, 0);
  }
  zoom.onclick = () => magnify(!well.classList.contains("lp-large"));
  result.onclick = (e) =>
    magnify(!well.classList.contains("lp-large"), e.offsetX / result.offsetWidth, e.offsetY / result.offsetHeight);
  q("again").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!shop.closest("[hidden]")) trigger?.focus({ preventScroll: true });
  };
  save.onclick = () => {
    if (save.getAttribute("aria-disabled") === "true") return;
    const reply = copy.print(result, proof, `Saltworks · ${titleOf(proof)}`);
    note.textContent = reply.message;
    if (reply.ok) {
      save.setAttribute("aria-disabled", "true");
      save.textContent = "Printed ✓";
      api.sound("seal");
    }
  };
  function unlock() {
    clearTimeout(timer);
    timer = 0;
    shop.classList.remove("lp-pressing");
    q("lever").style.removeProperty("--release");
    shop.inert = false;
  }
  function lift() {
    unlock();
    try {
      imprint(result, proof, true);
    } catch {
      q("status").classList.remove("lp-tip");
      q("status").textContent = "Could not make a proof. Your blocks are still here.";
      trigger?.focus();
      return;
    }
    result.setAttribute("aria-label", titleOf(proof));
    api.sound("paper");
    magnify(false);
    save.removeAttribute("aria-disabled");
    save.textContent = "Print to Photos";
    note.textContent = "Proof only · Photos last for this visit";
    dialog.showModal();
    well.scrollTo(0, 0);
  }
  function pull(e) {
    if (!model.doc.blocks.length || timer) return;
    trigger = e.currentTarget;
    proof = model.snapshot().doc;
    shop.inert = true;
    const still = api.getReduced() || matchMedia("(prefers-reduced-motion: reduce)").matches;
    api.sound("press");
    if (!still) shop.classList.add("lp-pressing");
    timer = setTimeout(lift, still ? 25 : 760);
  }
  function stop() {
    unlock();
    dialog.close();
  }
  return { pull, stop };
}
function shortcut(e, model) {
  if (e.isComposing || e.target.closest("dialog")) return;
  const key = e.key.toLowerCase();
  if (!(e.metaKey || e.ctrlKey) || !["z", "y"].includes(key)) return;
  e.preventDefault();
  if (key === "y" || e.shiftKey) model.redo();
  else model.undo();
}
function studio(root, api) {
  root.innerHTML = shell;
  const parts = new Map();
  const q = (name) => {
    if (!parts.has(name)) parts.set(name, root.querySelector(`.lp-${name}`));
    return parts.get(name);
  };
  const model = beater(update),
    copy = createCopy(api, { insert });
  const pressman = printer(q, api, model, copy);
  const tools = typeCase(q, model, insert, api.sound);
  const board = bed(q, model, () => tools.activate(true), pressman.pull);
  function update(changed) {
    q("undo").disabled = !model.past.length;
    q("redo").disabled = !model.future.length;
    const blank = !model.doc.blocks.some((b) => b.kind !== "text" || b.text.trim());
    q("pull").disabled = q("handle").disabled = blank;
    q("status").classList.toggle("lp-tip", !blank);
    const hint = blank ? "Add type, a picture or a woodblock." : "Drag blocks on the sheet · Pull to preview";
    if (q("status").textContent !== hint) q("status").textContent = hint;
    tools.update(changed);
    board.refresh();
  }
  function insert(item, duplicate = false, replace = false) {
    if (!replace && model.doc.blocks.length >= 32) {
      q("status").classList.remove("lp-tip");
      q("status").textContent = "Case full · Remove a block in Arrange.";
      return;
    }
    model.place(duplicate ? item : setBlock(item, replace && model.selected()), replace);
    api.sound("type");
    if (!duplicate) tools.activate(!item.cut);
  }
  q("pull").onclick = pressman.pull;
  q("undo").onclick = model.undo;
  q("redo").onclick = model.redo;
  q("add").onclick = () => insert({});
  q("source").onclick = () => copy.open(root, model.selected());
  q("design").onchange = (e) => {
    if (!e.target.value) return;
    model.load(e.target.value);
    e.target.value = "";
    api.sound("paper");
    tools.activate();
  };
  q("close").onclick = api.close;
  root.onkeydown = (e) => shortcut(e, model);
  return (on) => {
    root.hidden = !on;
    if (on) {
      update(true);
      return;
    }
    copy.close();
    pressman.stop();
    board.stop();
  };
}
export function press(root, api) {
  let show;
  return (on) => {
    if (on) show ??= studio(root, api);
    show?.(on);
  };
}
