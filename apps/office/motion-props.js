import { cut, line, oval, ink, cream, gold, white, puppet, joint, turn, beat } from "./motion-cut.js";
const vermilion = "#ef4533",
  wine = "#a52a3c",
  bronze = "#bd5222",
  sun = "#ffe270",
  teal = "#11a8a3";
const glint = "M0-11Q1-1 8 0Q1 1 0 11Q-1 1-8 0Q-1-1 0-11";

function parasol() {
  const hook = "M0-86V74C0 94 25 93 25 75";
  const valance =
    "M-107-7C-97-60-54-80 0-82Q89-81 107-7Q101 2 87-9Q76 6 56-7Q31 10 9-6Q-17 7-40-8Q-69 3-80-10Q-97-2-107-7Z";
  return puppet(
    line(hook, ink, 10),
    line(hook, bronze, 6),
    line("M-1-75V75Q1 87 13 86Q21 86 24 74", gold, 4),
    line("M-1 4V37", white, 1.5),
    oval(25, 73, 5.8, 5.8, ink),
    oval(25, 72, 4, 4, sun),
    cut(valance, wine, ink, 4),
    cut(
      "M-105-11C-89-64-54-76 0-81C54-79 90-59 104-12Q95-9 86-17Q72-3 56-15Q36 1 9-14Q-15-3-40-16Q-62-6-78-17Q-90-11-105-11",
      vermilion,
    ),
    cut(
      "M-104-11Q-83-74-1-80Q-55-72-80-11Q-94-6-104-11M-39-9Q-25-68 0-81Q21-70 10-7Q-13 5-39-9M56-8Q53-69 0-81Q68-72 87-10Q75 4 56-8",
      cream,
    ),
    cut(
      "M-102-14Q-68-74-7-78Q-54-64-74-30Q-91-23-102-14M-34-21Q-21-66 0-78Q12-62 6-24Q-14-17-34-21M59-20Q55-49 31-68Q67-50 75-24Z",
      white,
    ),
    cut("M-70-26Q-51-68-3-79Q-35-61-41-31ZM17-36Q18-60 9-74Q36-56 43-37Z", "#ff7450"),
    line("M-105-13Q-98-8-79-15Q-68-2-40-13Q-15 1 10-11Q30 4 56-12Q76 1 87-14Q98-5 105-11", gold, 2.4),
    line("M-80-10Q-59-72 0-81Q-28-68-40-8M9-6Q20-71 0-81Q52-70 56-7M87-9Q66-73 0-81", "#bf4527", 1.6),
    cut("M-17-77Q-7-82-5-89Q0-96 5-89Q7-83 17-77L8-74L1-76L-9-74Z", gold, ink, 2.5),
    oval(-1, -87, 2.5, 3, white),
    [
      [-80, -10],
      [-40, -8],
      [9, -6],
      [56, -7],
      [87, -9],
    ]
      .map(([x, y]) => joint(`translate(${x} ${y})`, cut("M0-3L4 1L0 8L-4 1Z", gold, ink, 1.6)))
      .join(""),
    joint("translate(31 -24) rotate(-10)", cut(glint, sun)),
    joint("translate(-57 -28) skewX(-25) scale(.8)", cut(glint, sun)),
  );
}

