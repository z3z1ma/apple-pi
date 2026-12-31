// Cross-sections of the towpath: [Z, river edge X, town edge X]. The
// three cuts on the landward side are flush with the garden approaches.
export const deckY = 0.68;
export const sections = [
  [-30, -48.6, -46.2],
  [-29.1, -50.1, -44.9],
  [-27.5, -50.6, -44.25],
  [-26, -50.35, -44],
  [-22, -48.3, -44],
  [-20.1, -48.58, -44.48],
  [-19.6, -50.2, -44.75],
  [-18.65, -51.22, -45.16],
  [-17.1, -51.4, -45.5],
  [-15.55, -51.15, -45.72],
  [-14.4, -50.16, -45.78],
  [-14.1, -48.85, -45.72],
  [-11.6, -48.93, -44.91],
  [-8.5, -49.54, -44],
  [-4.2, -49.37, -44],
  [-3, -48.92, -44],
  [-2, -49.22, -44],
  [-1.5, -50.64, -44],
  [-0.7, -51.34, -44],
  [0.7, -51.34, -44],
  [1.5, -50.64, -44],
  [2, -49.22, -44],
  [3.3, -49.08, -44],
  [6.2, -49.98, -44],
  [8.1, -49.94, -44],
  [11.4, -49.05, -44],
  [13.35, -48.7, -44],
  [14.7, -49.17, -44.22],
  [15.1, -51.12, -44.37],
  [18.9, -51.12, -45.5],
  [19.3, -49.18, -45.61],
  [21, -48.45, -44.92],
  [22, -48.47, -44],
  [26, -49.42, -44],
  [28.66, -49.8, -44.6],
  [30, -48.48, -45.94],
];
const west = Math.min(...sections.map((row) => row[1])),
  east = Math.max(...sections.map((row) => row[2]));
export function onDeck(x, z) {
  if (x > east || x < west || z < sections[0][0] || z > sections.at(-1)[0]) return false;
  for (let i = 1; i < sections.length; i++) {
    const [b, l, r] = sections[i];
    if (z > b) continue;
    const [a, left, right] = sections[i - 1],
      t = (z - a) / (b - a);
    return x >= left + t * (l - left) && x <= right + t * (r - right);
  }
  return false;
}

// The stone runner veers to the waterside around the market stalls, then
// back to the bank behind the benches. Texture space is in metres, so the
// boards remain the same width even where the landing fans out.
const route = [
  [-30, -47.4],
  [-26, -47.1],
  [-22, -46.4],
  [-18, -46.9],
  [-14, -47.26],
  [-10, -47],
  [-7, -47.85],
  [-4, -47.89],
  [0, -47.34],
  [5, -47.98],
  [8, -48.14],
  [12, -47.76],
  [16, -46.65],
  [19.5, -47],
  [22, -46.31],
  [26, -46.69],
  [30, -47.21],
];
export function runner(z) {
  if (z <= route[0][0]) return route[0][1];
  if (z >= route.at(-1)[0]) return route.at(-1)[1];
  const i = route.findIndex(([b], j) => j > 0 && z <= b);
  const [a, left] = route[i - 1],
    [b, right] = route[i];
  const t = (z - a) / (b - a);
  return left + (right - left) * t * t * t * (t * (t * 6 - 15) + 10);
}
