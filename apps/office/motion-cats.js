import { cut, line, joint, oval, puppet, ink, cream, gold, white, beat, blink, eye, turn } from "./motion-cut.js";
const ginger = {
  fur: "#f48626",
  light: "#ffb343",
  shade: "#cb4929",
  stripe: "#9a352a",
  eye: "#53cfac",
  scarf: "#117782",
  silk: "#31c4be",
  knot: "#165175",
};
const tux = {
  fur: "#383249",
  light: "#564861",
  shade: "#201e36",
  stripe: "#171631",
  eye: "#febc37",
  scarf: "#c93750",
  silk: "#ff7864",
  knot: "#7d2447",
};
const biscuit = "#f6c487",
  rose = "#f8876b",
  toffee = "#ca6c49";
function mask(p) {
  return [
    cut(
      "M-105 -21Q-112 -58 -105 -119Q-102 -128 -93 -123Q-68 -110 -45 -86Q0 -100 43 -87Q74 -115 95 -124Q105 -128 106 -114Q111 -63 104 -22Q108 -13 109 3L118 8L106 17L115 27L101 30Q87 72 2 75Q-81 78 -101 33L-115 30L-106 19L-119 12L-108 6Z",
      p.shade,
      ink,
      5,
    ),
    cut(
      "M-104 10Q-107 -51 -100 -118L-48 -81Q-6 -95 44 -82L101 -118L101 -41Q118 40 61 53Q-14 87 -89 39L-102 18L-110 13Z",
      p.fur,
    ),
    cut("M-97 -56L-98 -114L-49 -76Q-77 -69 -97 -39ZM52 -76L100 -114L99 -47Q89 -73 52 -76", p.light),
    cut("M-91 -52L-93 -102Q-77 -94 -61 -76L-77 -72L-71 -68ZM65 -77L93 -103L92 -53L77 -69L81 -74Z", rose, p.stripe, 3),
    cut(
      "M-45 -81Q-36 -85 -27 -85L-27 -61Q-37 -61 -45 -81ZM-13 -89L12 -90Q6 -55 0 -51Q-7 -51 -13 -89ZM27 -86L45 -83Q41 -68 29 -61Z",
      p.stripe,
    ),
    cut(
      "M-105 -25Q-91 -20 -77 -8L-103 -9ZM-106 -1Q-90 2 -80 10L-107 15ZM104 -27L103 -11L79 -10Q91 -24 104 -27M106 -1L110 10L80 8Z",
      p.stripe,
    ),
    line("M-45 -75L-50 -74M17 -82L18 -77M-19 -78L-17 -73M54 -68L61 -63M-76 -52L-81 -47", cream, 3),
    cut("M-71 34Q-63 13 -29 12Q-8 9 0 -14Q9 10 29 12Q57 12 71 32C71 76 -69 86 -71 34", cream),
    oval(-75, 20, 12, 7, rose),
    oval(75, 20, 12, 7, rose),
    cut("M-29 40Q-9 38 0 29Q11 39 27 39Q5 74 -18 52Z", ink),
    cut("M-15 50Q-5 40 13 50Q0 60 -15 50", rose),
    line("M-33 36Q-16 46 0 29Q17 45 34 35M0 29V21", ink, 4.2),
    cut("M-14 14Q-4 8 12 12Q16 14 12 17L1 26Q-10 22 -14 14", p.stripe, ink, 3),
    line("M-7 14H1", rose, 2),
    line("M-54 17L-122 6M-60 25L-131 29M-57 35L-115 52M55 17L123 6M60 25L131 29M57 35L114 52", ink, 3.3),
    line("M-47 29h1M-39 23h1M-38 34h1M47 29h1M39 23h1M38 34h1", toffee, 4),
  ].join("");
}
function face(p, t) {
  const open = blink(t, 0.41),
    look = 2.6 * beat(t, 2, 0.36);
  return joint(
    `translate(-25 -53) ${turn(4.6 * beat(t, 3, -0.6))}`,
    mask(p),
    eye(-43, -17, p.eye, open, look),
    eye(43, -17, p.eye, open, look),
    line("M-64 -47Q-54 -56 -43 -52M39 -53Q54 -59 63 -50", p.stripe, 5),
  );
}
function tail(p, t) {
  return joint(
    turn(8 * beat(t, 2, -1), -58, 95),
    cut("M-54 82Q-129 116 -145 60C-150 36 -182 32 -191 56Q-207 102 -152 129Q-107 151 -42 111Z", p.shade, ink, 5),
    cut("M-57 85Q-127 119 -148 63L-183 69Q-172 142 -69 113Z", p.fur),
    cut(
      "M-102 95Q-120 111 -110 137L-131 134Q-138 109 -122 89ZM-134 83Q-153 81 -165 117L-179 102Q-168 78 -141 72Z",
      p.stripe,
    ),
    cut("M-189 76Q-198 36 -162 48Q-152 51 -148 64Q-163 60 -168 71L-172 65Q-182 68 -189 76", cream),
    line("M-185 59L-175 53", white, 5),
  );
}
function boots(p, t) {
  return [-1, 1]
    .map((side) =>
      joint(
        `translate(${-25 + side * 38} 93) scale(${side} 1) ${turn(-10 + 11 * beat(t, 6, side))}`,
        cut("M-28 0L-22 56Q-16 81 35 72Q58 70 50 43L31 28L27 -8Z", p.shade, ink, 5),
        cut("M-25 3L-19 50L26 42L22 -5Z", p.fur),
        cut("M-21 45Q-9 28 8 38Q23 27 36 37Q55 48 46 62Q39 74 -2 68Q-20 66 -21 45", cream),
        line("M14 68Q12 56 18 54M32 67Q28 58 32 53", toffee, 3),
        line("M0 42L6 43", white, 4),
      ),
    )
    .join("");
}
function collar(p, t) {
  return joint(
    `translate(-20 21)`,
    cut("M-64 -28Q7 7 61 -29L52 8Q5 32 -61 8Z", p.scarf, ink, 4),
    cut("M-55 -1Q0 14 50 -1L46 5Q0 23 -54 4Z", p.silk),
    joint(
      turn(-14 * beat(t, 4)),
      cut("M-7 19L-5 10Q0 4 7 11L8 19Q23 30 12 44Q2 55 -13 45Q-24 29 -7 19", gold, ink, 4),
      cut("M-15 34Q-6 40 16 31Q13 56 -8 45Z", "#e37b24"),
      line("M-15 31Q1 34 16 29M3 46L2 38", ink, 3),
      oval(2, 37, 4.7, 4.7, ink),
      oval(-6, 24, 6, 3, white),
    ),
  );
}
function coat(p, t) {
  return [
    cut("M-87 14Q-126 62 -87 112C-53 157 34 133 48 93Q69 43 27 -2Z", p.shade, ink, 5),
    cut("M-81 16Q-119 90 -57 119Q10 138 44 87Q54 46 25 13Z", p.fur),
    cut("M-62 20L-42 33Q-108 110 -22 123Q57 118 9 33L21 16Z", cream),
    line("M-44 107L-36 111M-25 115L-21 114", biscuit, 4),
    joint(
      turn(7 * beat(t, 3, 0.9), -77, 15),
      cut("M-78 7L-159 -8L-146 10L-172 26Q-122 43 -73 23Z", p.scarf, ink, 4),
      cut("M-128 1L-115 3L-119 29L-132 29Z", p.silk),
      cut("M-77 8L-95 25L-117 27L-112 8Z", p.knot),
    ),
    collar(p, t),
  ].join("");
}
function arms(p, t) {
  return [
    joint(
      turn(18 * beat(t, 4, -1), -85, 44),
      cut("M-80 24Q-92 12 -123 39Q-148 55 -130 81C-112 105 -64 76 -59 57", p.fur, ink, 5),
      cut("M-123 42Q-110 52 -100 81Q-135 96 -135 59Z", cream),
      line("M-133 63L-125 61M-130 75L-121 72", toffee, 3),
    ),
    cut("M17 47Q23 21 77 1L99 35Q68 85 37 83Q19 82 16 71", p.fur, ink, 5),
    cut("M46 21Q57 27 60 43L65 13ZM64 13L78 4L77 31Z", p.stripe),
    cut("M78 28Q60 14 78 -6Q80 -34 104 -27Q120 -42 132 -24Q151 -16 143 4Q131 33 97 38Q82 36 78 28", cream, ink, 5),
    line("M104 -27L100 -14M132 -24L123 -11M77 -4L90 2", toffee, 4),
    line("M103 27Q122 22 130 12", biscuit, 5),
  ].join("");
}
export function cat(t, dark) {
  const p = dark ? tux : ginger;
  const time = dark ? t + 1.27 : t;
  return puppet(
    joint("translate(13 3) scale(.5)", tail(p, time), boots(p, time), coat(p, time), face(p, time), arms(p, time)),
  );
}
