export const pier = [
  [18, 24, 82, 105],
  [15, 27, 105, 113],
];
export const breakwater = [
  [-35.6, -30.4, 85, 98],
  [-39, -27, 98, 111],
];

export const harborLights = [-1, 1].flatMap((side) => [
  ...[85.46, 91.5, 97.57].map((z) => [-33 + side * 2.37, z]),
  [-33 + side * 5.77, 110.67],
  ...[82.45, 93.5, 105.28].map((z) => [21 + side * 2.75, z]),
  [21 + side * 5.75, 111.97],
]);
