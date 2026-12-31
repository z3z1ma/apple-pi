// The specimens share a plate size, not a silhouette. Work from a cutting's
// attachment point upwards; rotated details have their own local ink axes.
const jade = ["#184944", "#23826b", "#aabf54"],
  pine = ["#183e46", "#206057", "#559a76"],
  gold = ["#bd491a", "#ff9820", "#ffe26c"],
  rose = ["#a51936", "#fb4533", "#ff9570"],
  blush = ["#da285a", "#ffa4a9", "#fff2cf"],
  violet = ["#33246e", "#6e5fcc", "#bfa7ed"],
  ink = "#263e37",
  rib = "#f6de89",
  pollen = "#ffcc39";

function stream(n) {
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Cloudy pigment at several scales, then tooth of the paper. Reuse a
// transparent sheet over the painted pixels only; never read back a plate.
let paper;
function tissue() {
  const tile = document.createElement("canvas");
  tile.width = 420;
  tile.height = 500;
  // Keep the grain in software: the first and subsequent impressions
  // sample the same pixels, without a cold GPU readback.
  const c = tile.getContext("2d", { willReadFrequently: true });

  const noise = stream(901);
  const layer = document.createElement("canvas");
  const brush = layer.getContext("2d", { willReadFrequently: true });
  for (const size of [25, 63, 156, 420]) {
    layer.width = layer.height = size;
    const image = brush.createImageData(size, size),
      data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 255;
      data[i + 1] = 246;
      data[i + 2] = 204;
      data[i + 3] = (noise() - 0.5) * 118;
      if (!data[i + 3]) {
        data[i] = 12;
        data[i + 1] = 17;
        data[i + 2] = 50;
        data[i + 3] = (noise() - 0.5) * 126;
      }
    }
    brush.putImageData(image, 0, 0);
    c.drawImage(layer, 0, 0, 420, 500);
  }
  return tile;
}

// Separate the growth and pigment streams so omitting surface detail
// in the index never changes the pose or silhouette of a specimen.
function brushes(c, r, pigment) {
  const thumbnail = c.canvas.width < 420;
  function at(x, y, angle, sx, sy, draw) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(sx, sy);
    draw();
    c.restore();
  }
  function line(path, color = ink, width = 1.2) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke(typeof path === "string" ? new Path2D(path) : path);
  }
  function stem(d, w = 6) {
    line(d, "#364c35", w);
    line(d, "#7e8f40", w * 0.67);
    line(d, "#efd875", w * 0.17);
  }
  function dot(x, y, w, h, color, a = 0) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, w, h, a, 0, 7);
    c.fill();
  }
  // Translucent pigment pool, broken light, offset dry-point edge.
  function wash(d, colors, x, y, w, h) {
    const p = new Path2D(d),
      g = c.createLinearGradient(x + w * 0.26, y + h, x + w * 0.68, y);
    colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col));
    c.fillStyle = g;
    c.fill(p, "evenodd");
    if (thumbnail) return;
    c.save();
    c.clip(p, "evenodd");
    for (let i = 0; i < 15; i++)
      dot(
        x + pigment() * w,
        y + pigment() * h,
        w * (0.05 + pigment() * 0.26),
        h * (0.04 + pigment() * 0.25),
        i % 3 ? "#fff8c50e" : "#15243d10",
        pigment() - 0.5,
      );
    line(p, "#23103927", 4);
    c.restore();
    at(pigment() - 0.5, pigment() - 0.5, 0, 1, 1, () => line(p, "#30223792", 1.25));
  }
  function leaf(x, y, a, width, length, colors = jade) {
    at(x, y, a, width / 100, length / 200, () => {
      const shape = "M0 0C-67 -33 -65 -116 0 -200C14 -154 109 -74 0 0Z";
      wash(shape, colors, -51, -200, 102, 200);
      if (thumbnail) return;
      c.clip(new Path2D(shape));
      line("M0 0Q-17 -105 0 -197", rib, 2.3);
      for (let i = 1; i <= 10; i++) {
        const y0 = -i * 15,
          dx = -8 * Math.sin(i * 0.26),
          span = 59 * Math.sin((i + 1) * 0.225);
        for (const s of [-1, 1])
          line(`M${dx} ${y0}q${s * span * 0.7} -12 ${s * span} -38`, i % 3 ? "#f5e9a38e" : "#17352c7c", 1.15);
      }
    });
  }
  function petal(a, w, h, colors, round = false) {
    at(0, 0, a, w / 100, h / 150, () => {
      wash(
        round
          ? "M0 0C-38 -38 -69 -123 -37 -143Q-25 -158 -5 -146C84 -183 46 -28 0 0Z"
          : "M0 0C-62 -30 -67 -74 -8 -150C3 -128 98 -55 0 0Z",
        colors,
        -52,
        -152,
        104,
        152,
      );
      if (thumbnail) return;
      for (let i = -8; i <= 8; i++) {
        const hue = i % 2 ? "#fff9ce59" : "#68243a33";
        line(`M0 -3 Q${i * 8} -81 ${i * 2 - 3} ${-115 - 10 * Math.cos(i)}`, hue, 0.61);
      }
      for (let i = -2; i <= 2; i++)
        line(`M0 -2Q${i * 24} -76 ${i * 6 - 2} -119`, i % 2 ? "#fffbcb8a" : "#77204655", 1.7);
    });
  }
  return {
    at,
    line,
    stem,
    dot,
    wash,
    leaf,
    petal,
    r,
    thumbnail,
    mask: (shape) => c.clip(new Path2D(shape), "evenodd"),
  };
}

