import { names, plates } from "./telescope-sky-atlas.js";

// Favour things one can find by following the chart: the line through
// two stars, the corner shared by two figures, the colour of a neighbour.
const stories = {
  Canopus:
    "Second only to Sirius in apparent brightness at night. The two lie about 36° apart, almost on one meridian.",
  "Rigil Kentaurus":
    "Alpha Centauri A. Its companion Toliman is so close on the sky that the two share a point at this scale.",
  Toliman: "Alpha Centauri B, the orange companion of Rigil Kentaurus. Their orbit takes about 80 years.",
  Capella:
    "Two yellow giants shine together at the top of the charioteer’s pentagon. Look south for Elnath at its base.",
  Procyon: "The name means ‘before the dog’. At mid-northern latitudes it rises before Sirius, the Dog Star.",
  Achernar: "The end of the river. Follow Eridanus upstream across the southern sky to Cursa, near Rigel in Orion.",
  Hadar: "Follow a line from Rigil Kentaurus past Hadar to find the Southern Cross. The pair are called the Pointers.",
  Spica: "Trace the curve from the Big Dipper’s handle through Arcturus, then continue on to this blue star in Virgo.",
  Pollux: "An orange giant with a known planet. Compare its colour with the blue-white light of its twin Castor.",
  Fomalhaut: "A bright, isolated star at the mouth of the Southern Fish. A great belt of dust circles it.",
  Mimosa: "The eastern end of the short bar of the Southern Cross. Its light, like that of Acrux, is blue-white.",
  Regulus:
    "At the foot of the Sickle in Leo. Turn on the grid: the Sun’s path passes within half a degree of this star.",
  Gacrux: "A red giant at the head of the Southern Cross. Contrast its warm light with the blue stars below it.",
  Shaula:
    "One of the stars at the scorpion’s sting. Zoom in to see its neighbour Lesath, then follow the tail to Antares.",
  Bellatrix: "A hot blue star. Draw a line eastward across Orion’s shoulders to the cool red supergiant Betelgeuse.",
  Elnath: "The tip of the bull’s northern horn also makes a corner of the pentagon of Auriga, the charioteer.",
  Alioth:
    "The brightest star of the Big Dipper. It sits in the handle between Megrez at the bowl and the double star Mizar.",
  Alkaid: "The end of the Big Dipper’s handle. Follow the bend back through Mizar and Alioth to find the bowl.",
  Dubhe:
    "Start at Merak, on the outer wall of the Dipper’s bowl. Continue through Dubhe about five times that distance to Polaris.",
  Merak: "One of the northern Pointers. Follow the outer wall of the Big Dipper through Dubhe and on to Polaris.",
  Mirfak: "The brightest member of a loose family of stars in Perseus. Look for a scattering of companions around it.",
  Mirach:
    "Halfway from Alpheratz to Almach along the chain of Andromeda. Search northwest of Mirach for the Andromeda Galaxy.",
  Alpheratz: "An unusual corner: part of the Great Square of Pegasus but formally in the constellation Andromeda.",
  Alcyone:
    "The brightest of the Seven Sisters. Look east for the close pair Atlas and Pleione, named for their parents.",
  Maia: "The eldest of the Seven Sisters in Greek myth. Look for the little triangle Maia makes with Taygeta and Electra.",
  Merope: "A blue star near the southern edge of the Pleiades, which lends its name to a bright reflection nebula.",
  Saiph: "Across Orion’s feet from Rigel. Like the three stars of the belt it is a luminous blue supergiant.",
  Sadr: "The centre of the Northern Cross. Trace its long arm from Deneb through Sadr to Albireo.",
  Thuban:
    "Earth’s pole moves as its axis precesses. Around 2800 BCE this star was closer to the north celestial pole than Polaris.",
  Mira: "The wonderful one. Its pulsations can take it from naked-eye brightness to invisibility over a cycle of about eleven months.",
  Betelgeuse: "A red supergiant on the hunter’s shoulder. Compare its ember colour with Rigel at the opposite foot.",
  Rigel: "Blue supergiant at Orion’s foot. Above it, three stars in a line mark the hunter’s belt.",
  Alnilam: "The centre of Orion’s belt. Extend the line southeast to Sirius or northwest to Aldebaran.",
  Mintaka: "The western end of the belt lies within half a degree of the celestial equator.",
  Alnitak: "Just south of this hot multiple star, a cloud of dust silhouettes the Horsehead Nebula.",
  Sirius: "The brightest star in the night sky. Its faint companion is a white dwarf.",
  Polaris:
    "A Cepheid variable near the north celestial pole. Turn the chart in right ascension and watch how little it moves.",
  Mizar: "The bend of the Big Dipper’s handle. Look closely for its fainter neighbour Alcor.",
  Alcor: "The naked-eye companion of Mizar. The two are separated by about a fifth of a degree.",
  Aldebaran: "The orange eye of the bull sits in front of the V-shaped Hyades, much nearer to us than the cluster.",
  Vega: "A corner of the Summer Triangle, along with Deneb and Altair. Look for the small harp beside it.",
  Deneb: "At the tail of the swan, looking down the Milky Way toward Albireo at the beak.",
  Altair: "A rapidly spinning star, wider around the equator than from pole to pole.",
  Antares: "The red heart of the scorpion. Its name compares its colour with that of Mars.",
  Acrux: "At the foot of the Southern Cross. Extend the line from Gacrux through here toward the south celestial pole.",
  Arcturus: "Follow the curve of the Big Dipper’s handle outward to find this orange giant.",
  Algol: "An eclipsing system. Every 2.87 days the light dips as one star passes in front of another.",
  Castor: "One of the twins, but a family in itself: six stars in three close pairs.",
  Albireo: "A favourite double through small telescopes, with contrasting gold and blue components.",
};
const clouds = [
  [
    "Orion Nebula",
    "Orion",
    83.822,
    -5.391,
    4,
    "M42 · A stellar nursery in the sword below the belt. At its heart is the Trapezium cluster.",
  ],
  [
    "Pleiades",
    "Taurus",
    56.75,
    24.12,
    1.6,
    "M45 · The Seven Sisters. Their blue light scatters off interstellar dust. Zoom in to separate the family.",
  ],
  [
    "Andromeda Galaxy",
    "Andromeda",
    10.685,
    41.269,
    3.4,
    "M31 · A spiral galaxy seen at a steep angle. Its light has travelled about 2.5 million years.",
  ],
  [
    "Lagoon Nebula",
    "Sagittarius",
    270.925,
    -24.38,
    6,
    "M8 · A dark lane of dust divides this glowing region near the direction of the Galactic Centre.",
  ],
  [
    "Carina Nebula",
    "Carina",
    161.1,
    -59.87,
    1,
    "NGC 3372 · A vast cloud of glowing gas surrounding the eruptive stellar system Eta Carinae.",
  ],
  [
    "Omega Centauri",
    "Centaurus",
    201.697,
    -47.48,
    3.7,
    "NGC 5139 · Once catalogued as a star, this globular cluster contains millions of stars.",
  ],
  [
    "Beehive Cluster",
    "Cancer",
    130.1,
    19.67,
    3.1,
    "M44 · A hazy patch to the naked eye. Binoculars resolve a swarm of stars between the two donkeys of Cancer.",
  ],
  [
    "Hercules Cluster",
    "Hercules",
    250.422,
    36.46,
    5.8,
    "M13 · A globe of hundreds of thousands of stars on the western edge of the Keystone.",
  ],
  [
    "Double Cluster",
    "Perseus",
    35.1,
    57.14,
    3.7,
    "NGC 869 & 884 · Two young open clusters just below the W of Cassiopeia.",
  ],
];
function field() {
  const raw = atob(plates),
    word = (i) => raw.charCodeAt(i) * 256 + raw.charCodeAt(i + 1);
  let hip = 0;
  return Array.from({ length: raw.length / 7 }, (_, i) => {
    const j = i * 7,
      ra = (word(j + 1) * 360) / 65536,
      dec = (word(j + 3) * 180) / 65535 - 90,
      packed = word(j + 5),
      bv = packed & 63;
    hip += raw.charCodeAt(j);
    return { ra, dec, hip, mag: ((packed >> 6) - 200) / 100, bv: bv === 63 ? null : (bv - 10) / 20 };
  });
}
export function starTarget({ hip, ra, dec, mag, bv }, name = `HIP ${hip}`, group = "Hipparcos") {
  // Saturated red bin, rounded to the nearest 0.05 in the plate.
  const index = bv >= 2.6 ? "≥2.57" : `≈${bv?.toFixed(2)}`;
  const text =
    stories[name] ??
    (bv === null
      ? "No colour index in this catalogue."
      : `Colour index B−V ${index}. The smaller this number, the bluer the light.`);
  return { name, group, kind: "Star", ra, dec, mag, detail: `${text} · HIP ${hip}` };
}
export const stars = field();
export const targets = [
  ...clouds.map(([name, group, ra, dec, mag, detail]) => ({ name, group, kind: "Deep sky", ra, dec, mag, detail })),
  ...names.map(([i, name, group]) => starTarget(stars[i], name, group)).sort((a, b) => a.mag - b.mag),
];

