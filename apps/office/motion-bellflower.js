import { cut, line, oval, joint, cream, white, gold, turn } from "./motion-cut.js";

// The little hill town is seen across the water: coral tile, shaded shutters,
// and the same gold sun face and bell as in the square.
const depth = "#385373",
  clay = "#c05c4c",
  casein = "#ffebbe",
  peach = "#efaa7b",
  verdigris = "#30797a";
function belfry() {
  return joint(
    "translate(70 237)",
    cut("M-28-40H28V66H-28Z", peach),
    cut("M-28-40H-15V66H-28Z", clay),
    cut("M-27 64V36A19 19 0 0 1 11 36V64Z", casein),
    cut("M-23 64V38A15 15 0 0 1 7 38V64Z", depth),
    cut("M-30-32H30V18H-30ZM-28-39H28V-36H-28Z", casein),
    cut("M-30-32H-22V18H-30Z", clay),
    cut("M-21-29H25V15H-21Z", "#dc7251"),
    oval(2, -7, 21, 21, depth),
    oval(2, -7, 18.5, 18.5, gold),
    oval(2, -7, 16, 16, depth),
    Array.from({ length: 12 }, (_, i) => joint(`translate(2 -7) ${turn(30 * i)}`, cut("M-2-5L0-14L2-5Z", peach))).join(
      "",
    ),
    oval(2, -7, 6, 6, cream),
    line("M-4-15L2-7L10-11", depth, 2.8),
    oval(2, -7, 2.2, 2.2, gold),
    cut("M-24-77H25V-38H-24Z", casein),
    cut("M-24-77H-16V-38H-24Z", clay),
    cut("M-13-38V-56A16 16 0 0 1 19-56V-38Z", depth),
    cut("M-13-38V-43Q-5-54 16-47V-38Z", "#9edede"),
    line("M3-70V-60", clay, 3),
    joint(
      "translate(2 -55) rotate(25)",
      oval(0, 9, 3, 3, clay),
      cut("M-10 7Q-6 6-6-2A6 6 0 0 1 6-2Q6 6 10 7Z", gold),
      line("M-3-2V3", white, 2),
    ),
    cut("M-33-76L0-92L33-76Z", verdigris),
    cut("M-33-76L0-92L-17-76Z", depth),
    line("M-31-75H31M-34-35H34M-31 20H31", clay, 5),
    line("M-31-76H31M-34-36H34M-31 19H31", cream, 2.8),
    line("M0-91V-103", depth, 2),
    cut("M0-113L5-105L0-98L-5-105Z", gold),
    line("M-11-83L4-88L20-81", "#68ada2", 1.6),
  );
}
function villa(x, y, size, wall, roof) {
  return joint(
    `translate(${x} ${y}) scale(${size})`,
    cut("M-34-2H33V39H-34Z", wall),
    cut("M-34-2H-14V39H-34Z", "#9e4a486e"),
    cut("M-40 0L-24-14H21L40 0Z", roof),
    cut("M-40 0L-24-14H4L-14 0Z", "#81395575"),
    line("M-40 1H40M-13 26H32", casein, 3),
    cut("M-7 23V11A5 5 0 0 1 3 11V23ZM14 23V11A5 5 0 0 1 24 11V23ZM-29 9H-21V23H-29Z", depth),
    line("M-3 12V20M18 12V20", verdigris, 4),
    line("M-10 31H27", roof, 5),
    line("M-8 31H-4M5 31H9M18 31H22", cream, 5),
  );
}
function pine(x, y, h) {
  return joint(
    `translate(${x} ${y}) scale(${h / 100})`,
    cut("M-2 0V-16C-28-24-4-100 0-100C8-100 27-21 2-16V0Z", depth),
    cut("M-1-96Q24-32-3-23Q4-47-3-50Q7-71-1-96", "#328479"),
    cut("M4-75Q15-47 5-44Z", "#8db563"),
  );
}
export function village() {
  return [
    cut("M0 240Q28 228 76 251Q96 243 122 257Q186 250 234 290L310 317L0 333Z", "#689e86"),
    pine(14, 272, 88),
    pine(34, 275, 50),
    pine(154, 290, 72),
    pine(171, 298, 48),
    pine(240, 322, 57),
    villa(112, 268, 0.81, peach, clay),
    villa(209, 287, 0.84, casein, clay),
    belfry(),
    villa(8, 272, 1.21, "#e99962", "#c34c38"),
    villa(136, 285, 1.12, casein, "#d95136"),
    villa(266, 304, 0.71, "#ffe39d", "#d95a45"),
    pine(106, 329, 84),
    pine(94, 328, 51),
    pine(216, 333, 64),
    villa(56, 304, 1.02, peach, verdigris),
    villa(179, 309, 0.83, "#ffbe84", clay),
    cut(
      "M0 320L43 326Q51 300 77 319Q100 301 113 318Q133 306 150 328Q171 311 185 319Q192 304 204 315Q222 306 227 319Q238 311 244 324Q271 308 283 321Q307 314 325 328L370 342H0Z",
      verdigris,
    ),
    cut("M0 331L163 329L315 333L366 342L0 352Z", "#d88e68"),
    line("M0 331L173 329L315 333", cream, 4),
    cut(
      "M-4 344L11 335L47 337L57 340L78 335L119 341L148 338L160 342L201 337L215 341L259 336L284 341L312 338L337 342L364 337L393 345L232 347L151 352L89 348L-4 353Z",
      "#466c7d",
    ),
    line("M24 354H145M150 351L248 348M260 348L330 347M364 347H407", cream, 2),
  ].join("");
}