const artists = {};
export function plate(canvas, species, seed) {
  let n = 91;
  for (const ch of seed) n = Math.imul(n, 31) + ch.charCodeAt(0);
  const r = stream(n);
  const c = canvas.getContext("2d");
  c.save();
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.scale(canvas.width / 420, canvas.width / 420);
  c.lineJoin = c.lineCap = "round";
  c.translate(210, 250);
  c.rotate((r() - 0.5) * 0.14);
  c.scale(r() > 0.5 ? 0.955 : -0.955, 0.955);
  c.translate(-210, -250);
  artists[species](brushes(c, r, stream(n + 1)));
  if (canvas.width >= 420) {
    paper ??= tissue();
    c.globalCompositeOperation = "source-atop";
    c.globalAlpha = 0.62;
    c.drawImage(paper, 0, 0);
  }
  c.restore();
}

function heart({ wash, line, at, dot, r, thumbnail }, colors, flower = false) {
  // A single heart-shaped blade, from the sinus down to the drip tip.
  wash(
    "M0 0 C-34 -58 -109 -32 -109 34 C-109 117 -37 115 8 194 C25 154 151 88 102 0 C76 -49 30 -44 0 0Z",
    colors,
    -110,
    -34,
    222,
    227,
  );
  for (const s of [-1, 1])
    at(0, 0, 0, s, 1, () => {
      line(
        "M0 0Q44 -34 78 -15 M1 2Q59 -17 94 8 M4 10Q63 12 99 44 M7 33Q66 43 93 71 M9 58Q59 71 81 88 M11 88Q48 91 59 111 M11 115Q38 123 39 135 M12 139Q21 142 28 151",
        flower ? "#ffd3a688" : "#b0d07b9c",
        1.65,
      );
      if (thumbnail) return;
      for (let i = 0; i < 35; i++) {
        const x = 14 + r() * 46,
          y = 14 + r() * 90;
        line(`M${x} ${y}l${6 + r() * 14} ${6 + r() * 7}`, i % 3 ? "#fff9c62c" : "#1c243833", 0.9);
      }
    });
  line("M-1 0Q20 74 8 188", flower ? "#f97760" : rib, 3.3);
  line("M0 2Q13 73 7 185", "#421d265c", 1.6);
  if (!flower) return;
  line("M-98 9Q-89 -25 -47 -26 M70 92Q90 76 91 53", "#ffd6bdac", 5);
  line("M1 0Q-11 -34 -19 -94", "#923e22", 16);
  line("M1 0Q-11 -34 -19 -94", "#ffe5a0", 13);
  if (thumbnail) return;
  for (let i = 0; i < 35; i++)
    for (let j = 0; j < 4; j++)
      dot(-4 - i * 0.59 + j * 2.95, -i * 2.7 - j * 0.42, 1.5, 1.6, j === 0 ? "#ca8235" : "#fff9cd");
}
artists.anthurium = (b) => {
  const { at, stem } = b;
  stem("M211 465 Q164 336 95 256 M212 453 Q287 251 322 221", 6);
  at(93, 254, -0.34, 0.7, 0.7, () => heart(b, jade));
  at(321, 220, 0.33, 0.71, 0.81, () => heart(b, pine));
  stem("M211 468 C199 342 163 301 182 136", 9);
  stem("M211 461 Q215 375 276 332", 5);
  at(276, 333, 0.38, 0.58, 0.51, () => heart(b, rose, true));
  at(182, 136, -0.26, 1.16, 1.05, () => heart(b, rose, true));
};

