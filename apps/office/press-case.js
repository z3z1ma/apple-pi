import { fonts, cuts, papers, inks, drawCut } from "./press-art.js";
import { blockName, limit } from "./press-forme.js";

const pages = ["Type", "Cuts", "Inks", "Arrange"];
const options = (items) => items.map(({ id, label }) => `<option value="${id}">${label}</option>`).join("");
export const caseHTML = `<aside class="lp-panel">
<div class="lp-tools">
<div class="lp-new"><button class="lp-add">＋ Type</button><button class="lp-source">Ideas · Bag · Photos</button></div>
<label class="lp-layers">Block<select class="lp-layer" aria-label="Selected block"></select></label>
</div><div class="lp-pages" role="group" aria-label="Printing tools">${pages.map((p) => `<button>${p}</button>`).join("")}</div>
<div class="lp-scroll">
<div class="lp-drawer lp-type">
<p class="lp-empty">Select words on the sheet, or add a new line.</p>
<div class="lp-compose"><label class="lp-heading" for="lp-words">Set your words <span class="lp-count"></span></label>
<textarea id="lp-words" class="lp-words" rows="2" spellcheck="false"></textarea>
<div class="lp-align lp-segment" role="group" aria-label="Text alignment"></div>
<h3>Type case</h3><div class="lp-fonts"></div></div>
</div>
<div class="lp-drawer lp-cuts" hidden>
<div class="lp-heading">Woodblocks<button class="lp-replace" aria-pressed="false">Replace selected</button></div>
<div class="lp-stamps"></div></div>
<div class="lp-drawer lp-inks" hidden>
<label class="lp-stock">Paper<select class="lp-paper">${options(papers)}</select></label>
<div class="lp-palette"></div><div class="lp-heading">Register plate II <button class="lp-aligner">Reset</button></div>
<div class="lp-register"></div></div>
<div class="lp-drawer lp-arrange" hidden>
<div class="lp-position"></div>
<div class="lp-segment"><button class="lp-back">Send back</button><button class="lp-front">Bring forward</button><button class="lp-center">Center</button></div>
<div class="lp-segment"><button class="lp-duplicate">Duplicate</button><button class="lp-remove">Remove</button></div>
<p>Drag a block to move it or drag its round handle to resize. On the sheet, use arrows to nudge, Shift for larger steps.</p>
</div>
<div class="lp-selected">
<div class="lp-heading"><span class="lp-label">Block ink</span><button class="lp-mono">One color</button></div>
<div class="lp-plate lp-segment" role="group" aria-label="Primary ink"></div>
</div>
<div class="lp-credit"><p></p><code></code><button class="lp-revert">Restore excerpt</button></div>
</div>
<div class="lp-foot"><span class="lp-status" role="status"></span><button class="lp-pull">Pull a proof <span>↓</span></button></div>
</aside>`;
function button(node, text, run) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = run;
  node.append(b);
  return b;
}
function mark(b, on) {
  b.setAttribute("aria-pressed", String(on));
}
function sliders(container, fields, model, documentLevel = false) {
  const inputs = fields.map(([key, name, max, min = 0]) => {
    const label = document.createElement("label");
    label.textContent = name;
    const input = document.createElement("input"),
      out = document.createElement("span");
    input.type = "range";
    input.min = min;
    input.max = max;
    input.setAttribute("aria-label", name);
    input.oninput = () =>
      model.edit((b, d) => {
        (documentLevel ? d : b)[key] = input.valueAsNumber;
      }, input);
    input.onchange = model.end;
    label.append(input, out);
    container.append(label);
    return (value) => {
      input.value = value[key];
      out.textContent = input.value + (key === "angle" ? "°" : "");
    };
  });
  return (value) => inputs.forEach((update) => update(value));
}
function position(q, model, insert) {
  const sync = sliders(
    q("position"),
    [
      ["x", "Across", 900],
      ["y", "Down", 1200],
      ["w", "Width", 900, 32],
      ["h", "Height", 1200, 32],
      ["angle", "Tilt", 180, -180],
    ],
    model,
  );
  q("center").onclick = () =>
    model.edit((b) => {
      b.x = 450;
      b.y = 600;
    });
  q("front").onclick = () => model.reorder(1);
  q("back").onclick = () => model.reorder(-1);
  q("duplicate").onclick = () => {
    const b = model.selected();
    insert({ ...b, x: limit(b.x + 40, 900), y: limit(b.y + 40, 1200) }, true);
  };
  q("remove").onclick = model.remove;
  return (b) => {
    if (b) sync(b);
    q("front").disabled = model.index === model.doc.blocks.length - 1;
    q("back").disabled = model.index <= 0;
  };
}
function words(q, model) {
  const input = q("words");
  function write() {
    if (model.selected()?.kind !== "text") return;
    let text = input.value;
    const excess = Array.from(text).length - 240;
    if (excess > 0) {
      // Trim the insertion, never words the user had already set after it.
      const end = input.selectionEnd;
      const keep = Array.from(text.slice(0, end)).slice(0, -excess).join("");
      text = keep + text.slice(end);
      input.value = text;
      input.setSelectionRange(keep.length, keep.length);
    }
    if (model.selected().text !== text)
      model.edit((b) => {
        b.text = text;
      }, input);
    if (excess > 0) q("count").textContent = "Limit · 240";
  }
  input.onbeforeinput = (e) => {
    if (e.inputType === "insertFromPaste") model.end();
  };
  input.oninput = (e) => {
    if (!e.isComposing) write();
  };
  input.oncompositionend = write;
  input.onblur = model.end;
  const fontButtons = fonts.map((f) => {
    const b = button(q("fonts"), f.label, () =>
      model.edit((item) => {
        item.font = f.id;
      }),
    );
    const sample = document.createElement("span");
    sample.textContent = "Ag";
    sample.setAttribute("aria-hidden", "true");
    sample.style.font = f.css;
    b.prepend(sample);
    return b;
  });
  const aligns = ["left", "center", "right"];
  const alignButtons = aligns.map((name) =>
    button(q("align"), name, () =>
      model.edit((b) => {
        b.align = name;
      }),
    ),
  );
  return (b) => {
    const on = b?.kind === "text";
    q("empty").hidden = on;
    q("compose").hidden = !on;
    if (!on) return;
    if (input.value !== b.text) input.value = b.text;
    q("count").textContent = `${Array.from(b.text).length} / 240`;
    fontButtons.forEach((el, i) => mark(el, b.font === fonts[i].id));
    alignButtons.forEach((el, i) => mark(el, b.align === aligns[i]));
  };
}
function blocks(q, model, insert) {
  const swap = q("replace");
  let replace = false;
  swap.onclick = () => {
    replace = !replace;
    mark(swap, replace);
  };
  for (const { id, label, ratio } of cuts) {
    const b = button(q("stamps"), label, () => {
      if (!replace) return insert({ cut: id });
      model.edit((item) => {
        item.cut = id;
        item.w = limit(item.w, Math.min(900, 1200 * ratio), 32);
        item.h = limit(item.w / ratio, 1200, 32);
      });
    });
    b.title = label;
    const sample = document.createElement("canvas");
    sample.width = 160;
    sample.height = 82;
    const g = sample.getContext("2d");
    g.translate(80, 41);
    g.fillStyle = "#133f45";
    const w = Math.min(154, 76 * ratio);
    drawCut(g, id, w, w / ratio);
    b.prepend(sample);
  }
  return (b) => {
    swap.hidden = b?.kind !== "cut";
    if (swap.hidden) {
      replace = false;
      mark(swap, false);
    }
  };
}
function palette(q, model, sound) {
  const reg = sliders(
    q("register"),
    [
      ["dx", "Across", 20, -20],
      ["dy", "Down", 20, -20],
    ],
    model,
    true,
  );
  q("paper").onchange = (e) => {
    model.edit((_, doc) => {
      doc.paper = e.target.value;
    });
    sound("paper");
  };
  q("aligner").onclick = () =>
    model.edit((_, d) => {
      d.dx = 0;
      d.dy = 0;
    });
  const rows = ["I", "II"].map((plate, i) => {
    const header = document.createElement("h3"),
      row = document.createElement("div");
    q("palette").append(header, row);
    const chips = inks.map(({ id, label }) => {
      const b = button(row, "", () => {
        model.edit((_, doc) => {
          doc.inks[i] = id;
        });
        sound("ink");
      });
      b.title = label;
      b.setAttribute("aria-label", `Plate ${plate}: ${label}`);
      b.style.setProperty("--tint", id);
      return b;
    });
    return (id) => {
      header.textContent = `Plate ${plate}  ·  ${inkName(id)}`;
      chips.forEach((b, j) => mark(b, id === inks[j].id));
    };
  });
  return (doc) => {
    reg(doc);
    rows.forEach((run, i) => run(doc.inks[i]));
    q("paper").value = doc.paper;
  };
}
const inkName = (id) => inks.find((ink) => ink.id === id)?.label ?? id;
function tint(q, model) {
  const pair = [0, 1].map((i) =>
    button(q("plate"), "", () =>
      model.edit((b) => {
        b.ink = i;
      }),
    ),
  );
  q("mono").onclick = () =>
    model.edit((b) => {
      b.single = !b.single;
    });
  return (b) => {
    if (!b) return;
    pair.forEach((el, i) => {
      const id = model.doc.inks[i];
      el.textContent = inkName(id);
      el.style.setProperty("--tint", id);
      mark(el, b.ink === i);
    });
    q("mono").hidden = b.kind === "text";
    mark(q("mono"), !!b.single);
    q("label").textContent = b.kind === "text" || b.single ? "Block ink" : "Primary ink";
  };
}
function layers(q, model) {
  const list = q("layer");
  list.onchange = () => {
    model.choose(list.selectedIndex);
  };
  const credit = q("credit");
  q("revert").onclick = () =>
    model.edit((b) => {
      b.text = b.originalText;
    });
  return (b) => {
    const n = model.doc.blocks.length;
    while (list.length > n) list.remove(list.length - 1);
    model.doc.blocks.forEach((item, i) => {
      const label = `${i + 1}/${n}  ·  ${blockName(item).slice(0, 55)}`;
      if (!list[i]) list.add(new Option(label));
      else if (list[i].text !== label) list[i].text = label;
    });
    if (!n) list.add(new Option("Blank sheet"));
    list.disabled = !b;
    list.selectedIndex = Math.max(0, model.index);
    credit.hidden = !b?.ref;
    if (credit.hidden) return;
    credit.querySelector("p").textContent = `From ${b.title}`;
    credit.querySelector("code").textContent = b.ref;
    q("revert").hidden = !b.originalText || b.originalText === b.text;
  };
}
export function typeCase(q, model, insert, sound) {
  let current = 0;
  const tabs = Array.from(q("pages").children),
    drawers = Array.from(q("scroll").querySelectorAll(".lp-drawer"));
  const sync = [
    layers(q, model),
    position(q, model, insert),
    words(q, model),
    blocks(q, model, insert),
    tint(q, model),
  ];
  const paints = palette(q, model, sound);
  function open(i) {
    const keepCuts = i === 1 && current === 1;
    current = i;
    tabs.forEach((button, j) => {
      mark(button, i === j);
      drawers[j].hidden = i !== j;
    });
    q("selected").hidden = i === 2 || !model.selected();
    if (!keepCuts) q("scroll").scrollTop = 0;
  }
  tabs.forEach((b, i) => {
    b.onclick = () => open(i);
  });
  function activate(focus = false) {
    const kind = model.selected()?.kind;
    if (!kind) return open(1);
    open({ text: 0, cut: 1, photo: 3 }[kind]);
    if (!focus) return;
    if (kind === "text") {
      q("words").focus();
      q("words").select();
    } else tabs[current].focus();
  }
  function update(changed) {
    const b = model.selected();
    sync.forEach((run) => run(b));
    paints(model.doc);
    tabs[3].disabled = !b;
    if (changed && (current < 2 || !b)) activate();
    q("selected").hidden = current === 2 || !b;
  }
  return { activate, update };
}
