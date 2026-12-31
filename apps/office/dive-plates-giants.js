const navy = "#142a39",
  ivory = "#fff1cc";
function manta({ c, paint, spot, line, eye, wash, grain, mask, rand }) {
  c.translate(312, 167);
  c.rotate(-0.115);
  c.translate(-300, -160);
  line("M298 193C301 291 408 316 498 266", navy, 3);
  line("M298 211C308 294 421 303 501 264", "#3f656a", 1);
  const back =
    "M300 68C264 57 244 64 213 78C147 106 82 56 15 28C24 62 83 131 122 152C169 176 213 160 264 202Q285 224 300 211Q322 225 337 204C380 169 399 199 477 175C524 160 569 121 587 73C536 97 473 118 426 107C386 97 363 62 300 68Z";
  paint(back, wash(272, 35, 292, 210, "#091d33", "#293c56", "#315970", "#143144", "#091c2d"), navy, 2);
  mask(back, () => {
    for (let i = 0; i < 44; i++) {
      const n = i * 3;
      line(`M265 ${65 + n} Q131 ${136 + n * 0.44} ${6 + n} ${4 + n * 1.2}`, "#99dae21a", 1.5);
      line(`M332 ${90 + n} Q470 ${162 + n * 0.43} ${581 - n} ${55 + n * 1.18}`, "#9ac7df21", 1.4);
    }
    paint(
      "M250 66Q287 104 264 141C247 121 220 104 180 100L217 72Z M337 70Q304 105 329 142Q365 112 408 119L379 80Z",
      wash(300, 84, 298, 138, "#bcd1ce", "#e5e9d4", "#d8e5e400"),
    );
    for (let i = 0; i < 110; i++) spot(214 + rand() * 176, 89 + rand() * 115, rand() * 2.4, rand() * 1.4, "#a1d5d15e");
    line("M294 94Q308 127 299 199", "#94d5e654", 2);
    line("M45 84C155 225 192 114 266 208M347 198Q400 164 452 181Q537 177 592 101", "#a4d6cd8e", 5);
  });
  grain(back);
  for (let i = 0; i < 2; i++) {
    c.save();
    if (i) {
      c.translate(600, 0);
      c.scale(-1, 1);
    }
    paint(
      "M272 82Q239 77 246 44Q252 15 245 12C266 13 259 38 269 52Q272 61 292 69Z",
      wash(245, 30, 270, 30, "#192742", "#588295", "#203452"),
      navy,
      1.5,
    );
    paint("M257 31Q253 14 245 12Q262 8 266 32L276 56Q260 54 257 31", ivory, navy);
    eye(239, 77, 4);
    c.restore();
  }
  line("M269 60Q300 55 332 61", "#edf4dd", 3);
  paint("M294 184Q306 176 314 219L298 213Z", wash(296, 198, 314, 199, "#729a9d", navy), navy);
}
function flippers({ paint, mask, spot, rand, wash }) {
  const fins =
    "M204 128C182 78 299 23 402 13Q424 12 399 27Q305 66 274 124Z M350 120Q434 84 463 114Q454 136 396 162Z M367 200Q431 241 466 227Q452 199 404 178Z M213 175C161 236 279 300 392 304Q420 306 398 291Q290 242 274 193Z";
  paint(fins, wash(170, 6, 290, 270, "#bf973d", "#6e793c", "#465838", "#9d8947"), "#3f4f39", 3);
  mask(fins, () => {
    for (let i = 0; i < 750; i++)
      spot(173 + rand() * 300, rand() * 310, rand() * 9, rand() * 5, rand() > 0.3 ? "#3c44299c" : "#f4cc75a6", -0.42);
  });
}
function scute(p, x, y, rx, ry, tilt) {
  const { c, paint, mask, line, wash, rand } = p;
  c.save();
  c.translate(x, y);
  c.rotate(tilt);
  c.scale(rx / 54, ry / 44);
  const piece = "M-53 -4L-32 -36L12 -43Q38 -40 53 -8L40 27L-5 43L-40 27Z";
  paint(piece, wash(-43, -32, 44, 32, "#576231", "#b3843e", "#795032", "#403924"), "#f5d887", 3);
  mask(piece, () => {
    for (let i = 0; i < 65; i++) {
      const a = rand() * 6.28;
      line(
        `M${24 + rand() * 3} ${rand() * 8}Q${30 * Math.cos(a)} ${20 * Math.sin(a)} ${90 * Math.cos(a)} ${80 * Math.sin(a)}`,
        rand() < 0.5 ? "#391f1580" : "#ffde8568",
        rand() * 2.6,
      );
    }
  });
  c.restore();
}
function turtle(p) {
  const { c, paint, line, spot, eye, wash, mask, grain } = p;
  c.translate(296, 160);
  c.rotate(0.055);
  c.translate(-296, -160);
  flippers(p);
  const head = "M217 131Q178 144 159 129Q105 109 90 155Q104 203 162 183Q178 176 208 185Z";
  paint(head, wash(140, 116, 140, 190, "#462f1f", "#a09a50", "#d2b862", "#f6da92"), "#354838", 2);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) spot(127 + 18 * j, 137 + i * 17, 8, 7, "#4b452b", 0.25);
  eye(111, 141, 6);
  eye(111, 169, 6);
  line("M96 152Q105 157 96 160", "#533321", 2);
  const shell = "M185 155C185 34 362 42 439 140Q464 159 439 177C352 268 185 263 185 155Z";
  paint(shell, wash(324, 54, 323, 250, "#97834d", "#f1dd99", "#766138", "#d8b677"), "#314832", 3);
  mask(shell, () => {
    for (let i = 0; i < 32; i++) {
      const a = (i * Math.PI) / 16;
      line(`M306 159L${306 + 160 * Math.cos(a)} ${159 + 115 * Math.sin(a)}`, "#634321", 2);
    }
    for (const side of [-1, 1])
      for (let i = 0; i < 4; i++) scute(p, 226 + i * 54, 157 + side * (i < 3 ? 54 : 41), 37, 33, side * (1 - i) * 0.23);
    for (let i = 0; i < 5; i++) scute(p, 223 + i * 48, 157, 29, 40 - 4 * i, 0.04);
  });
  grain(shell);
}
export const giants = { manta, turtle };