artists.monstera = ({ wash, line, at, stem, dot, r, mask, thumbnail }) => {
  stem("M187 467 C268 366 144 226 191 107", 14);
  at(191, 107, -0.2, 1, 1, () => {
    for (const side of [-1, 1])
      at(0, 0, 0, side, side > 0 ? 1 : 0.93, () => {
        const edge = `M-2 0 C38 -88 122 -75 143 -25 Q92 -44 66 -21 Q172 -25 176 31 Q101 5 51 20 Q180 32 170 95 Q103 57 50 65 Q192 108 148 164 Q112 130 44 110 Q163 169 119 203 Q96 165 44 156 Q129 202 90 238 Q68 214 36 199 Q86 245 49 268 L16 233 Q43 273 0 303Z`;
        const pores =
          " M23 -4 C51 -34 60 -15 33 -6Z M30 40 C74 32 90 53 49 46Z M24 81 C52 80 62 103 34 91Z M20 126 C46 128 54 146 26 134Z M12 162 C41 169 47 189 19 172Z";
        wash(edge + pores, side > 0 ? jade : pine, 0, -61, 181, 364);
        mask(edge + pores);
        line(
          "M0 1Q34 -49 108 -43 M0 8Q103 -20 161 14 M0 26Q112 32 159 75 M1 58Q58 76 143 144 M0 103Q51 117 117 185 M0 145Q42 166 84 228 M0 186Q31 211 51 252 M1 228L22 270",
          "#d0da83",
          2.2,
        );
        if (thumbnail) return;
        for (let i = 0; i < 62; i++) {
          const y = -86 + i * 5.5;
          line(`M8 ${y}q81 ${y * 0.32 - 45} 170 ${y * 0.65 - 18}`, i % 3 ? "#fff7ce45" : "#132e3477", 0.65);
        }
        for (let i = 0; i < 110; i++) {
          const x = 15 + r() * 98;
          dot(x, r() * 170 + x * x * 0.001, 0.5 + r(), 0.5, "#fff8c599");
        }
      });
    line("M0 2Q-2 86 0 291", rib, 6);
    line("M3 3Q1 111 0 296", "#23372eaa", 1.4);
  });
};

artists.bird = ({ stem, line, leaf, at, wash, petal }) => {
  stem("M215 462 Q165 374 104 320 M216 462 Q280 384 303 352");
  leaf(105, 321, -0.35, 84, 226, pine);
  leaf(302, 353, 0.49, 90, 176);
  stem("M211 465 Q190 344 221 223", 12);
  at(207, 217, 0.13, 1, 1, () => {
    petal(-0.72, 42, 170, gold);
    petal(0.49, 29, 169, gold);
    wash("M-20 8 C-1 -73 -77 -86 -32 -198 C-29 -134 36 -135 13 3Z", gold, -50, -198, 64, 213);
    line("M-1 1Q-8 -67 -34 -137 M-8 -58Q-51 -88 -34 -175", "#fff3a28f", 3);
    wash(
      "M-9 4Q38 -20 27 -99 Q61 -86 52 -58 L157 -128 Q103 -54 13 8Z",
      ["#21205c", "#374fc7", "#8bc1fb"],
      0,
      -120,
      138,
      125,
    );
    line("M12 -2L130 -103", "#dccaf8", 2);
    wash(
      "M-108 -9Q-59 -7 -7 0 Q25 6 182 -64 C97 -4 71 53 10 37 Q-18 34 -108 -9Z",
      ["#164342", "#217361", "#a3b945", "#ff7351"],
      -108,
      -64,
      290,
      105,
    );
    line("M-101 -8Q-33 -3 2 1T178 -61", "#ec4822", 5);
    line("M-73 -2Q38 40 135 -39", "#ffbc49", 1.8);
    for (let i = 0; i < 12; i++) line(`M${i * 4 - 27} 7l21 ${11 + i}`, "#25473a8a");
  });
  leaf(215, 451, -0.85, 63, 192);
};

