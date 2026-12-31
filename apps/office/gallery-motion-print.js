import * as T from "./graphics.js";
import { paint } from "./architecture-kit.js";
import { asset, art } from "./motion-assets.js";
import { pose } from "./motion-model.js";
import { experiences } from "./places.js";

const ink = "#17253b",
  cream = "#fff1cc",
  gold = "#ffcb72",
  scarlet = "#f34f35",
  sea = "#81dbcb";
const sky = [8, 8, 1440, 810],
  shore = [8, 832, 1440, 324],
  tide = [8, 1172, 1440, 152],
  name = [8, 1340, 1140, 208],
  drape = [1168, 1340, 272, 692],
  reel = [8, 1564, 1140, 456];
function panel(c, [x, y, w, h], draw) {
  c.save();
  c.translate(x, y);
  c.beginPath();
  c.rect(0, 0, w, h);
  c.clip();
  draw(c);
  c.restore();
}
function cut(c, color, d) {
  c.fillStyle = color;
  c.fill(new Path2D(d));
}
function disc(c, color, x, y, r) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
}
function sunset(c) {
  const wash = c.createLinearGradient(0, 0, 0, 810);
  for (const [p, color] of [
    [0, "#15274d"],
    [0.34, "#3869a0"],
    [0.55, "#f58680"],
    [0.671, "#ffe59d"],
    [0.672, "#5ebbc5"],
    [1, "#225785"],
  ])
    wash.addColorStop(p, color);
  c.fillStyle = wash;
  c.fillRect(0, 0, 1440, 810);
  for (let i = 0; i < 94; i++) {
    const x = (i * 727 + i * i * 11) % 1440,
      y = (i * 277) % 451;
    disc(c, cream, x, y, 1 + (i % 3));
    if (i % 7 === 1) {
      c.fillStyle = cream;
      c.fillRect(x - 9, y - 1, 18, 2);
      c.fillRect(x - 1, y - 14, 2, 28);
    }
  }
  for (const [r, col] of [
    [172, "#ffdf8933"],
    [149, "#ffe4a555"],
    [126, "#fff3bc"],
  ])
    disc(c, col, 974, 381, r);
  for (const [x, y, s] of [
    [154, 323, 0.86],
    [788, 472, 0.55],
    [941, 316, 0.47],
    [1152, 221, 0.73],
    [352, 405, 0.49],
  ]) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    cut(c, "#ffecc8c9", "M0 0Q0 -21 71 -18Q96 -83 151 -52Q226 -52 238 -23Q320 -17 334 0Z");
    c.fillRect(132, 10, 254, 4);
    c.restore();
  }
  cut(c, "#996393", "M0 343L208 414 267 403 421 522 466 495 572 549 653 539 819 544H0Z");
  cut(c, "#725589", "M1440 325L1278 389 1220 378 1044 521 962 499 852 558 796 550 709 544H1440Z");
  for (let i = 0; i < 167; i++) {
    const x = (i * 673) % 1440,
      y = 549 + ((i * 97) % 252);
    c.fillStyle = Math.abs(x - 970) < 98 ? "#ffe7a6" : "#b5f6ea8c";
    c.fillRect(x, y, 12 + (i % 45), 2 + (i % 5));
  }
}
function harbour(c) {
  cut(c, "#265074", "M0 13L417 180 547 237 580 276 0 281ZM1440 73L1164 229 1049 258 1008 277 1440 277Z");
  for (const side of [-1, 1]) {
    c.save();
    if (side === 1) {
      c.translate(1440, 44);
      c.scale(-0.82, 0.82);
    }
    for (let i = 0; i < 14; i++) {
      const x = i * 38,
        y = 29 + i * 13 + ((i * 43) % 59);
      c.fillStyle = ["#ffd17e", "#eb8760", "#fae6b8", "#9c4870"][i % 4];
      c.fillRect(x, y, 49, 263 - y);
      c.fillStyle = ink;
      c.fillRect(x - 3, y, 54, 6);
      c.fillRect(x + 10, y + 11, 11, 21);
      c.fillRect(x + 27, y + 11, 11, 21);
      c.fillStyle = gold;
      c.fillRect(x + 12, y + 14, 6, 15);
    }
    if (side === -1) {
      cut(c, cream, "M286 246V53H365V246Z");
      cut(c, ink, "M268 59L325 0 382 59ZM294 115V90A14 14 0 0 1 322 90V115ZM329 115V90A14 14 0 0 1 357 90V115Z");
      c.fillStyle = scarlet;
      c.fillRect(274, 117, 102, 12);
      disc(c, "#265074", 326, 157, 23);
      disc(c, gold, 326, 157, 15);
      cut(c, ink, "M323 145H329V154L338 158L335 163L323 159Z");
    } else {
      cut(c, ink, "M318 243L331 129H382L397 243ZM311 130L356 81 403 130Z");
      cut(c, cream, "M326 237L331 203H384L388 237ZM337 188L342 142H371L379 188Z");
      disc(c, gold, 355, 160, 12);
    }
    for (let i = 0; i < 21; i++) {
      const x = i * 26,
        y = 208 + 16 * Math.cos(i * 3.71) + i * 2.4;
      const r = 36 - i;
      disc(c, i % 2 ? "#246775" : "#183c51", x, y, r);
      disc(c, i % 2 ? "#359786" : "#176962", x - 4, y - 5, r * 0.77);
    }
    cut(c, "#293756", "M0 240L215 258L480 242L542 267L570 282H0Z");
    cut(c, sea, "M0 272H513L562 282H0Z");
    c.restore();
  }
}
function waves(c) {
  for (let j = 0; j < 3; j++) {
    c.save();
    c.translate(0, 12 + j * 41);
    for (let i = -1; i < 17; i++) {
      c.save();
      c.translate(i * 92 + j * 34, Math.sin(i) * 8);
      cut(c, [sea, "#279798", "#144460"][j], "M-18 49Q40 48 58 0Q71 39 107 47V159H-18Z");
      cut(c, cream, "M-18 49Q40 48 58 0Q71 35 107 47Q62 39 57 14Q32 52 -18 49");
      c.restore();
    }
    c.restore();
  }
}
function curtain(c) {
  cut(c, "#731f42", "M0 0H272Q236 249 92 415Q144 512 165 692H0Z");
  cut(c, scarlet, "M0 0H241Q220 236 77 415Q136 567 136 681L97 672 47 685 0 675Z");
  cut(
    c,
    "#a22440",
    "M89 0Q88 217 34 406L46 680 11 668 18 410 20 0ZM201 0Q170 212 53 408Q97 591 96 672L63 681 39 419Q142 197 137 0Z",
  );
  cut(c, gold, "M0 384L109 408 103 439 0 421ZM88 437H99L107 504H81Z");
  disc(c, cream, 94, 446, 11);
}
function sign(c) {
  const { label, key } = experiences.motion;
  c.fillStyle = ink;
  c.fillRect(0, 0, 1140, 208);
  c.strokeStyle = gold;
  c.lineWidth = 5;
  c.strokeRect(9, 9, 1122, 190);
  c.textAlign = "center";
  c.fillStyle = cream;
  c.font = "bold 104px Georgia, serif";
  c.fillText(label, 570, 119, 710);
  c.font = "bold 33px monospace";
  c.fillStyle = sea;
  c.fillText("P A P E R   T H E A T R E", 570, 171);
  disc(c, scarlet, 1027, 104, 66);
  c.fillStyle = cream;
  c.font = "bold 116px monospace";
  c.fillText(key, 1027, 119);
  cut(c, gold, "M43 105Q106 104 112 26Q118 104 181 105Q121 111 112 182Q106 111 43 105");
  disc(c, ink, 112, 105, 15);
}
// Lower the boat to the waterline of this particular set.
export function stagePose(object, time) {
  const p = pose(object, time);
  return object.asset === "petrel" ? { ...p, y: p.y + 49 } : p;
}
// A contact print on the reverse, made from the very same registered layers.
function contact(c, film, cards) {
  c.fillStyle = ink;
  c.fillRect(0, 0, 1140, 456);
  c.fillStyle = cream;
  c.font = "italic bold 76px Georgia,serif";
  c.textAlign = "center";
  c.fillText(film.title, 570, 94, 802);
  for (let i = 0; i < 31; i++) for (const y of [127, 397]) c.fillRect(20 + i * 36, y, 21, 16);
  for (let i = 0; i < 3; i++) {
    c.save();
    c.translate(20 + 371 * i, 168);
    c.scale(0.37, 0.37);
    c.drawImage(c.canvas, ...sky, 0, 0, 960, 540);
    c.drawImage(c.canvas, ...shore, 0, 222, 960, 216);
    c.fillStyle = ink;
    for (let x = 12; x < 325; x += 104) c.fillRect(x, 440, 21, 100);
    c.fillStyle = scarlet;
    c.fillRect(0, 428, 347, 18);
    for (const { object, cell, w, h } of cards) {
      const p = stagePose(object, i === 2 ? 7 : 3 * i);
      c.save();
      c.translate(p.x, p.y);
      c.rotate((p.r * Math.PI) / 180);
      c.scale(p.s, p.s);
      c.drawImage(c.canvas, ...cell, -w / 2, -h / 2, w, h);
      c.restore();
    }
    c.drawImage(c.canvas, ...tide, 0, 446, 960, 101);
    c.restore();
  }
}
// Stamp the studio's original drawings onto card once. The press has one
// column of movable cutouts; no SVG parsing or texture upload during playback.
function stamp(map, film) {
  const rows = film.objects.length,
    row = Math.floor(2048 / rows);
  const cards = film.objects.map((object, i) => {
    const spec = asset(object.asset),
      w = spec.w + 20,
      h = spec.h + 20;
    const cell = [1472, i * row + 12, 552, row - 24];
    const svg = `<svg y="${cell[1]}" width="552" height="${cell[3]}" preserveAspectRatio="none" viewBox="${-w / 2} ${-h / 2} ${w} ${h}">${art(object)}</svg>`;
    return { object, cell, w, h, svg };
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="552" height="2048">${cards.map((card) => card.svg).join("")}</svg>`;
  const image = new Image();
  image.onload = () => {
    const c = map.image.getContext("2d");
    // The pale uninked paper edge separates silhouettes at crossings.
    c.save();
    c.beginPath();
    c.rect(1460, 0, 588, 2048);
    c.clip();
    for (const [dx, dy] of [
      [-5, 0],
      [5, 0],
      [0, -4],
      [0, 4],
    ])
      c.drawImage(image, 1472 + dx, dy);
    c.globalCompositeOperation = "source-in";
    c.fillStyle = cream;
    c.fillRect(1460, 0, 588, 2048);
    c.restore();
    c.drawImage(image, 1472, 0);
    panel(c, reel, () => contact(c, film, cards));
    map.needsUpdate = true;
  };
  image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  return cards;
}
export function prints(film) {
  const map = paint(2048, 2048, (c) => {
    panel(c, sky, sunset);
    panel(c, shore, harbour);
    panel(c, tide, waves);
    panel(c, name, sign);
    panel(c, drape, curtain);
  });
  const cards = stamp(map, film);
  const paper = new T.MeshBasicMaterial({ map, alphaTest: 0.47 });
  function sheet(g, [u, v, a, b], x, y, z, w, h) {
    const geo = new T.PlaneGeometry(Math.abs(w), h),
      uv = geo.attributes.uv;
    for (let i = 0; i < 4; i++)
      uv.setXY(
        i,
        (u + 2 + (a - 4) * (w < 0 ? 1 - uv.getX(i) : uv.getX(i))) / 2048,
        1 - (v + 2 + (b - 4) * (1 - uv.getY(i))) / 2048,
      );
    const m = new T.Mesh(geo, paper);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  }
  return { sheet, cards, sky, shore, tide, name, drape, reel };
}
