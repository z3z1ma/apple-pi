import {
  cut,
  line,
  joint,
  oval,
  puppet,
  ink,
  cream,
  gold,
  pink,
  sea,
  white,
  beat,
  blink,
  eye,
  turn,
} from "./motion-cut.js";
const tide = "#124466",
  spray = "#80ebd0",
  deep = "#242c57",
  pool = "#15ada2",
  sun = "#fa8625",
  berry = "#ab3151";
// Nine separate die-cut feathers, pinned at the same point below the body.
const plume = [
  cut("M-9 -40L-32 -148Q-38 -174 0 -201Q37 -180 32 -146L9 -40Z", tide, ink, 4),
  cut("M-6 -42L-29 -149Q-35 -171 0 -198L0 -41Z", sea),
  cut("M-8 -80L-26 -149Q-32 -173 0 -186Q30 -168 25 -145L7 -79L0 -135Z", gold),
  cut("M0 -102C-13 -132 -42 -162 0 -179C37 -162 15 -129 0 -102", deep),
  cut("M0 -124C-20 -143 -19 -161 0 -169Q31 -149 0 -124", pink),
  cut("M-6 -137L5 -155L10 -144L0 -126Z", berry),
  oval(-6, -155, 5, 4, white),
  line("M0 -111V-66M-21 -105L-12 -90", spray, 3),
].join("");
function fan(t) {
  const spread = 14.4 + 1.65 * beat(t, 4) + 0.7 * beat(t, 16, 0.6);
  let tail = "";
  for (let i = 4; i >= 0; i--) {
    const size = 1.01 - i * 0.019;
    for (const s of i ? [-1, 1] : [1]) tail += joint(`${turn(i * s * spread)} scale(${size})`, plume);
  }
  return joint("translate(0 57)", tail);
}
function wings(t) {
  return [-1, 1]
    .map((s) =>
      joint(
        `translate(${s * 49} 39) scale(${s} 1) ${turn(34 * beat(t, 16, 0.78) + 8 * beat(t, 4))}`,
        cut(
          "M-5 -18Q45 -20 101 -57Q125 -68 109 -29Q109 -19 97 -12Q116 -8 97 13L85 19Q98 33 72 43L60 44Q66 72 0 54Z",
          tide,
          ink,
          5,
        ),
        cut(
          "M-2 -17Q44 -14 109 -56Q107 -20 70 -5Q91 -7 102 -9Q91 18 52 19Q69 21 86 21Q78 44 32 36L58 45Q57 63 5 49Z",
          pool,
        ),
        cut("M-6 -16Q41 -20 65 -26L43 -9L65 -10L42 6L57 7L38 18L44 25Q34 34 6 39Z", sea),
        line("M73 -23L94 -39M71 5L79 3M62 28L65 27M26 -3L33 -6", spray, 4),
      ),
    )
    .join("");
}
function crest() {
  return joint(
    "translate(-8 -51)",
    cut(
      "M0 0Q-17 -31 -39 -31Q-41 -46 -18 -41L-28 -55Q-5 -56 5 -31Q13 -53 29 -55L20 -40Q40 -47 47 -36Q21 -33 17 -4Z",
      pool,
      ink,
      4,
    ),
    cut("M8 -5Q-18 -35 6 -64Q29 -44 8 -5", gold, ink, 4),
    line("M8 -24Q2 -36 7 -46", sun, 5),
  );
}
function song(t) {
  const open = blink(t, -0.6),
    look = 3 * beat(t, 2, 3);
  return joint(
    `translate(0 -12) ${turn(8 * beat(t, 4, 2))}`,
    crest(),
    cut("M-76 7Q-82 -42 -36 -66Q5 -87 43 -62Q78 -40 75 12Q76 57 1 64Q-71 56 -76 7Z", tide, ink, 5),
    cut("M-73 3Q-61 -68 -15 -67Q39 -85 73 -9L69 18Q66 39 -3 49Q-67 37 -73 3Z", sea),
    cut("M-65 -20Q-41 -71 8 -66Q36 -66 58 -41L30 -50L38 -41L-2 -48L-27 -39L-24 -50Z", pool),
    cut("M-67 6Q-59 -33 -37 -33Q-8 -37 0 10Q7 -37 37 -33Q63 -29 68 5C64 37 44 40 0 48Q-61 43 -67 6", cream),
    eye(-36, -2, gold, open, look),
    eye(36, -2, gold, open, look),
    oval(-57, 20, 9, 5, pink),
    oval(57, 20, 9, 5, pink),
    line("M-56 -31Q-43 -41 -32 -38M33 -38Q43 -42 56 -34", tide, 4),
    joint(
      `translate(0 22) scale(1 ${(0.83 + 0.29 * beat(t, 16, 1)).toFixed(2)})`,
      cut("M-22 0Q0 48 22 0Z", berry, ink, 4),
      cut("M-12 8Q0 0 12 8Q1 25 -12 8", pink),
    ),
    cut("M-23 20Q0 -10 23 20L0 28Z", gold, ink, 4),
    cut("M0 7L20 19L0 25Z", sun),
    line("M-11 16L-5 12", white, 3),
  );
}
function feet(t) {
  return [-1, 1]
    .map((s) =>
      joint(
        `translate(${s * 26} 96) scale(${s} 1) ${turn(-12 + 14 * beat(t, 8, s))}`,
        cut("M-9 5V28L-16 41Q-13 50 -4 43L2 39Q13 50 15 39L11 34Q33 42 23 29L9 24L8 0Z", sun, ink, 4),
        line("M0 13V24L-9 35", gold, 5),
      ),
    )
    .join("");
}
export function bird(t = 0) {
  return puppet(
    joint(
      "scale(.5)",
      fan(t),
      feet(t),
      wings(t),
      cut("M-78 26Q-88 -7 -44 -27H44Q90 3 72 65Q55 129 0 122Q-66 123 -78 26Z", tide, ink, 5),
      cut("M-64 34Q-46 2 0 0Q44 3 62 42C66 140 -65 144 -64 34", sun),
      cut("M-61 45Q-44 19 8 29Q63 12 57 52Q41 121 -14 100Q-55 88 -61 45", gold),
      cut("M-61 41L-47 59L-37 51L-23 65L-18 58L0 70L18 58L23 65L37 51L47 59L61 41L0 14Z", cream),
      line("M-28 73Q-20 80 -16 74M11 76Q19 83 25 76M-7 87Q1 96 7 88", white, 4),
      song(t),
    ),
  );
}
