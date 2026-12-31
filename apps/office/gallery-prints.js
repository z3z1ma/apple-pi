import * as T from "./graphics.js";

// Six small woodcuts from one set of plates. In the workshop the visitor can
// swap the ink set independently of the plate, then pull a print to keep.
const inks = [
  ["#ffddb4", "#ef5832", "#e59d71", "#407577", "#133944"],
  ["#bdddda", "#fff9cc", "#88aca2", "#386d79", "#203048"],
  ["#efb5a3", "#fff6cd", "#c77d75", "#804761", "#392d4e"],
  ["#fed88e", "#fff1b7", "#ef8e39", "#ab4234", "#4c3138"],
  ["#32476a", "#ffe19a", "#293557", "#192443", "#101a33"],
  ["#f6e9d7", "#e54432", "#b1b692", "#667f70", "#194244"],
];
const names = ["Inlet", "Viaduct", "Passage", "Upstream", "Lanterns", "Flight"];
const papers = ["Apricot", "Verdigris", "Mulberry", "Ochre", "Indigo", "Celadon"];
function circle(c, color, x, y, r) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
function shape(c, color, ...points) {
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}
function mountain(c, col, base, peak, offset, seed) {
  const pts = [];
  for (let i = 0; i <= 120; i++) {
    const x = i * 4;
    const y =
      base -
      peak * Math.exp(-((x - offset) ** 2) / 34000) +
      Math.sin(i * 0.14 + seed) * 10 +
      Math.cos(i * 0.48) * 2 +
      Math.sin(i * 4.1) * 1.2;
    pts.push([x, y]);
  }
  shape(c, col, [480, 545], [0, 545], ...pts);
}
function harbor(c, p, rnd, k) {
  for (let x = 0; x < 500;) {
    const h = 18 + rnd() ** 2 * 109,
      w = 9 + rnd() * 32;
    c.fillStyle = p[4];
    c.fillRect(x, 380 - h, w, h);
    for (let i = 0; i < 13; i++) {
      c.fillStyle = i % 2 ? p[1] : p[2];
      c.fillRect(x + 3 + 4 * Math.floor((rnd() * (w - 6)) / 4), 383 - h + Math.floor((rnd() * h) / 6) * 6, 2, 3);
    }
    x += w - 1;
  }
  c.fillStyle = p[4];
  c.fillRect(0, 380, 480, 7);
  for (const x of [92, 385]) {
    c.fillRect(x, 225, 5, 172);
    for (let y = 237; y < 252; y += 7) c.fillRect(x - 5, y, 15, 2);
  }
  c.strokeStyle = p[4];
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(-5, 299);
  c.quadraticCurveTo(50, 287, 94, 235);
  c.quadraticCurveTo(230, 330 - k * 6, 387, 235);
  c.quadraticCurveTo(423, 276, 485, 285);
  c.stroke();
}
function boats(c, p, k) {
  for (let i = 0; i < 3; i++) {
    c.save();
    c.translate(170 + i * 99 + Math.sin(k) * 31, 447 - i * 19);
    c.scale(1 - i * 0.29, 1 - i * 0.29);
    shape(c, p[4], [-45, -8], [58, -13], [47, 0], [-30, 0]);
    shape(c, "#fff3cf", [0, -123], [0, -19], [-47, -16]);
    shape(c, p[1], [4, -94], [4, -19], [39, -24]);
    c.restore();
  }
}
function shore(c, color, rnd, sign) {
  c.save();
  if (sign < 0) {
    c.translate(480, 0);
    c.scale(-1, 1);
  }
  for (let i = 0; i < 36; i++) {
    const x = rnd() * 180,
      top = 228 + rnd() * 130 + x * 1.19;
    c.fillStyle = color;
    c.fillRect(x - 1, top, 3, 540 - top);
    for (let j = 0; j < 12; j++) {
      const y = top + j * 6,
        w = 5 + j * 1.6;
      shape(c, color, [x - w, y + 12], [x, y - 10], [x + w, y + 14], [x, y + 8]);
    }
  }
  shape(c, color, [0, 416], [230, 526], [343, 542], [0, 542]);
  c.restore();
}
function water(c, p, rnd, x) {
  c.fillStyle = p[3];
  c.fillRect(0, 378, 480, 163);
  for (let i = 0; i < 750; i++) {
    const y = rnd() * 160,
      u = rnd() * 480;
    c.fillStyle = p[Math.abs(u - x) < rnd() * 65 ? 1 : 2 + (i % 3)];
    c.fillRect(u, 379 + y, 2 + rnd() * 29, 0.25 + rnd() * 1.35);
  }
}
function landscape(c, k, p, rnd) {
  c.fillStyle = p[0];
  c.fillRect(0, 0, 480, 542);
  const x = [326, 149, 112, 353, 320, 239][k];
  circle(c, p[1], x, 158 + k * 10, 79);
  for (let i = 0; i < 60; i++) {
    c.fillStyle = "#fff2cf69";
    c.fillRect(rnd() * 480 - 60, rnd() * 230 + 50, rnd() * 146, 1 + rnd() * 5);
  }
  mountain(c, p[2], 342, 137, (k * 217 + 64) % 460, k);
  mountain(c, p[3], 391, 123, (k * 107 + 381) % 450, k + 4);
  water(c, p, rnd, x);
  if (k % 3 === 1) harbor(c, p, rnd, k);
  if (k % 3 === 0) boats(c, p, k);
  shore(c, p[4], rnd, k % 2 ? -1 : 1);
  for (let i = 0; i < 5 + k; i++) {
    const u = 124 + rnd() * 202,
      v = 100 + rnd() * 82,
      w = 3 + rnd() * 16;
    shape(c, p[4], [u - w, v - w * 0.47], [u, v], [u + w, v - w * 0.65], [u, v + w * 0.2]);
  }
}
function print(c, k, dye) {
  let seed = k + 13;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  c.fillStyle = "#fff5dc";
  c.fillRect(0, 0, 480, 640);
  c.save();
  c.translate(13, 13);
  c.scale(0.945, 0.95);
  c.beginPath();
  c.rect(0, 0, 480, 541);
  c.clip();
  landscape(c, k, inks[dye], rnd);
  for (let i = 0; i < 13000; i++) {
    c.fillStyle = i % 2 ? "#ffedce31" : "#2513081e";
    c.fillRect(rnd() * 480, rnd() * 540, 1 + rnd() * 2, 1.1);
  }
  c.restore();
  c.fillStyle = "#cf3521";
  c.fillRect(18, 552, 47, 60);
  c.fillStyle = "#fff6da";
  c.font = "bold 25px monospace";
  c.fillText(`0${k + 1}`, 26, 591);
  c.fillStyle = "#213439";
  c.font = "bold 17px monospace";
  c.fillText(`WATERLINE   /   ${names[k].toUpperCase()}`, 85, 567);
}
function canvas(w, h) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  const map = new T.CanvasTexture(el);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return { map, c: el.getContext("2d") };
}
function caption(c, text) {
  c.fillStyle = "#fff5dc";
  c.fillRect(75, 575, 400, 56);
  c.fillStyle = "#213439";
  c.font = "bold 30px sans-serif";
  c.fillText(text.length > 23 ? text.slice(0, 22) + "…" : text, 83, 609, 370);
}
export function printWall() {
  const { map, c } = canvas(1440, 1280);
  const labels = [];
  for (let i = 0; i < 6; i++) {
    c.setTransform(1, 0, 0, 1, (i % 3) * 480, Math.floor(i / 3) * 640);
    print(c, i, i);
  }
  return {
    map,
    update(data) {
      for (let i = 0; i < 6; i++) {
        const text = data.gallery?.[i]?.title || "Open edition";
        if (text === labels[i]) continue;
        labels[i] = text;
        c.setTransform(1, 0, 0, 1, (i % 3) * 480, Math.floor(i / 3) * 640);
        caption(c, text);
        map.needsUpdate = true;
      }
    },
  };
}
// Pins only need to retain the edition reference. Never load remote imagery
// or interpret the rest of a shared card as drawing commands.
export function drawProof(c, ref) {
  if (typeof ref !== "string") return false;
  const match = /^gallery:waterline:([0-5]):([0-5]):(?:\d{1,10}-){2}\d{1,10}$/.exec(ref);
  if (!match) return false;
  c.save();
  print(c, Number(match[1]), Number(match[2]));
  caption(c, papers[Number(match[2])]);
  c.restore();
  return true;
}
export function proofs(kit) {
  const { map, c } = canvas(480, 640);
  let plate = 0,
    dye = 2,
    copy = 0;
  function update() {
    print(c, plate, dye);
    caption(c, papers[dye]);
    map.needsUpdate = true;
  }
  update();
  return {
    map,
    changePlate() {
      plate = (plate + 1) % 6;
      update();
      return names[plate];
    },
    papers,
    changeInk(i) {
      dye = i;
      update();
      return papers[dye];
    },
    pull() {
      copy++;
      kit.carry({
        local: true,
        kind: "print",
        ref: `gallery:waterline:${plate}:${dye}:${crypto.getRandomValues(new Uint32Array(3)).join("-")}`,
        title: `Waterline · ${names[plate]}`,
        subtitle: `${papers[dye]} ink · Impression ${copy}`,
        body: `Hand-pulled at the Gallery. Woodblock ${plate + 1} of 6, printed in ${papers[dye].toLowerCase()} on cream paper.`,
        agents: [],
      });
    },
  };
}

