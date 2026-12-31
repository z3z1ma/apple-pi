export const inks = { ready: "#216961", blocked: "#ae4128", draft: "#745982", closed: "#555b62" };

export function cork() {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 384;
  const c = tile.getContext("2d");
  c.fillStyle = "#c98e58";
  c.fillRect(0, 0, 384, 384);
  let seed = 419;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 22000; i++) {
    c.fillStyle = i % 2 ? "#71330f28" : "#ffedba33";
    const x = rnd() * 384,
      y = rnd() * 384;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + rnd() * 7, y + rnd() * 4);
    c.lineTo(x - rnd() * 3, y + rnd() * 6);
    c.fill();
  }
  return tile;
}

function sheet(c, x, y, w, h, angle, paper) {
  c.save();
  c.translate(x + w / 2, y);
  c.rotate(angle);
  c.translate(-w / 2, 0);
  c.shadowColor = "#562a1dc0";
  c.shadowBlur = 13;
  c.shadowOffsetY = 9;
  c.shadowOffsetX = 5;
  c.fillStyle = paper;
  c.fillRect(0, 0, w, h);
  c.shadowColor = "transparent";
}

function lines(c, copy, x, y, width, height, count) {
  const text = Array.from(copy.replace(/\s+/g, " ").slice(0, 500));
  for (let i = 0; i < count; i++) {
    let end = Math.min(text.length, 48);
    while (end > 1 && c.measureText(text.slice(0, end).join("")).width > width) end--;
    if (end < text.length) {
      const space = text.lastIndexOf(" ", end);
      if (space > 0) end = space;
    }
    const line = text.splice(0, end).join("");
    if (text[0] === " ") text.shift();
    const suffix = text.length && i === count - 1 ? "…" : "";
    c.fillText(line + suffix, x, y + i * height, width + 20);
  }
}
function mark(c, x, y, r, color) {
  c.beginPath();
  c.fillStyle = color;
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
function index(c, tasks) {
  sheet(c, 45, 169, 375, 680, -0.007, "#fff3d5");
  c.fillStyle = "#89a997cd";
  c.fillRect(104, -9, 151, 25);
  c.font = "bold 39px Georgia";
  c.fillStyle = "#332e32";
  c.fillText("Open tasks", 26, 72);
  for (const [i, t] of tasks.entries()) {
    const y = 127 + i * 111;
    c.fillStyle = "#795d3d55";
    c.fillRect(25, y - 31, 325, 2);
    c.font = "bold 23px monospace";
    c.fillStyle = inks[t.status];
    c.fillText(`#${t.id}  ${t.status.toUpperCase()}`, 26, y);
    c.fillStyle = "#332e32";
    c.font = "bold 26px sans-serif";
    lines(c, t.title, 26, y + 32, 300, 29, 2);
  }
  c.restore();
}
function focus(c, t) {
  sheet(c, 449, 169, 651, 680, 0.004, "#fff8e7");
  mark(c, 328, 31, 15, "#55373a55");
  mark(c, 324, 26, 15, "#194f4b");
  mark(c, 320, 21, 4, "#fff9");
  c.fillStyle = inks[t.status];
  c.font = "bold 30px monospace";
  c.fillText(`${t.status.toUpperCase()}    #${t.id}`, 36, 90);
  c.fillStyle = "#332e32";
  c.font = "bold 50px Georgia";
  lines(c, t.title, 36, 160, 552, 58, 4);
  if (t.blocked_reason) {
    c.fillStyle = "#f9ddba";
    c.fillRect(36, 380, 579, 136);
    c.fillStyle = inks.blocked;
    c.font = "bold 28px sans-serif";
    lines(c, t.blocked_reason, 52, 418, 524, 34, 3);
  }
  c.fillStyle = "#246961";
  c.font = "bold 23px monospace";
  c.fillText(`PARTICIPANTS · ${t.participants.length}`, 36, 560);
  c.fillStyle = "#332e32";
  c.font = "28px sans-serif";
  lines(c, t.participants.map((p) => p.name).join(" · "), 36, 604, 552, 37, 2);
  c.restore();
}
function ledger(c, tasks) {
  sheet(c, 1134, 169, 316, 676, -0.009, "#f8ebc7");
  c.fillStyle = "#332e32";
  c.font = "bold 39px Georgia";
  c.fillText("Status log", 28, 72);
  const log = tasks
    .filter((t) => Number.isFinite(Date.parse(t.status_changed_at)))
    .sort((a, b) => Date.parse(b.status_changed_at) - Date.parse(a.status_changed_at));
  c.fillStyle = "#a89a7b";
  c.fillRect(35, 135, 2, Math.max(0, (log.length - 1) * 101));
  for (const [i, t] of log.entries()) {
    const y = 135 + i * 101;
    mark(c, 36, y, 9, inks[t.status]);
    c.font = "bold 25px sans-serif";
    c.fillText(`#${t.id} · ${t.status}`, 59, y + 6, 235);
    c.fillStyle = "#584939";
    c.font = "23px monospace";
    c.fillText(new Date(t.status_changed_at).toLocaleDateString(), 59, y + 42, 235);
  }
  c.restore();
}
export function wall(tile, tasks, label) {
  const canvas = document.createElement("canvas");
  canvas.width = 1500;
  canvas.height = 900;
  const c = canvas.getContext("2d");
  c.fillStyle = c.createPattern(tile, "repeat");
  c.fillRect(0, 0, 1500, 900);
  sheet(c, 45, 35, 1410, 104, 0, "#215450");
  c.fillStyle = "#fff6d8";
  c.font = "bold 60px Georgia";
  c.fillText("Project board", 54, 72);
  c.fillStyle = "#f6d391";
  c.font = "bold 35px monospace";
  c.fillText(label, 973, 65, 380);
  for (const x of [20, 1390]) mark(c, x, 52, 7, "#eec07c");
  c.restore();
  if (tasks.length) {
    index(c, tasks);
    focus(c, tasks[0]);
    ledger(c, tasks);
  }
  return canvas;
}
