const ink = "#192632",
  cream = "#fff7da",
  yellow = "#ffc52a";
function scales({ c, line, grain, mask }, body) {
  mask(body, () => {
    const path = new Path2D();
    for (let y = 60; y < 280; y += 8) {
      for (let x = 193 + (y % 16); x < 480; x += 15) {
        path.moveTo(x, y - 6);
        path.quadraticCurveTo(x + 10, y, x, y + 6);
      }
    }
    c.strokeStyle = "#ffffec40";
    c.lineWidth = 1;
    c.stroke(path);
    line("M124 153Q241 66 455 148", "#fffde533", 5);
  });
  grain(body);
}
function fin(p, shape, color, x, y, u, v, du, dv, n, weight = 2) {
  const { paint, line, mask } = p;
  paint(shape, color, ink, weight);
  mask(shape, () => {
    for (let i = 0; i < n; i++) line(`M${x} ${y}L${u + du * i} ${v + dv * i}`, i % 2 ? "#ffffe782" : "#55331665", 1.3);
  });
}
function clownfish(p) {
  const { paint, line, wash, mask, eye } = p;
  const orange = wash(193, 86, 173, 237, "#b93818", "#f56610", "#ff911e", "#fcd055");
  fin(
    p,
    "M195 104L203 64L220 72L236 53L253 63L271 50L291 68Q336 29 391 81L402 136Z",
    orange,
    282,
    150,
    183,
    40,
    9,
    0,
    28,
    6,
  );
  fin(p, "M306 192Q344 276 396 242Q414 228 400 203Z", orange, 332, 190, 334, 284, 6, -4, 17, 6);
  fin(p, "M406 143Q518 74 518 166Q511 246 405 187Z", orange, 387, 166, 540, 96, 0, 7, 20, 8);
  fin(p, "M196 219Q208 271 268 253L242 214Z", orange, 195, 213, 203, 273, 7, 0, 11, 7);
  const body = "M78 175Q126 82 235 78C323 73 366 128 438 139Q424 166 437 193C345 209 318 249 214 238Q116 228 89 188Z";
  paint(body, orange, ink, 3);
  mask(body, () => {
    const bars =
      "M146 76Q184 126 151 231L196 242Q221 152 193 72Z M272 57Q307 128 253 141Q289 159 272 256L319 248Q355 157 320 63Z M388 112Q409 165 388 216L415 215Q438 162 415 121Z";
    paint(bars, wash(152, 75, 160, 229, "#82abb8", cream, "#fcf8ed", "#add2d3"), ink, 7);
  });
  scales(p, body);
  fin(p, "M206 158Q249 122 280 164Q293 211 224 197Z", orange, 207, 155, 296, 132, 0, 6, 15, 5);
  line("M137 198Q154 188 144 157M79 175Q100 182 110 174", ink, 2);
  eye(126, 151, 14);
}
function tang(p) {
  const { paint, line, wash, mask, eye } = p;
  const blue = wash(260, 45, 251, 266, "#12175e", "#2657cb", "#1f84d6", "#75d9e6");
  fin(p, "M392 146Q469 137 535 76Q491 163 535 237Q452 174 391 181Z", yellow, 396, 164, 562, 64, 0, 8, 25, 11);
  fin(p, "M140 95C225 -1 391 46 408 131L363 130Z", blue, 295, 163, 118, -2, 12, 1, 32, 5);
  fin(p, "M204 228Q312 321 410 200L392 166Z", blue, 303, 149, 177, 291, 14, 0, 21, 5);
  const body =
    "M81 178Q105 126 140 95C224 36 320 68 383 120Q407 141 451 140L451 187Q394 183 355 215C233 286 115 229 81 178Z";
  paint(body, blue, ink, 3);
  mask(body, () => {
    paint(
      "M86 132Q198 33 348 116C416 139 376 191 460 180L415 203Q383 178 339 193Q252 225 221 155Q283 186 333 151C355 125 253 76 86 151Z",
      ink,
    );
    paint("M428 138L481 134L488 192L428 188Q454 155 428 138", yellow);
    line("M383 165L421 162", "#b2e8ec", 2.8);
  });
  scales(p, body);
  fin(
    p,
    "M189 158Q238 151 274 191Q258 206 214 194Z",
    wash(200, 175, 270, 177, "#285291", ink, yellow),
    189,
    159,
    290,
    171,
    0,
    4,
    11,
  );
  line("M81 178L106 179M167 148Q186 180 162 197", ink, 2);
  eye(131, 139, 12);
}
function fusilier(p) {
  const { paint, line, wash, mask, eye } = p;
  const gold = wash(293, 66, 298, 155, "#d3771c", "#eca519", "#ffe24b");
  fin(p, "M422 149Q510 121 556 75Q548 122 496 165L560 231Q483 189 425 183Z", gold, 425, 167, 591, 43, 0, 9, 24);
  fin(p, "M172 117L210 65L246 82L266 79Q320 106 404 120L401 144Z", gold, 214, 123, 204, 33, 14, 2, 17);
  fin(p, "M270 204L353 242L407 184Z", "#aad7d7", 278, 190, 343, 258, 6, -3, 13);
  fin(p, "M180 207L234 246L227 209Z", "#adc8ce", 184, 211, 221, 257, 4, 0, 6);
  const body = "M47 169Q185 50 382 125Q408 138 464 144L465 187Q401 184 322 212C203 246 101 214 47 169Z";
  paint(body, wash(211, 90, 211, 235, "#1d5c75", "#4188a6", "#8dd2d9", "#fffbee", "#abccca"), ink, 2);
  mask(body, () => paint("M46 150Q225 119 302 132L500 165L496 58L104 35Z", gold));
  scales(p, body);
  line("M135 139Q172 170 133 201M47 169L84 168", ink, 2);
  fin(p, "M151 169Q205 156 251 201L168 188Z", "#477c9088", 148, 170, 263, 183, 0, 4, 6);
  eye(106, 153, 14);
}
function bannerfish(p) {
  const { paint, line, wash, mask, eye } = p;
  fin(p, "M355 178L459 141Q442 187 468 233L359 212Z", yellow, 321, 196, 490, 116, 0, 6, 23);
  fin(p, "M282 113Q396 80 403 163L374 197Z", yellow, 274, 149, 349, 46, 6, 5, 18);
  paint("M195 123C215 91 229 29 240 16L248 65C274 26 411 24 522 64C366 39 284 62 271 135Z", cream, "#787756", 1.8);
  const body = "M102 206L147 181Q187 105 247 81Q308 83 392 171L397 212Q335 252 307 288Q221 232 160 224L113 217Z";
  paint(body, wash(250, 75, 253, 264, "#98b5bd", cream, "#e1e6c9", "#8eabb5"), ink, 2);
  mask(body, () =>
    paint(
      "M159 117L228 64Q211 180 290 268L232 258Q166 152 159 117M238 58Q263 166 346 258L400 211Q328 122 329 60ZM126 171L147 219L172 227L150 152Z",
      ink,
    ),
  );
  scales(p, body);
  fin(p, "M212 186Q269 152 291 166L237 207Z", "#ecd073ba", 212, 189, 320, 139, -2, 6, 10);
  paint("M189 218L256 292L249 231Z", ink);
  line("M105 210L128 208M188 168Q213 201 188 215", ink, 2);
  eye(164, 178, 11);
}
export const fish = { clownfish, tang, bannerfish, fusilier };
