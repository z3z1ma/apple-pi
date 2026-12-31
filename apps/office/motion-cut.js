export const ink = "#28213d",
  cream = "#ffefc8",
  gold = "#ffbe39",
  white = "#fff9df",
  pink = "#ec5e54",
  sea = "#117f88";
export function cut(d, fill, stroke, width = 2) {
  return `<path d="${d}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${width}"` : ""}/>`;
}
export function line(d, color, width = 2) {
  return cut(d, "none", color, width);
}
export function oval(x, y, w, h, c) {
  return `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="${c}"/>`;
}
export function joint(transform, ...parts) {
  return `<g transform="${transform}">${parts.join("")}</g>`;
}
export function puppet(...parts) {
  return `<g stroke-linejoin="round" stroke-linecap="round">${parts.join("")}</g>`;
}
export function beat(t, n, shift = 0) {
  return Math.sin(((t * Math.PI) / 5) * n + shift);
}
export function blink(t, offset = 0) {
  const d = Math.cos(((t * Math.PI) / 5) * 3 + offset);
  return Math.max(0.045, 1 - Math.pow((1 - d) / 2, 175));
}
// Small pairs of painted highlights keep the eyes legible at stamp size.
export function eye(x, y, iris, open, gaze = 0) {
  if (open < 0.55) return joint(`translate(${x} ${y})`, line("M-18 3Q-1 -16 18 3", ink, 6));
  const lid = Math.round(open * 100) / 100;
  const xLook = Math.round(gaze * 100) / 100;
  return joint(
    `translate(${x} ${y}) scale(1 ${lid})`,
    cut("M-21 4C-22 -34 18 -34 21 -4C26 31 -18 36 -21 4", iris, ink, 4),
    oval(xLook, -3, 15.1, 20, ink),
    oval(xLook - 7, -13, 6.3, 6.6, white),
    oval(xLook + 7, 4, 3.5, 4, white),
    line("M-9 20Q0 26 10 20", cream, 2.4),
  );
}
export function turn(angle, x = 0, y = 0) {
  return `rotate(${Math.round(angle * 100) / 100} ${x} ${y})`;
}
