import { cut, line, joint, oval, puppet, ink, cream, gold, white, pink, beat, blink, eye, turn } from "./motion-cut.js";
const vermilion = "#e84723",
  tangerine = "#ff852b",
  aqua = "#6edcca",
  blue = "#2374a3",
  ocean = "#16477c";
const glass = [
  cut("M0 15Q14 -41 71 -58Q93 -66 83 -35Q81 -19 69 3Q67 10 53 14Q68 33 54 39Q52 56 40 52Q30 67 16 54Q7 48 0 15Z", ink),
  cut("M6 14Q18 -16 40 -31L48 -22Q31 -4 6 14ZM11 15L52 -19L63 -13L61 -6ZM14 17L61 -2L58 6L53 10Z", tangerine),
  cut(
    "M17 5L30 -14L40 -25L40 -19ZM22 10L50 -14L51 -9ZM14 21L49 14L54 23L51 29ZM11 23L47 32L39 42L32 40ZM9 26L29 43L24 48L17 45Z",
    vermilion,
  ),
  cut("M16 0L35 -30L23 -20ZM42 -35L54 -42L58 -34L50 -29ZM54 -24L63 -29L63 -20Z", gold),
  line("M72 -44L75 -48M71 -28L75 -35M69 -16L71 -20M68 -6L68 -8M58 33L57 34M24 53L26 54", cream, 4),
  oval(62, -44, 4, 3, white),
  oval(42, 46, 5, 3, aqua),
  oval(56, -3, 4, 3, cream),
].join("");
export function butterfly(t = 0) {
  const wings = [-1, 1].map((s) => {
    const flap = beat(t, 24, 0.25) + 0.25 * beat(t, 4);
    const span = 0.64 + 0.28 * flap + 0.047 * s * beat(t, 5);
    return joint(`scale(${s * span.toFixed(3)} 1) ${turn(6 * flap)}`, glass);
  });
  return puppet(
    joint(
      `scale(.5) ${turn(8 * beat(t, 5))}`,
      ...wings,
      line("M0 -2Q0 -26 -16 -37M0 -2Q0 -26 16 -37", ink, 3.2),
      oval(-16, -37, 3, 4, ink),
      oval(16, -37, 3, 4, ink),
      oval(0, 16, 6, 29, ink),
      oval(0, -5, 7, 8, ink),
      line("M0 6V16M0 24V26", aqua, 3),
    ),
  );
}
function fluke(t) {
  return joint(
    `translate(72 23) ${turn(12 * beat(t, 3) - 6)}`,
    cut(
      "M-32 4Q41 -6 58 -50C34 -46 9 -64 13 -102Q61 -96 70 -73Q94 -108 138 -87Q130 -46 83 -47Q64 45 -29 69Z",
      blue,
      ink,
      6,
    ),
    cut("M-18 28Q55 6 72 -61Q89 -101 134 -86Q107 -50 79 -53Q61 40 -17 63Z", ocean),
    cut("M18 -97Q55 -92 67 -72Q43 -89 26 -76Z", aqua),
    line("M25 -83Q42 -82 59 -63M83 -69Q94 -85 123 -86", "#68c4c7", 4),
    line("M12 3Q30 -3 40 -17M-3 8L1 7", aqua, 5),
  );
}
function spray(t) {
  const drops = [];
  for (let i = -2; i <= 2; i++) {
    const f = (t * 0.6 + 2 + Math.abs(i) * 0.135) % 1;
    const x = -70 + i * (3 + 26 * f),
      y = -71 - 4 * f * (1 - f) * (94 - 13 * Math.abs(i));
    const w = +(Math.sin(f * Math.PI) * (0.84 + 0.1 * Math.abs(i))).toFixed(3);
    drops.push(
      joint(
        `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${w}) ${turn(i * 20 + (f - 0.5) * 250)}`,
        cut("M0 16C-2 7 -17 -6 -7 -15C6 -24 17 -7 0 16", aqua, ink, 3),
        oval(-3, -9, 3, 5, white),
      ),
    );
  }
  return drops.join("");
}
function flipper(t) {
  return joint(
    `translate(-24 55) ${turn(16 * beat(t, 4, 1))}`,
    cut("M-16 -2Q-23 48 55 70Q103 81 113 55Q60 43 43 -5Q19 -25 -16 -2", ocean, ink, 6),
    cut("M-11 0Q4 44 90 49Q41 30 40 -3Q17 -18 -11 0", blue),
    cut("M-12 12Q9 57 102 61Q85 79 32 58Q0 47 -12 12", aqua),
    line("M20 27L25 30M36 34L43 36", white, 5),
  );
}
export function whale(t = 0) {
  return puppet(
    joint(
      "translate(7 6) scale(.5)",
      spray(t),
      fluke(t),
      cut(
        "M-252 18C-243 -95 -89 -122 1 -51Q35 -36 63 -61Q76 -43 59 -22Q88 10 124 -4Q112 40 80 74Q34 134 -127 128Q-246 122 -252 18Z",
        blue,
        ink,
        6,
      ),
      cut("M-244 8Q-220 -77 -91 -80Q-3 -67 47 -12L-30 -53Q-169 -108 -244 8", aqua),
      cut("M-247 28Q-201 61 -78 36Q28 16 90 0L122 -3Q109 39 92 60Q66 89 13 101Q-224 172 -247 28", ocean),
      cut("M-239 62Q-183 110 -63 58Q-5 29 50 93Q17 125 -105 125Q-205 125 -239 62", cream),
      line("M-176 88Q-158 112 -125 122M-131 82Q-114 111 -74 122M-87 73Q-72 105 -34 115", "#e8ab75", 4),
      line("M-247 44Q-218 95 -155 68M-168 62L-147 69", ink, 6),
      oval(-159, 46, 17, 7, pink),
      eye(-121, 18, aqua, blink(t, 1.7), -3),
      line("M-141 -16Q-127 -26 -113 -20", ocean, 5),
      line("M-211 -19L-204 -26M-185 -37L-174 -42M-159 -49L-155 -50", white, 6),
      oval(-37, -11, 14, 9, "#44abb9"),
      oval(-12, 6, 11, 7, "#44abb9"),
      oval(12, -4, 7, 5, "#44abb9"),
      flipper(t),
    ),
  );
}
function fins(t) {
  return [
    joint(
      `translate(77 0) ${turn(10 * beat(t, 6))}`,
      cut("M-7 0Q48 -55 97 -51Q60 -15 75 6L89 55Q31 57 -13 11Z", vermilion, ink, 5),
      cut("M10 -9Q55 -49 92 -48L68 -30L62 -12L44 -12L5 1ZM0 10L59 26L69 21L85 51L53 44Z", cream),
      line("M28 1L62 -7M33 11L60 17", gold, 5),
    ),
    joint(
      turn(8 * beat(t, 7), -14, 53),
      cut("M-33 46Q-15 103 44 85L29 46Z", tangerine, ink, 5),
      line("M-6 60L6 78M11 54L26 76", cream, 4),
    ),
    cut("M-99 -35Q-38 -120 49 -40L22 -9Z", vermilion, ink, 5),
    line("M-57 -61L-37 -30M-27 -62L-12 -28M-5 -54L13 -24", gold, 5),
  ].join("");
}
function scales() {
  let scales = "";
  for (let i = 0; i < 4; i++)
    for (let j = -1; j <= 1; j++) {
      const c = (i + j) % 3 === 0 ? cream : gold;
      scales += joint(
        `translate(${55 - 29 * i} ${(i ? 31 : 24) * j + 8 * (i % 2)}) scale(${i ? 1 : 0.77})`,
        cut("M-12 -16Q20 0 -12 16Q1 0 -12 -16", c),
      );
    }
  return scales;
}
export function koi(t = 0) {
  return puppet(
    joint(
      "translate(-1 -4) scale(.5)",
      fins(t),
      cut("M-176 8Q-156 -60 -66 -64Q17 -70 105 -9Q115 8 100 18Q41 72 -75 63Q-161 57 -176 8", cream, ink, 5),
      cut("M-95 -56Q-15 -78 70 -24Q83 -4 44 41Q-11 65 -78 57Q-26 -14 -95 -56", vermilion),
      cut("M-46 19Q22 -9 26 -41Q0 -49 -29 -50Q-10 -21 -46 19M43 -28Q69 -13 62 10L0 41Z", tangerine),
      scales(),
      cut("M-162 -14Q-131 -57 -81 -60Q-58 -54 -52 -25Q-97 -46 -122 -10Z", vermilion),
      line("M-176 8Q-157 22 -141 8M-86 -22Q-67 -2 -83 23", ink, 4),
      eye(-120, -4, gold, blink(t, 0.21), -2),
      oval(-121, 27, 13, 6, pink),
      joint(
        `translate(-60 11) ${turn(16 * beat(t, 5))}`,
        cut("M0 0Q0 49 56 49Q42 8 0 0", gold, ink, 5),
        line("M14 15L38 36", vermilion, 4),
      ),
    ),
  );
}
