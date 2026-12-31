function anemone({ paint, line, wash, spot, rand, grain }) {
  const skirt =
    "M114 166C174 111 211 177 292 193C353 206 390 113 485 164Q451 196 433 259Q410 273 360 260Q314 316 255 275Q181 297 138 239Z";
  paint(skirt, wash(115, 220, 486, 200, "#822464", "#e36eaa", "#9d3c80", "#ec939e", "#70306f"), "#622655", 2);
  for (let i = 0; i < 15; i++) {
    const x = 163 + rand() * 269;
    line(`M${x} 198Q${x + 17} 227 ${x + (303 - x) * 0.2} ${224 + rand() * 38}`, "#fca8ac65", 2 + rand() * 4);
  }
  grain(skirt);
  spot(300, 149, 183, 60, "#455a43");
  for (let i = 0; i < 124; i++) {
    const x = 132 + rand() * 337,
      y = 134 + (71 * i) / 124,
      tip = x + (x - 300) * 0.32 + 22 * (rand() - 0.5),
      top = y - 47 - rand() * 72;
    const dx = (rand() - 0.5) * 80;
    const path = `M${x} ${y} C${x + dx} ${y - 62} ${tip - dx} ${top + 66} ${tip} ${top}`;
    const w = 9 + rand() * 5;
    line(path, "#355041", w + 2);
    line(path, wash(x, y, tip, top, "#2a5041", "#60905e", "#bfce7d", "#fff0b5"), w);
    line(path, "#fef9af75", 1.5);
    spot(tip, top, w * 0.54, w * 0.56, "#fff6c6");
  }
}
function jelly({ paint, line, wash, spot, rand, grain, mask }) {
  const rim = "M158 135C173 8 376 -46 445 108Q457 131 443 135C400 158 253 180 166 153Q155 148 158 135Z";
  for (let i = 0; i < 8; i++) {
    const x = 219 + i * 24,
      a = x + (300 - x) * 0.22 + 38 * rand(),
      b = 237 + rand() * 67;
    const stem = `M${x} 120Q${a - 54} 196 ${a} ${b}`;
    line(stem, "#4b607da3", 8);
    line(stem, "#e5e3db", 4);
    for (let j = 0; j < 38; j++) {
      const y = 132 + rand() * 97,
        k = (y - 132) / 117;
      const xx = x + (a - x) * k - 24 * Math.sin(k * Math.PI) + rand() * 28 - 14;
      spot(xx, y, 5 + 5 * rand(), 5 + rand() * 6, rand() > 0.5 ? "#8476a4ad" : "#9da9c4e8");
      spot(xx - 2, y - 2, 2.8, 3.1, "#e3dceda2");
    }
    spot(a, b, 8, 16, wash(a - 8, b, a + 8, b, "#405685", "#c1cfe9", "#4b7fa4"), -0.37);
  }
  paint(rim, wash(246, 17, 285, 167, "#ffe8a8", "#efbc64dc", "#d58944ba", "#743f33a8"), "#83553b", 2);
  mask(rim, () => {
    for (let i = 0; i < 19; i++) {
      const x = 146 + i * 17;
      line(`M278 6Q${x + (x - 299) * 0.32} 42 ${x} 166`, "#ffc375b3", 3);
    }
    for (let i = 0; i < 70; i++) {
      const r = 2 + rand() * 6;
      spot(152 + rand() * 290, 11 + rand() * 145, r, r * 0.83, "#fff5d5d9");
    }
    line("M183 108Q195 50 266 32", "#fffbe49c", 7);
  });
  grain(rim);
  for (let i = 0; i < 47; i++) {
    const x = 164 + i * 6;
    spot(x, 152 + (x - 164) * (444 - x) * 0.00094 - i * 0.42, 4, 5, "#945737");
    spot(x, 150 + (x - 164) * (444 - x) * 0.00094 - i * 0.42, 3, 4, "#efb766");
  }
}
function fan({ line, spot, rand, small }) {
  const point = (a, r) => [300 + 229 * r * Math.sin(a), 286 - 250 * r * Math.cos(a)];
  function sprig(a, r, length, depth) {
    const [x, y] = point(a, r);
    const next = a + (rand() - 0.5) * 0.16,
      [u, v] = point(next, r + length);
    const path = `M${x} ${y}Q${(x + u) / 2 + rand() * 22 - 11} ${(y + v) / 2} ${u} ${v}`;
    const width = depth * 0.7 + 1.3;
    line(path, "#832c43", width + 1.5);
    line(path, "#ec897f", width);
    for (let i = 0; i < (small ? 0 : 6); i++) {
      const k = rand(),
        bx = x + (u - x) * k + rand() * 7 - 3,
        by = y + (v - y) * k + rand() * 7 - 3;
      spot(bx, by, 2.4, 2.35, "#c24359");
      spot(bx, by, 1.35, 1.35, "#ffd0a2");
    }
    if (depth) {
      sprig(next + 0.065, r + length, length * 0.83, depth - 1);
      sprig(next - 0.065, r + length, length * 0.83, depth - 1);
    }
  }
  for (let i = 0; i < 12; i++) sprig((i - 5.5) * 0.192, 0, 0.22 + 0.047 * rand(), 5);
  line("M301 248Q310 280 278 293Q301 286 325 295L299 274", "#832c43", 10);
  line("M305 249L304 281L315 288", "#da6962", 4);
}
export const invertebrates = { anemone, fan, jelly };