artists.passionflower = ({ at, petal, stem, line, dot, r, leaf }) => {
  stem("M164 468C282 403 110 267 253 153Q321 63 259 28", 7);
  stem("M203 345Q122 351 95 307 M208 388Q238 356 310 362 M218 198Q150 55 133 102", 4);
  line(
    "M169 462Q240 450 288 417C363 369 374 463 320 454C267 445 328 398 336 436M272 126Q307 53 340 66C434 107 327 166 324 114C319 75 366 100 345 119",
    "#5a723e",
    2.4,
  );
  leaf(96, 309, -0.97, 46, 93);
  leaf(96, 309, -0.07, 49, 125, pine);
  leaf(96, 309, -1.96, 39, 73, pine);
  leaf(305, 362, 0.43, 47, 127);
  leaf(305, 362, 1.13, 39, 88, pine);
  leaf(305, 362, -0.36, 44, 77, pine);
  leaf(280, 85, -0.95, 55, 112);
  leaf(138, 106, -1.28, 66, 119, pine);
  at(218, 206, 0.12, 1, 0.91, () => {
    for (let i = 0; i < 10; i++) petal(i * 0.6283, 72, 147 - r() * 13, ["#588364", "#d8dbc4", "#fffef4"], true);
    dot(0, 0, 80, 80, "#392566");
    dot(0, 0, 66, 66, "#fffbdd");
    dot(0, 0, 46, 46, "#8e2959");
    for (let i = 0; i < 84; i++)
      at(0, 0, i * 0.0748, 1, 0.91 + r() * 0.17, () => {
        line(`M-4 -71C-9 -87 20 -88 1 ${-94 - r() * 23}`, "#44389e", 3.1);
        line("M-3 -58 Q-2 -68 -5 -76", "#e9dcff", 3.4);
        line("M0 -38L-3 -57", "#31265e", 3.7);
        line("M1 -20L0 -36", "#ebadae", 2.2);
      });
    dot(0, 0, 24, 24, "#4b3749");
    dot(0, 0, 21, 21, "#afbd44");
    for (let i = 0; i < 5; i++)
      at(0, 0, i * 1.2566, 1, 1, () => {
        line("M0 0Q10 -22 4 -39", "#a1b652", 6);
        dot(5, -40, 13, 5, "#763524", 0.37);
        dot(5, -42, 12, 4, pollen, 0.37);
      });
    for (let i = 0; i < 3; i++)
      at(0, 0, i * 2.0944 + 0.85, 1, 1, () => {
        line("M0 0L0 -23", "#faf0a7", 5);
        dot(0, -23, 7, 5, "#ab3256");
      });
    dot(0, 0, 9, 9, "#dbdda5");
  });
};

artists.lotus = ({ at, petal, stem, line, dot, r, wash }) => {
  stem("M218 465Q196 363 222 224 M208 406 Q117 356 83 225", 6);
  at(84, 227, -0.39, 1, 1, () => {
    petal(0, 57, 112, blush);
    petal(0.24, 28, 83, jade);
    petal(-0.18, 33, 70, pine);
  });
  at(219, 367, 0.08, 1, 0.48, () => {
    wash(
      "M-182 -12C-187 -100 -128 -185 -58 -153C0 -194 55 -161 79 -136C134 -170 208 -34 160 11C177 54 104 116 61 109Q-2 153 -72 99Q-148 117 -183 37Q-188 17 -182 -12Z",
      jade,
      -181,
      -170,
      368,
      307,
    );
    for (let i = 0; i < 22; i++)
      at(0, 0, i * 0.267 - 1.4, 1, 1, () => line(`M0 0q-23 -69 0 ${-129 + r() * 23}`, "#c0da8eab", 2.8));
    for (let i = 0; i < 4; i++) {
      const x = 50 + i * 15,
        y = 42 + r() * 18;
      dot(x, y, 7, 7, "#184438");
      dot(x, y - 2, 6, 6, "#d2eed8");
      dot(x - 1, y - 5, 3, 3, "white");
    }
  });
  at(231, 254, 0.19, 0.93, 1, () => {
    for (let i = -3; i <= 3; i++) petal(i * 0.41, 103, 201 - Math.abs(i) * 15, blush);
    dot(0, -43, 50, 28, "#d8403d");
    for (let i = 0; i < 61; i++) {
      const x = r() * 111 - 56,
        y = -78 - r() * 32 + Math.abs(x) * 0.52;
      line(`M0 -30L${x} ${y}`, pollen, 2);
      dot(x, y, 2.8, 4, "#d77315");
      dot(x, y - 2, 2.5, 3, "#ffdf58");
    }
    for (const s of [-1, 1]) {
      petal(s * 1.69, 94, 178, blush);
      petal(s * 1.14, 96, 139, blush);
      petal(s * 0.62, 80, 105, ["#af2446", "#ff7296", "#ffcac0"]);
    }
    petal(0, 87, 69, blush);
  });
};

