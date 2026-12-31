// The operations wall shows sampled records, not totals or inferred health.
// Reuse the same cards as the monitors and the visitor's pocket collection.
const white = "#fff3d9",
  sea = "#9ff5d6",
  muted = "#c1dadb",
  sun = "#ffac76";
function text(ctx, value, x, y, size, color = white, width = 810, align = "left") {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.font = `500 ${size}px system-ui`;
  let line = String(value).replace(/\s+/g, " ").slice(0, 180);
  if (ctx.measureText(line).width > width) {
    let end = line.length;
    while (end > 0 && ctx.measureText(line.slice(0, end) + "…").width > width) end--;
    line = line.slice(0, end) + "…";
  }
  ctx.fillText(line, x, y);
}
function arc(c, x, y, r, start, end, color, width) {
  c.beginPath();
  c.arc(x, y, r, start, end);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}
function nightSky(c, accent) {
  const wash = c.createLinearGradient(0, 25, 90, 504);
  wash.addColorStop(0, "#102238");
  wash.addColorStop(1, accent);
  c.fillStyle = wash;
  c.fillRect(0, 0, 896, 504);
  for (let i = 0; i < 144; i++) {
    const x = (i * i * 131) % 893,
      y = (i * 97) % 503,
      k = i % 4 === 0 ? 3 : 1;
    c.fillStyle = "#ffffff65";
    c.fillRect(x, y, k, k);
  }
  for (let j = 0; j < 11; j++) {
    c.strokeStyle = "#ffe6c824";
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(0, 464 + j * 5);
    c.bezierCurveTo(310, 540 - j * 8, 613, 361 + j * 14, 896, 454 + j * 6);
    c.stroke();
  }
}
function instrument(name, sub, accent, render) {
  return (c, rows, failed) => {
    c.save();
    c.scale(c.canvas.width / 896, c.canvas.height / 504);
    nightSky(c, accent);
    text(c, name, 45, 73, 47);
    text(c, sub, 851, 69, 25, muted, 420, "right");
    c.fillStyle = "#ffffff46";
    c.fillRect(46, 100, 805, 2);
    if (failed || !rows.length) {
      const message = failed ? "Read unavailable" : "No records";
      text(c, message, 447, 272, 41, white, 803, "center");
    } else render(c, rows);
    c.restore();
  };
}
function meter(c, cap = {}) {
  const start = Math.PI * 0.77,
    span = Math.PI * 1.46;
  const valid = Number.isFinite(cap.used) && cap.total > 0;
  for (let i = 0; i < 48; i++) {
    const t = start + (span * i) / 48;
    arc(c, 210, 291, 139, t, t + 0.061, i % 4 === 0 ? "#dbceaf" : "#ffffff85", i % 4 === 0 ? 16 : 8);
  }
  arc(c, 210, 291, 111, start, start + span, "#4b747b", 18);
  if (valid) arc(c, 210, 291, 111, start, start + span * Math.min(1, cap.used / cap.total), sun, 18);
  text(c, cap.used ?? "—", 210, 291, 67, white, 154, "center");
  text(c, "of " + (cap.total ?? "—"), 210, 334, 30, muted, 168, "center");
  text(c, "Bash reserved", 210, 420, 29, white, 327, "center");
}
function hosts(c, rows) {
  const machine = rows.find((r) => r.capacity);
  meter(c, machine?.capacity);
  text(c, machine?.title ?? "Local host unavailable", 406, 168, 33, white, 449);
  text(c, `${machine?.capacity.queued ?? "—"} queued`, 406, 211, 29, sea);
  text(c, "Known peers · status unverified", 406, 284, 26, sun, 455);
  const peers = rows.filter((r) => !r.capacity);
  if (!peers.length) text(c, "None listed", 406, 335, 27, muted);
  peers.slice(0, 3).forEach((r, i) => text(c, r.title, 406, 335 + 45 * i, 28, white, 441));
}
// Keep the scope and all five rows above the recorder in the doorway sightline.
function usage(c, rows) {
  const shown = rows.slice(0, 5),
    max = Math.max(0, ...shown.map((r) => (Number.isFinite(r.cost) ? r.cost : 0)));
  const tone = c.createLinearGradient(297, 0, 661, 0);
  tone.addColorStop(0, "#53afaa");
  tone.addColorStop(1, sea);
  for (let x = 297; x <= 661; x += 91) {
    c.fillStyle = "#a9d6cc36";
    c.fillRect(x, 124, 2, 235);
  }
  shown.forEach(({ title, cost }, i) => {
    const y = 153 + 46 * i;
    text(c, title, 45, y + 5, 30, white, 224);
    c.fillStyle = "#bfd6df1a";
    c.fillRect(297, y - 15, 364, 18);
    if (Number.isFinite(cost) && max > 0) {
      c.fillStyle = tone;
      c.fillRect(297, y - 15, (364 * cost) / max, 18);
    }
    text(c, Number.isFinite(cost) ? `$${cost.toFixed(3)}` : "—", 849, y + 4, 28, white, 174, "right");
  });
  text(c, "Lifetime USD by agent  ·  running first", 45, 382, 24, muted);
}
function services(c, rows) {
  const shown = rows.slice(0, 5);
  c.fillStyle = "#cbdcdca6";
  c.fillRect(74, 154, 3, 62 * (shown.length - 1));
  shown.forEach(({ title, state }, i) => {
    const y = 154 + i * 62;
    const color = signal(state);
    arc(c, 76, y, 11, 0, Math.PI * 2, color, 6);
    c.fillStyle = "#162636";
    c.fillRect(69, y - 7, 14, 14);
    text(c, title, 123, y + 10, 32, white, 470);
    text(c, state ?? "Unknown", 842, y + 10, 30, color, 224, "right");
  });
}
function signal(state) {
  if (state === "running" || state === "live") return sea;
  if (state === "failed" || state === "refused") return sun;
  return muted;
}
// Each strip is an index into current readings, not a claim that a
// particular command ran on the cabinet behind the label.
export function indexPlate(c, index, kind, row, failed) {
  const title = kind === "commands" ? "Recent commands" : "Service index";
  const y = index * 176;
  c.fillStyle = "#172c37";
  c.fillRect(0, y, 512, 176);
  text(c, title, 23, y + 41, 26, sun, 400);
  text(c, `0${index + 1}`, 490, y + 40, 28, muted, 54, "right");
  if (!row) {
    text(c, failed ? "Read unavailable" : "No entry", 23, y + 114, 37, muted);
    return;
  }
  text(c, row.title, 23, y + 98, 39, white, 465);
  text(c, row.subtitle, 23, y + 149, 26, sea, 465);
}
export const charts = {
  hosts: instrument("Hosts", "Local capacity", "#205656", hosts),
  usage: instrument("Recorded cost", "Resource sample", "#314363", usage),
  services: instrument("Services", "Recent registrations", "#57404a", services),
};
