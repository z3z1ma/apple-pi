// Materials only. The exchange owns all geometry, picking and animation.
export const signals = ["#ff6946", "#65efc4", "#ffc754", "#76c3ff", "#ec7fb1", "#abde62", "#c5a7ff", "#ff9854"];
const black = "#081716",
  brass = ["#fff8c2", "#dbb668", "#936530", "#f2d897", "#684523"];
function ramp(g, ...stops) {
  stops.forEach((stop, i) => g.addColorStop(i / (stops.length - 1), stop));
  return g;
}
function metal(c, r) {
  return ramp(c.createLinearGradient(-r * 0.7, -r * 0.7, r * 0.7, r * 0.7), ...brass);
}
function disc(c, r, color, x = 0, y = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
function slab(c, x, y, w, h, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
function mount(c, x, y, r) {
  c.save();
  c.translate(x, y);
  c.scale(r, r);
}
function screw(c, x, y, angle) {
  mount(c, x, y, 4.7);
  disc(c, 1.18, "#a8dcc944", 0, 0.22);
  disc(c, 1.18, black);
  disc(c, 1, metal(c, 1));
  c.rotate(angle);
  slab(c, -0.8, -0.08, 1.6, 0.33, 0.1, "#ffe4a4");
  slab(c, -0.8, -0.14, 1.6, 0.26, 0.1, "#432e1f");
  c.restore();
}

// One small, stationary hammered finish; never inject noise into motion frames.
let enamel;
function hammer() {
  const tile = document.createElement("canvas"),
    size = 117;
  tile.width = tile.height = size;
  const c = tile.getContext("2d");
  let seed = 1729;
  const coordinate = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (size * seed) / 4294967296;
  };
  for (let i = 0; i < 1900; i++) {
    const x = coordinate(),
      y = coordinate();
    const r = 0.45 + (i % 7) * 0.19;
    disc(c, r, "#000d1322", x, y);
    disc(c, r * 0.8, "#bfebda0c", x, y + 0.6);
  }
  return tile;
}
export function panel(c, w, h) {
  c.save();
  c.fillStyle = black;
  c.fillRect(0, 0, w, h);
  slab(c, 1, 1, w - 2, h - 2, 10, ramp(c.createLinearGradient(0, 0, w * 0.35, h), "#83a995", "#234843", "#102120"));
  slab(
    c,
    3,
    3,
    w - 6,
    h - 6,
    9,
    ramp(c.createLinearGradient(0, 0, w * 0.45, h), "#315750", "#1e433e", "#193b39", "#122f30", "#0c2524"),
  );
  enamel ??= hammer();
  c.fillStyle = c.createPattern(enamel, "repeat");
  c.fillRect(3, 3, w - 6, h - 6);
  c.strokeStyle = "#f3db945e";
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(7.5, 7.5, w - 15, h - 15, 7);
  c.stroke();
  screw(c, 13, 13, -0.5);
  screw(c, w - 13, 13, 0.81);
  screw(c, 13, h - 13, 1.11);
  screw(c, w - 13, h - 13, -1.24);
  c.restore();
}

export function nameplate(c, x, y, w, h, { selected, hover } = {}) {
  c.save();
  c.translate(x, y);
  const rim = c.createLinearGradient(0, 0, w, h);
  slab(c, -1, 1, w + 2, h + 2, 4, "#051215a8");
  slab(
    c,
    0,
    0,
    w,
    h,
    3,
    selected || hover ? ramp(rim, ...brass) : ramp(rim, "#84a49b", "#425c52", "#182927", "#779182"),
  );
  slab(c, 1.5, 1.5, w - 3, h - 3, 2, black);
  const card = c.createLinearGradient(0, 2, 0, h - 2);
  slab(
    c,
    2.5,
    2.5,
    w - 5,
    h - 5,
    1,
    selected ? ramp(card, "#d39245", "#ffdd85", "#ffc557") : ramp(card, "#aa9e7d", "#fff2ca", "#ebd5a9"),
  );
  // Light caught on the upper bevel of the glass.
  c.fillStyle = hover ? "#fff9de66" : "#fffce52e";
  c.fillRect(3, 3, w - 6, h * 0.36);
  c.restore();
}
function halo(c, color, r) {
  const aura = c.createRadialGradient(0, 0, 0.8, 0, 0, r);
  disc(c, r, ramp(aura, color, "transparent"));
}
export function lamp(c, x, y, r, { color = signals[2], on } = {}) {
  mount(c, x, y, r);
  if (on) halo(c, color, 2.3);
  disc(c, 1.08, black, 0, 0.09);
  disc(c, 1, metal(c, 1));
  disc(c, 0.83, black);
  const glass = c.createRadialGradient(-0.15, -0.12, 0, 0, 0, 0.73);
  disc(c, 0.73, on ? ramp(glass, "#fffce0", color, color, "#642e1c") : ramp(glass, "#667672", "#1d3433", "#112120"));
  disc(c, 0.15, "#ffffffbb", -0.25, -0.32);
  c.restore();
}

// A right-angle jack. Rotate the boot alone so the metalwork still reflects the same light.
function boot(c, angle, color, r) {
  c.save();
  c.rotate(angle);
  // In compact bays the wire bends almost immediately outside the collar.
  c.translate(0.7, 0);
  c.scale(Math.min(1, Math.max(0.55, (r - 4) / 10)), 1);
  c.translate(-0.7, 0);
  slab(c, 0, -0.36, 1.53, 0.72, 0.12, black);
  slab(c, 0, -0.29, 1.42, 0.58, 0.11, color);
  slab(
    c,
    0.42,
    -0.28,
    0.96,
    0.56,
    0.05,
    ramp(c.createLinearGradient(0, -0.29, 0, 0.29), "#ffffff00", "#fffacd88", "#00000066"),
  );
  c.fillStyle = "#102027bb";
  for (let i = 0; i < 3; i++) c.fillRect(0.89 + 0.17 * i, -0.31, 0.08, 0.62);
  c.restore();
}
function plug(c, color, angle, r) {
  boot(c, angle, color, r);
  disc(c, 0.76, black);
  disc(c, 0.66, color);
  const cap = c.createRadialGradient(-0.2, -0.25, 0.1, 0, 0, 0.68);
  disc(c, 0.67, ramp(cap, "#ffffed88", "#ffffff00", "#10070694"));
  disc(c, 0.34, "#120f0d85");
  disc(c, 0.28, metal(c, 0.28));
  disc(c, 0.11, "#412c17");
}
export function socket(c, x, y, r, { color = signals[3], plugged, selected, hover, angle = 0 } = {}) {
  mount(c, x, y, r);
  if (selected || hover) {
    disc(c, 1.16, selected ? "#fff6b9" : color);
  }
  disc(c, 1.06, "#020b0cc9", 0.04, 0.09);
  disc(c, 1, metal(c, 1));
  disc(c, 0.84, "#513b21");
  disc(c, 0.77, ramp(c.createLinearGradient(0, -0.75, 0, 0.75), "#685535", "#ecd18a", "#fff5c2"));
  disc(c, 0.58, black);
  if (plugged) plug(c, color, angle, r);
  c.restore();
}

export function cable(c, path, { color = signals[3], width = 6, selected, hover } = {}) {
  c.save();
  c.lineJoin = c.lineCap = "round";
  function layer(size, ink, dy = 0) {
    c.lineWidth = size;
    c.strokeStyle = ink;
    c.translate(0, dy);
    c.stroke(path);
    c.translate(0, -dy);
  }
  layer(width + 3, "#000b0e75", width * 0.48);
  if (selected || hover) layer(width + 5, selected ? "#ffedaf" : "#ffffffa8");
  layer(width + 2, "#0a1517");
  layer(width, color);
  layer(width, "#22091568");
  layer(width * 0.74, color, -width * 0.1);
  layer(width * 0.19, "#fffde57a", -width * 0.27);
  c.restore();
}