// Geocentric chart, not a local horizon or an occultation prediction. Truncated
// lunar periodic terms (Meeus, Astronomical Algorithms ch. 47). Remove general
// precession in longitude to place both bodies on the fixed J2000 chart.
const rad = Math.PI / 180,
  sin = (x) => Math.sin(x * rad),
  cos = (x) => Math.cos(x * rad),
  wrap = (x) => ((x % 360) + 360) % 360;
function body(name, lon, lat, detail) {
  const ob = 23.43929,
    y = sin(lon) * cos(lat) * cos(ob) - sin(lat) * sin(ob),
    z = sin(lon) * cos(lat) * sin(ob) + sin(lat) * cos(ob);
  return {
    name,
    kind: name,
    group: "Solar System",
    mag: null,
    ra: wrap(Math.atan2(y, cos(lon) * cos(lat)) / rad),
    dec: Math.asin(z) / rad,
    detail,
  };
}
function lunar(d, m) {
  const t = d / 36525,
    D = 297.85019 + 12.19074912 * d - 0.001882 * t * t,
    p = 134.9634 + 13.06499295 * d + 0.008741 * t * t,
    f = 93.2721 + 13.22935024 * d - 0.003654 * t * t;
  const lon =
    218.31645 +
    13.17639648 * d -
    0.001579 * t * t +
    6.289 * sin(p) +
    1.274 * sin(2 * D - p) +
    0.658 * sin(2 * D) +
    0.214 * sin(2 * p) -
    0.185 * sin(m) -
    0.114 * sin(2 * f) +
    0.059 * sin(2 * D - 2 * p) +
    0.057 * sin(2 * D - m - p) +
    0.053 * sin(2 * D + p) +
    0.046 * sin(2 * D - m) +
    0.041 * sin(p - m) -
    0.035 * sin(D) -
    0.03 * sin(m + p) +
    0.0153 * sin(2 * D - 2 * f) -
    0.0125 * sin(p + 2 * f) +
    0.011 * sin(p - 2 * f) +
    0.0107 * sin(4 * D - p) +
    0.01 * sin(3 * p) +
    0.0085 * sin(4 * D - 2 * p) -
    0.0079 * sin(2 * D + m - p) -
    0.0068 * sin(2 * D + m) -
    0.0052 * sin(D - p) +
    0.005 * sin(D + m) +
    0.004 * sin(119.75 + 131.849 * t);
  const lat =
    5.128 * sin(f) +
    0.281 * sin(p + f) +
    0.278 * sin(p - f) +
    0.173 * sin(2 * D - f) +
    0.055 * sin(2 * D + f - p) +
    0.046 * sin(2 * D - f - p) +
    0.033 * sin(2 * D + f) +
    0.017 * sin(2 * p + f) +
    0.0093 * sin(2 * D + p - f) +
    0.0088 * sin(2 * p - f) +
    0.0082 * sin(2 * D - m - f) +
    0.0043 * sin(2 * D - 2 * p - f) +
    0.0042 * sin(2 * D + p + f) -
    0.0034 * sin(2 * D + m - f);
  return { lon, lat };
}
export function ephemeris(time = Date.now()) {
  // First-order TT correction (~0 s in 1900, ~70 s today). This and
  // the fixed mean Moon/Sun distance ratio suffice for a visual almanac.
  const ut = (Number(time) - Date.UTC(2000, 0, 1, 12)) / 86400000,
    d = ut + (60 + 0.00164 * ut) / 86400,
    m = 357.52911 + 0.98560028 * d,
    precession = d * 0.00003824;
  const solar = 280.46646 + 0.98564736 * d + 1.9146 * sin(m) + 0.02 * sin(2 * m);
  const { lon, lat } = lunar(d, m),
    angle = wrap(lon - solar),
    elongation = cos(angle) * cos(lat),
    illumination = (1 - elongation + 0.00257 * (1 - elongation * elongation)) / 2;
  // Name a quarter only within about half a day of its instant.
  const quadrant = Math.round(angle / 90),
    phaseIndex = Math.abs(angle - 90 * quadrant) < 6 ? 2 * quadrant : 1 + 2 * Math.floor(angle / 90);
  const phase = [
    "New Moon",
    "Waxing crescent",
    "First quarter",
    "Waxing gibbous",
    "Full Moon",
    "Waning gibbous",
    "Last quarter",
    "Waning crescent",
  ][phaseIndex % 8];
  const moon = body(
    "Moon",
    lon - precession,
    lat,
    `${phase} · ${Math.round(illumination * 100)}% illuminated. The bright limb faces the Sun.`,
  );
  const sun = body(
    "Sun",
    solar - precession,
    0,
    "Our star traces the ecliptic over a year. Never look at the Sun through an unfiltered telescope.",
  );
  return { sun, moon, phase, illumination };
}
