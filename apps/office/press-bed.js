import { drawPoster } from "./press-art.js";
import { blockName, limit } from "./press-forme.js";

export const bedHTML = `<div class="lp-bench">
<canvas class="lp-grain" aria-hidden="true"></canvas>
<div class="lp-chase"><i class="lp-brass" aria-hidden="true"></i><i class="lp-gauge" aria-hidden="true"></i>
<div class="lp-sheet" tabindex="0" role="group" aria-label="Poster. Arrow keys move the selected block, Shift for larger steps. Enter edits the selection. Delete removes it.">
<canvas class="lp-print" width="900" height="1200"></canvas>
<div class="lp-box" aria-hidden="true"><i></i><i></i><i></i><i class="lp-size"></i></div>
<div class="lp-roller" aria-hidden="true"></div></div>
<button class="lp-handle" title="Drag down or click to pull a proof" aria-label="Pull lever for a proof">
<span class="lp-lever"><span></span></span><i></i></button></div>
</div>`;
// Board by board: long-grain streaks bend around the knot of each plank.
function wood(c) {
  c.width = 1200;
  c.height = 1024;
  const g = c.getContext("2d");
  let state = 4421;
  const r = () => (state = (state * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < c.height; y += 128) {
    const x = r() * 1500 - 150;
    g.save();
    g.translate(0, y);
    g.beginPath();
    g.rect(0, 0, c.width, 128);
    g.clip();
    g.fillStyle = `hsl(${19 + 7 * r()}deg 41% ${32 + 8 * r()}%)`;
    g.fillRect(0, 0, 1200, 128);
    for (let z = -17; z < 147; z += r() * 1.3 + 0.1) {
      g.beginPath();
      const start = -550 + r() * 1300,
        drift = 4 * r();
      for (let i = start; i < start + 760; i += 8) {
        const d = (x - i) / 120;
        g.lineTo(i, z + drift * Math.sin(i / 81 + z / 50) + 18 * Math.sin((z - 60) / 23) * Math.exp(-d * d));
      }
      g.strokeStyle = r() > 0.5 ? "#ffdc9320" : "#23111936";
      g.lineWidth = r() ** 3 * 3 + 0.45;
      g.stroke();
    }
    g.fillStyle = "#31181ace";
    g.fillRect(0, 0, 1200, 2);
    g.fillStyle = "#ffe4a35c";
    g.fillRect(0, 2, 1200, 1);
    g.restore();
  }
}
function local(b, p) {
  const a = (-b.angle * Math.PI) / 180,
    x = p.x - b.x,
    y = p.y - b.y;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: y * Math.cos(a) + x * Math.sin(a) };
}
function contains(b, p) {
  const { x, y } = local(b, p);
  return Math.abs(x) <= b.w / 2 && Math.abs(y) <= b.h / 2;
}
function delta(e) {
  return { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
}
function step(e, model) {
  const by = delta(e);
  if (!by || !model.selected()) return;
  e.preventDefault();
  const m = e.shiftKey ? 10 : 1;
  model.edit((b) => {
    b.x = limit(b.x + m * by[0], 900);
    b.y = limit(b.y + m * by[1], 1200);
  }, e.code);
}
function handleDrag(e, d, p) {
  const b = d.original;
  if (d.size) {
    const at = local(b, p);
    if (e.shiftKey || b.kind !== "text") {
      const scale = Math.min(900 / b.w, 1200 / b.h, Math.max(32 / b.w, 32 / b.h, (at.x * 2) / b.w, (at.y * 2) / b.h));
      return { w: Math.round(b.w * scale), h: Math.round(b.h * scale) };
    }
    return { w: limit(at.x * 2, 900, 32), h: limit(at.y * 2, 1200, 32) };
  }
  const x = b.x + p.x - d.start.x,
    y = b.y + p.y - d.start.y;
  return {
    x: !e.altKey && Math.abs(x - 450) < 7 ? 450 : limit(x, 900),
    y: !e.altKey && Math.abs(y - 600) < 7 ? 600 : limit(y, 1200),
  };
}
function interact(sheet, model, activate) {
  let drag;
  function point(e) {
    const box = sheet.getBoundingClientRect();
    return { x: ((e.clientX - box.left) * 900) / box.width, y: ((e.clientY - box.top) * 1200) / box.height };
  }
  sheet.onpointerdown = (e) => {
    if (e.button || drag) return;
    const start = point(e),
      size = e.target.classList.contains("lp-size"),
      blocks = model.doc.blocks;
    let i = size ? model.index : blocks.findLastIndex((b) => contains(b, start) && b.cut !== "frame");
    if (i < 0) i = blocks.findLastIndex((b) => contains(b, start));
    sheet.focus({ preventScroll: true });
    if (i < 0) return;
    model.choose(i);
    drag = { id: e.pointerId, block: blocks[i], original: { ...blocks[i] }, size, start };
    sheet.setPointerCapture(e.pointerId);
  };
  sheet.onpointermove = (e) => {
    if (e.pointerId !== drag?.id) return;
    if (drag.block !== model.selected() || sheet.closest("[inert]") || document.querySelector("dialog[open]"))
      return end();
    const p = point(e);
    if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 4) return;
    drag.moved = true;
    const change = handleDrag(e, drag, p);
    model.edit((b) => Object.assign(b, change), drag);
  };
  const end = () => {
    drag = null;
    model.end();
  };
  sheet.onlostpointercapture = end;
  sheet.ondblclick = activate;
  sheet.onkeydown = (e) => {
    if (e.key === "Enter") return activate();
    if (["Backspace", "Delete"].includes(e.key)) {
      e.preventDefault();
      model.remove();
      return;
    }
    step(e, model);
  };
  sheet.onkeyup = model.end;
  return end;
}
export function imprint(c, doc, proof) {
  const g = c.getContext("2d");
  g.save();
  g.scale(c.width / 900, c.height / 1200);
  try {
    g.clearRect(0, 0, 900, 1200);
    drawPoster(g, doc, proof);
  } finally {
    g.restore();
  }
}
function lever(q, pull) {
  const knob = q("handle"),
    arm = q("lever");
  let grip;
  const turn = (amount) => arm.style.setProperty("--pull", amount + "deg");
  knob.onpointerdown = (e) => {
    if (e.button || grip) return;
    grip = { id: e.pointerId, y: e.clientY };
    knob.setPointerCapture(e.pointerId);
  };
  knob.onpointermove = (e) => {
    if (e.pointerId === grip?.id) {
      grip.angle = limit(((e.clientY - grip.y) * 90) / knob.offsetHeight, 117);
      turn(grip.angle);
    }
  };
  // A touch drag does not generate click. Commit the downstroke on release;
  // the press lock ignores the compatibility click some pointers also send.
  knob.onpointerup = (e) => {
    if (e.pointerId !== grip?.id || !(grip.angle > 8)) return;
    arm.style.setProperty("--release", `${grip.angle + 12}deg`);
    pull(e);
  };
  knob.onlostpointercapture = () => {
    grip = null;
    arm.style.removeProperty("--pull");
  };
  knob.onclick = pull;
}
export function bed(q, model, activate, pull) {
  const canvas = q("print"),
    box = q("box"),
    sheet = q("sheet");
  wood(q("grain"));
  lever(q, pull);
  const stopDrag = interact(sheet, model, activate);
  let frame;
  function paint() {
    frame = 0;
    imprint(canvas, model.doc, false);
    const b = model.selected();
    box.hidden = !b;
    canvas.setAttribute(
      "aria-label",
      `Poster with ${model.doc.blocks.length} blocks${b ? ", selected: " + blockName(b) : ""}`,
    );
    if (!b) return;
    Object.assign(box.style, {
      left: b.x / 9 + "%",
      top: b.y / 12 + "%",
      width: b.w / 9 + "%",
      height: b.h / 12 + "%",
      transform: `translate(-50%, -50%) rotate(${b.angle}deg)`,
    });
  }
  function refresh() {
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    stopDrag();
  }
  return { refresh, stop };
}
