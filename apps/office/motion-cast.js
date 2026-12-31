import { cat } from "./motion-cats.js";
import { bird } from "./motion-bird.js";
import { butterfly, whale, koi } from "./motion-fauna.js";

export const cast = [
  { id: "tabby", label: "Marmalade", w: 184, h: 190, svg: (t = 0) => cat(t, false) },
  { id: "bird", label: "Pip", w: 188, h: 164, svg: bird },
  { id: "butterfly", label: "Monarch", w: 104, h: 86, svg: butterfly },
  { id: "tux", label: "Tuxedo", w: 184, h: 190, svg: (t = 0) => cat(t, true) },
  { id: "whale", label: "Baritone", w: 274, h: 178, svg: whale },
  { id: "koi", label: "Koi", w: 190, h: 110, svg: koi },
];

// Authored poses: seconds, x, y, scale, angle; ride also carries the canopy tilt.
function puppet(asset, path) {
  const keys = path.map(([t, x, y, s, r]) => ({ t, x, y, s, r, opacity: 1, ease: "smooth" }));
  return { id: asset, asset, text: "", color: "#fff3d6", keys };
}
// Keep the parasol an ordinary, separately editable piece of the film.
// Lay its handle in the paw in each drawing, taking both rotations into account.
function umbrella([t, x, y, s, r, tilt]) {
  const a = (r * Math.PI) / 180,
    b = (tilt * Math.PI) / 180;
  const size = 1.39 * s;
  const pawX = 69 * s,
    pawY = 3 * s,
    handleY = 71 * size;
  return [
    t,
    Math.round(x + pawX * Math.cos(a) - pawY * Math.sin(a) + handleY * Math.sin(b)),
    Math.round(y + pawX * Math.sin(a) + pawY * Math.cos(a) - handleY * Math.cos(b)),
    +size.toFixed(3),
    tilt,
  ];
}
export function opening() {
  const ride = [
    [0, 372, 289, 1.13, -9, 5],
    [0.9, 509, 349, 1, 8, 6],
    [2.1, 658, 246, 0.97, 11, 12],
    [3, 682, 224, 0.81, -2, 11],
    [4.6, 461, 200, 0.69, -17, -8],
    [5.8, 281, 263, 0.85, -9, 7],
    [6.7, 233, 337, 1.04, 0, 0],
    [7.4, 233, 337, 1.04, 0, 0],
    [8, 237, 344, 0.96, 3, 1],
    [9, 294, 257, 0.96, -14, 2],
  ];
  return {
    title: "Flying Lesson",
    bg: "pier",
    duration: 10,
    music: null,
    objects: [
      puppet("petrel", [
        [0, 817, 380, 0.56, -4],
        [5, 688, 380, 0.43, 5],
      ]),
      puppet("butterfly", [
        [0, 188, 164, 0.87, -28],
        [1.5, 294, 208, 0.74, 20],
        [3.6, 440, 333, 0.5, -22],
        [5, 648, 225, 0.63, 32],
        [7, 603, 107, 0.71, -12],
        [7.9, 475, 194, 0.56, 16],
        [8.6, 463, 348, 0.7, -14],
        [9.2, 225, 376, 0.68, -26],
        [9.7, 153, 216, 0.78, -37],
      ]),
      puppet("parasol", ride.map(umbrella)),
      puppet("tabby", ride),
      puppet("bird", [
        [0, 744, 225, 1.07, 10],
        [0.6, 819, 143, 0.82, -15],
        [1.2, 632, 67, 0.5, -16],
        [2.1, 367, 92, 0.53, -22],
        [3.4, 319, 212, 0.74, 9],
        [4.7, 210, 245, 0.85, -12],
        [5.3, 350, 380, 0.71, 14],
        [6, 541, 303, 1.02, 19],
        [7, 583, 232, 1.09, -12],
        [8.2, 574, 300, 1, 6],
        [9.4, 670, 164, 0.77, -12],
      ]),
    ],
  };
}
