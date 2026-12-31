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

function noteTitle(c, title) {
  c.fillStyle = "#322d36";
  c.font = "bold 35px sans-serif";
  const text = Array.from(title);
  for (let j = 0; j < 3; j++) {
    let k = Math.min(text.length, 29);
    while (k > 1 && c.measureText(text.slice(0, k).join("")).width > 348) k--;
    if (k < text.length && text[k] !== " ") {
      const space = text.lastIndexOf(" ", k);
      if (space > 0) k = space;
    }
    const line = text.splice(0, k).join("");
    if (text[0] === " ") text.shift();
    c.fillText(line + (j === 2 && text.length ? "…" : ""), 25, 112 + 41 * j);
  }
}

function note(c, task, i) {
  sheet(
    c,
    65 + (i % 3) * 470,
    215 + Math.floor(i / 3) * 325,
    430,
    275,
    [-0.028, 0.024, -0.014, 0.022, -0.016, 0.033][i],
    task.status === "blocked" ? "#ffe2c6" : "#fff5dc",
  );
  const ink = inks[task.status];
  c.fillStyle = "#75412e77";
  c.beginPath();
  c.arc(218, 28, 13, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = ink;
  c.beginPath();
  c.arc(213, 21, 13, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#fff9";
  c.beginPath();
  c.arc(210, 17, 4, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = ink;
  c.font = "bold 26px monospace";
  c.fillText(`${task.status.toUpperCase()}   #${task.id}`, 25, 63);
  noteTitle(c, task.title);
  c.fillStyle = "#b5a190";
  c.fillRect(25, 215, 378, 2);
  c.fillStyle = "#595048";
  c.font = "24px sans-serif";
  c.fillText(
    task.participants
      .map((p) => p.name)
      .join("  ·  ")
      .slice(0, 30),
    25,
    250,
    380,
  );
  c.restore();
}

export function wall(tile, tasks, label) {
  const canvas = document.createElement("canvas");
  canvas.width = 1500;
  canvas.height = 900;
  const c = canvas.getContext("2d");
  c.fillStyle = c.createPattern(tile, "repeat");
  c.fillRect(0, 0, 1500, 900);
  sheet(c, 64, 49, 1360, 112, -0.005, "#fff5dc");
  c.fillStyle = "#292734";
  c.font = "bold 62px Georgia";
  c.fillText("Project board", 50, 77);
  c.fillStyle = "#246961";
  c.font = "bold 34px monospace";
  c.fillText(label, 935, 70, 380);
  c.fillStyle = "#9ab5a4cc";
  c.rotate(-0.15);
  c.fillRect(-26, -5, 140, 37);
  c.restore();
  tasks.slice(0, 6).forEach((task, i) => note(c, task, i));
  return canvas;
}