// A wide cut for the frontispiece, distinct from the directory beside it.
export function frontispiece(c, rows, failed) {
  const w = c.canvas.width,
    h = c.canvas.height;
  c.save();
  c.scale(w / 896, h / 504);
  let seed = 800;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  c.fillStyle = "#fce1ad";
  c.fillRect(0, 0, 896, 504);
  circle(c, "#e95832", 633, 212, 166);
  c.save();
  c.translate(0, 45);
  c.scale(1.88, 0.86);
  mountain(c, "#db9968", 334, 145, 395, 3);
  mountain(c, "#955153", 356, 112, 302, 2);
  water(c, inks[0], rnd, 334);
  c.restore();
  c.save();
  c.translate(316, -8);
  c.scale(1.22, 1);
  boats(c, inks[0], 3);
  c.restore();
  c.save();
  c.translate(897, 70);
  c.scale(-0.7, 0.824);
  shore(c, "#183745", rnd, 1);
  c.restore();
  c.fillStyle = "#153646";
  c.font = "bold 23px monospace";
  c.fillText("G A L L E R Y     /     展示", 49, 72);
  c.font = "italic 94px Georgia,serif";
  c.fillText("Waterline", 42, 176, 414);
  c.font = "bold 25px sans-serif";
  const count = Math.min(6, rows.length);
  const label = failed
    ? "Exhibits unavailable"
    : count
      ? `${count} app${count === 1 ? "" : "s"} on view`
      : "Open edition";
  c.fillText(label, 50, 226);
  for (let i = 0; i < 8300; i++) {
    c.fillStyle = i % 2 ? "#e1af6e2b" : "#150d0812";
    c.fillRect(rnd() * 896, rnd() * 504, 1 + rnd() * 3, 1);
  }
  c.restore();
}