const timber = "#74413a",
  amber = "#c57042",
  mahogany = "#422f43",
  sand = "#ffd18a";
function post(x, y) {
  return joint(
    `translate(${x} ${y})`,
    cut("M-16 0L-15 113H15L16 0Z", amber, mahogany, 3),
    cut("M-15 0L-14 113H-5L-1 0Z", timber),
    line("M-8 11L-10 78M9 14L8 41M8 88L7 63", timber, 2),
    oval(0, 0, 17, 6, mahogany),
    oval(0, -1, 15.5, 5, sand),
    oval(0, -1, 10, 3, amber),
    oval(2, -1, 6, 1.5, sand),
    line("M-17 22Q2 28 17 16M17 24Q-1 30-17 28", timber, 7),
    line("M-17 21Q2 27 17 15M17 23Q-1 29-17 27", sand, 4),
  );
}
export function dock() {
  return [
    cut("M0 447H351V473H322V516L328 518L290 519V473H132V530H96V473H0Z", mahogany),
    cut("M0 439H362L360 462L0 466Z", amber, mahogany, 3),
    cut("M0 404L305 405L363 442L0 449Z", "#efaa5d", timber, 3),
    cut("M0 408L308 409L320 416L0 420ZM0 438L337 430L354 440L0 447Z", "#fabe6c"),
    line("M8 404L304 405L363 442L0 449M11 419L319 416M13 432L339 429", sand, 3.5),
    line(
      "M0 420L324 418M0 434L345 430M51 406L35 419M139 418L134 433M245 431L259 443M248 405L259 416M160 450V463M259 446V461",
      timber,
      2,
    ),
    line(
      "M91 411L127 410M99 415L161 414L130 412M0 429L87 426M17 442L93 439M161 425L211 423M193 426L234 425M191 439L164 441M281 438L320 436M146 456L106 457M178 456L226 455M307 451L353 450",
      amber,
      2,
    ),
    line(
      "M57 412h2M145 425h2M267 412h2M243 437h2M37 441h2M298 412h2M315 423h2M333 436h2M203 457h2M215 457h2",
      timber,
      3,
    ),
    post(31, 412),
    post(132, 414),
    post(311, 408),
    line("M-3 423Q20 437 45 433Q82 476 115 437", mahogany, 10),
    line("M-3 422Q20 436 45 432Q82 475 115 436", sand, 6),
    line("M-5 527Q46 523 59 529L96 526Q134 534 162 527M278 522Q304 517 323 521L340 519", cream, 3),
  ].join("");
}
const deep = "#133e4d";
function leafy(x, y, a, s = 1) {
  return joint(
    `translate(${x} ${y}) rotate(${a}) scale(${s})`,
    cut("M0 0Q14-25 42-13Q58-5 65 0Q22 35 0 0", deep, deep, 2),
    cut("M2-1Q18-26 47-9L61-1Q32 9 2-1", "#22806e"),
    cut("M21-12Q33-17 48-8Q29-14 15-6Z", "#65ac5a"),
    line("M2 0Q22 4 50-1", "#6ba963", 1.5),
  );
}
function citrus(x, y, s) {
  return joint(
    `translate(${x} ${y}) scale(${s})`,
    cut("M0-22C-39-28-32 25 1 25C32 25 34-26 0-22", "#ca4b25", deep, 3),
    oval(4, -1, 20, 21, "#fd921d"),
    cut("M-15-17L0-23L13-16L4-17L-2-13L-7-18Z", deep),
    line("M9-11Q18-9 18-1", "#ffe668", 4),
    oval(17, 6, 1.7, 2, cream),
    line("M-11 7h1M-15 3h1M-8 11h1M-10 1h1", "#dc5d16", 2),
  );
}
export function grove() {
  return [
    cut("M-10-10L197-10Q125 20 71 24Q26 40-10 88Z", deep),
    line("M-10 61Q57 6 212-11M65 18L120 45M-5 68L66 3", "#693738", 10),
    leafy(84, 15, 5, 1.4),
    leafy(20, 48, 78),
    leafy(79, 10, 124, 1.2),
    leafy(9, 59, 22, 0.82),
    leafy(111, 23, 45),
    citrus(20, 85, 0.86),
    citrus(109, 47, 1),
    leafy(61, 26, 12, 0.83),
    leafy(40, 23, 85),
    leafy(76, 4, -18, 1.3),
    leafy(86, 10, 34, 0.7),
    leafy(158, 1, 18, 0.85),
    leafy(200, -5, 9, 0.7),
    leafy(21, 42, -26),
    citrus(52, 7, 0.65),
    leafy(-12, 27, -23),
    joint(
      "translate(960 1) scale(-.94 .91)",
      cut("M-10-10L93-10Q25 12-10 75Z", deep),
      leafy(34, 0, 11),
      leafy(16, 26, 41),
      leafy(1, 48, 79),
      citrus(28, 40, 0.75),
      leafy(1, 20, -7),
      leafy(7, 15, 68),
    ),
  ].join("");
}