function canvas() {
  return [
    line("M-91 39L-6-69L92 39M-6-83V38", ink, 3),
    line("M-6-81V39", gold, 1.3),
    cut("M-10-68C-16-42-55-27-77 21L-10 17Z", cream, ink, 3),
    cut("M-11-27L-51-15L-42-24L-11-37ZM-11-14L-59-5L-54-12L-11-22ZM-11 16L-74 19L-68 10L-11 5Z", vermilion),
    cut("M1-62C43-31 57-29 78 23Q32 12 1 22Q23-14 1-62", white, ink, 3.5),
    cut(
      "M5-56Q34-35 44-26Q32-30 15-29ZM16-23Q36-24 52-17L62-4Q42-13 15-10ZM14-4Q48-6 67 4L75 20Q39 11 5 19Z",
      vermilion,
    ),
    cut("M9-53Q24-18 11 17L25 14Q30-18 9-53", "#b852443d"),
    line("M1 24L81 25M-80 23L-6 20", ink, 3),
    cut("M-6-80Q-23-94-42-83L-31-79L-42-69Q-21-79-6-70Z", vermilion, ink, 2.5),
    oval(-6, -85, 4, 4, gold),
    line("M-23-83L-20-76", cream, 3),
  ].join("");
}
function petrel() {
  return puppet(
    canvas(),
    cut("M-60 50L-49 26L-6 24L21 45Z", cream, ink, 3),
    line("M-53 27L-8 25", bronze, 4),
    cut("M-45 31H-32V42H-50ZM-25 31H-12L-7 41H-25Z", ink),
    cut("M-96 36Q15 51 100 30L72 77Q-8 89-80 77Z", "#183855", ink, 4),
    cut("M-88 43Q8 59 93 37L83 51Q16 74-81 58Z", teal),
    cut("M-82 68Q-9 77 80 61L70 76Q6 86-78 76Z", vermilion),
    line("M-98 36Q12 51 102 30", ink, 8),
    line("M-98 35Q12 50 102 29", gold, 4),
    line("M-70 65Q-2 74 78 58", sun, 2),
    [-32, -7, 18, 43]
      .map((x, i) =>
        joint(
          `translate(${x} ${55 - i * (i - 1) * 0.65})`,
          oval(0, 0, 7, 7, ink),
          oval(0, 0, 5.3, 5.3, gold),
          oval(0, 0, 3, 3, ink),
        ),
      )
      .join(""),
    cut(
      "M-104 76Q-85 81-70 72Q-53 84-36 77Q-11 86 8 76Q21 81 43 74Q66 77 78 62Q85 67 104 61Q90 80 62 82Q-44 103-104 76",
      "#6dd9c9",
    ),
    line("M-102 76Q-85 81-70 72Q-53 84-36 77Q-11 86 8 76Q21 81 43 74Q66 77 78 62Q85 67 104 61", white, 4),
  );
}
function orange() {
  return puppet(
    cut("M7-30Q-22-70-59-51Q-44-12 7-30", teal, ink, 4),
    cut("M7-30Q-25-26-54-49Q-36-21 7-30", "#165764"),
    line("M-44-47L-23-40", sun, 3),
    line("M5-17Q3-44 25-62", ink, 8),
    line("M5-17Q3-44 25-62", bronze, 4),
    cut("M8-27Q49-54 57-22Q26-7 8-27", "#6eb043", ink, 4),
    cut("M2-28C-60-51-80 55-8 64C63 74 81-43 2-28", "#e86222", ink, 4),
    cut("M2-28C-34-39-61-4-44 30Q-19 64 32 34Q56-15 24-26Z", "#ff9f1d"),
    line("M-36 3Q-31-12-21-14", sun, 7),
    oval(-38, 13, 3, 4, white),
    line("M-7-22L3-18L14-23", bronze, 3),
    line("M28 31h1M20 37h1M34 24h1M30 43h1M43 20h1", bronze, 3),
  );
}
function bell() {
  return puppet(
    line("M-10-43C-26-74 25-74 10-43", ink, 12),
    line("M-10-43C-26-74 25-74 10-43", gold, 5),
    cut("M-53 31Q-36 21-35-14C-34-58 33-57 35-14Q36 19 53 31L58 41H-58Z", gold, ink, 4),
    cut("M-31 16Q-26-45 4-39Q-13-31-12 14Z", sun),
    cut("M18-36Q35-27 32-8Q31 10 50 30L21 27Q27-3 18-36", bronze),
    line("M-33 6Q-2-1 33 6M-44 25Q0 14 44 25", ink, 3),
    line("M-25-13Q-23-23-17-26", white, 5),
    oval(0, 40, 59, 13, ink),
    oval(0, 40, 55, 10, gold),
    oval(0, 41, 49, 7, wine),
    oval(0, 51, 15, 15, ink),
    oval(0, 51, 11, 11, bronze),
    oval(-4, 54, 5, 4, gold),
    [-27, -9, 9, 27]
      .map((x) => joint(`translate(${x} ${10 + Math.abs(x) * 0.1})`, cut("M0-5L5 0L0 5L-5 0Z", ink)))
      .join(""),
  );
}
function sparkle(t = 0) {
  return puppet(
    [
      [-36, -30, 1.8],
      [33, 28, 2],
      [-37, 29, 1.1],
      [45, -34, 1],
      [-3, 0, 3.2],
      [16, -59, 0.6],
      [-15, 55, 0.9],
      [58, -5, 0.6],
      [-57, 6, 0.7],
    ]
      .map(([x, y, s], i) =>
        joint(
          `translate(${x} ${y}) scale(${(s * (0.69 + 0.31 * beat(t, 4, i * 2))).toFixed(2)})`,
          cut(glint, sun, bronze, 1.2),
          joint("scale(.56)", cut(glint, white)),
        ),
      )
      .join(""),
  );
}
function petals(t = 0) {
  return puppet(
    Array.from({ length: 14 }, (_, i) => {
      const u = (t / 5 + i / 14) % 1,
        x = Math.round(47 * beat(i, 7) + 10 * beat(u, 10, i)),
        y = Math.round(134 * u - 67);
      return joint(
        `translate(${x} ${y}) ${turn(95 * beat(u, 20, i) + i * 33)} scale(${Math.sin(u * Math.PI).toFixed(2)})`,
        cut("M0 11C-22-3-4-18 0-10C13-15 13 4 0 11", ["#f44e62", "#ff96a4", cream][i % 3], wine, 1.4),
        line("M0 9L2 1", white, 1.8),
      );
    }).join(""),
  );
}
export const props = [
  { id: "parasol", label: "Parasol", w: 220, h: 188, static: true, svg: parasol },
  { id: "petrel", label: "Petrel", w: 214, h: 186, static: true, svg: petrel },
  { id: "sparkle", label: "Glitter", w: 140, h: 140, svg: sparkle },
  { id: "petals", label: "Petals", w: 140, h: 140, svg: petals },
  { id: "orange", label: "Orange", w: 140, h: 140, static: true, svg: orange },
  { id: "bell", label: "Bell", w: 140, h: 140, static: true, svg: bell },
];