// Two pulls of the same plate make a registered comparison even on an
// empty campus. Keep the blocks and inks identical to the working press.
export function colourStudies() {
  return [0, 4, 1, 2, 3, 4, 5].map((dye, i) => {
    const plate = Math.max(0, i - 1);
    return {
      id: `study:${plate}:${dye}`,
      title: `${names[plate]} · ${papers[dye]}`,
      detail: `Waterline · Woodblock ${plate + 1} in ${papers[dye]} ink`,
      draw: (c) => {
        print(c, plate, dye);
        caption(c, papers[dye]);
      },
    };
  });
}

// The lightbox on the workbench shows the opening pair, printed from the
// same blocks. Its artwork is static, not a screenshot of somebody’s work.
export function lightboxFace() {
  const { map, c } = canvas(1024, 560);
  c.fillStyle = "#193237";
  c.fillRect(0, 0, 1024, 560);
  const proof = document.createElement("canvas");
  proof.width = 480;
  proof.height = 640;
  const prints = colourStudies();
  for (let i = 0; i < 2; i++) {
    prints[i].draw(proof.getContext("2d"));
    c.drawImage(proof, 12 + i * 293, 12, 279, 370);
  }
  c.fillStyle = "#fff2d0";
  c.font = "italic 102px Georgia,serif";
  c.fillText("Lightbox", 600, 145, 394);
  c.font = "bold 34px monospace";
  c.fillText("DESIGN REVIEW", 610, 216);
  c.fillStyle = "#ff8960";
  c.fillRect(608, 264, 80, 80);
  c.fillStyle = "#152937";
  c.font = "bold 61px monospace";
  c.fillText("G", 629, 325);
  for (let i = 0; i < 18; i++) {
    c.fillStyle = ["#f3dcab", "#ff7f53", "#419289", "#d6dacc", "#6d7b90", "#1a2232"][i % 6];
    c.fillRect(712 + i * 15, 264, 13, 80);
  }
  c.fillStyle = "#fceccf";
  c.fillRect(0, 399, 1024, 161);
  c.fillStyle = "#183539";
  c.font = "bold 44px monospace";
  c.fillText("A   /   B      IMAGE COMPARISON", 28, 479);
  for (let i = 0; i < 100; i++) c.fillRect(16 + i * 10, 553 - (i % 5 ? 19 : 39), 3, i % 5 ? 19 : 39);
  return map;
}
