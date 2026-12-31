import * as T from "./graphics.js";

// A tile of cellular froth. The difference of the two nearest distances
// is zero at a boundary, so a falling tide opens holes in the lace.
function lather() {
  let seed = 401;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const size = 128,
    cells = 16;
  const seeds = Array.from({ length: cells * cells }, () => [random(), random()]);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = (i % size) / 8,
      y = Math.floor(i / size) / 8;
    let first = 9,
      next = 9;
    for (let j = 0; j < 9; j++) {
      const a = Math.floor(x) + (j % 3) - 1,
        b = Math.floor(y) + Math.floor(j / 3) - 1;
      const [u, v] = seeds[((a + cells) % cells) + cells * ((b + cells) % cells)];
      const d = (a + u - x) ** 2 + (b + v - y) ** 2;
      next = Math.min(next, Math.max(first, d));
      first = Math.min(first, d);
    }
    data[i * 4] = random() * 256;
    data[i * 4 + 1] = random() * 256;
    data[i * 4 + 2] = 255 * Math.min(1, (Math.sqrt(next) - Math.sqrt(first)) * 1.7);
    data[i * 4 + 3] = 255;
  }
  const map = new T.DataTexture(data, size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}
export const bubbles = lather();