artists.wisteria = ({ at, stem, line, dot, r, leaf, wash }) => {
  line("M32 35Q134 31 208 65T381 91", "#63412c", 12);
  line("M32 35Q134 31 208 65T381 91", "#be9147", 5);
  stem("M238 82Q320 87 337 173 M113 45Q69 59 67 142", 4);
  leaf(70, 120, -0.6, 44, 84);
  leaf(73, 99, 0.84, 48, 83, pine);
  leaf(65, 119, -2.85, 54, 122);
  leaf(313, 118, 0.61, 48, 99, pine);
  leaf(319, 138, 2.54, 51, 108);
  leaf(289, 98, 1, 43, 90);
  function floret() {
    wash("M0 0Q-5 15 -3 26C-27 58 24 65 9 32L2 0Z", violet, -13, 0, 29, 60);
    wash("M0 19C-22 -13 -44 29 -12 44Q4 49 20 39C40 27 23 -8 0 19Z", ["#483482", "#8978d7", "#e6d1f7"], -30, 7, 61, 36);
    line("M-13 20L-3 34M9 17L1 33", "#fae6fb93", 2);
    dot(0, 32, 5, 3, "#ffdf66");
  }
  function cluster(x, y, a, scale) {
    at(x, y, a, scale, scale, () => {
      stem("M0 0Q-17 234 3 341", 4);
      for (let i = 0; i < 12; i++) {
        const f = 1.05 - i * 0.055;
        for (const s of [-1, 1]) at(-5, 38 + i * 25, s * (0.43 + r() * 0.91) * f, f, f, floret);
      }
      for (let i = 12; i >= 0; i--) {
        const f = 1 - i * 0.053;
        at(-7 + r() * 10, 28 + i * 25, r() - 0.5, f, f, floret);
      }
    });
  }
  cluster(312, 113, 0.11, 0.67);
  cluster(120, 57, 0.12, 0.77);
  cluster(216, 73, -0.078, 1.1);
  leaf(222, 76, 2.12, 56, 122);
  leaf(154, 58, -2.91, 58, 101, pine);
  leaf(172, 62, 1.41, 63, 165);
};

artists.fern = ({ at, stem, line, leaf, dot, r }) => {
  function frond(x, y, a, scale) {
    at(x, y, a, scale, scale, () => {
      for (let i = 1; i <= 17; i++) {
        const u = i / 18,
          w = 9 + 9 * (1 - u),
          h = 11 + 64 * Math.sin(0.75 + u * 2.32);
        for (const s of [-1, 1])
          leaf(
            -16 * Math.sin(Math.PI * u),
            -i * 14 + (s === 1 ? 5 : 0),
            s * (1.39 - u * 0.84 + r() * 0.12),
            w,
            h,
            s === 1 ? jade : pine,
          );
      }
      stem("M0 0Q-32 -141 0 -246", 4);
      leaf(0, -241, 0.16, 12, 34);
    });
  }
  stem("M188 467 Q173 352 101 284 M194 467Q259 393 300 345");
  frond(102, 285, -0.25, 0.74);
  frond(296, 351, 0.34, 0.82);
  // Sample the unfurling crozier once. The tiny leaves emerge directly
  // from the same spiral as the stem, tapering towards its centre.
  const coil = new Path2D("M186 462C277 313 161 254 161 123");
  for (let i = 0; i <= 150; i++) {
    const a = i * 0.063,
      d = 74 - 6.8 * a;
    const x = 235 - Math.cos(a) * d,
      y = 123 - Math.sin(a) * d;
    coil.lineTo(x, y);
    if (i < 86 && i % 3 === 0) leaf(x, y, a - 1.98, 16 - i * 0.095, 45 - i * 0.35);
  }
  line(coil, "#27402b", 20);
  line(coil, "#749636", 17);
  line(coil, "#d4bc51", 7);
  at(2, 0, 0, 1, 1, () => line(coil, "#f9df7a", 1.8));
  for (let i = 0; i < 90; i++) {
    const a = r() * 7.4,
      d = 75 - 6.8 * a + r() * 7;
    dot(235 - Math.cos(a) * d, 123 - Math.sin(a) * d, 1.1, 0.87, "#685422");
  }
  frond(206, 419, -0.94, 0.69);
  frond(206, 433, 0.82, 0.67);
};
