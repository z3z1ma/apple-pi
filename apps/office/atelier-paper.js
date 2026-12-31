import * as T from "./graphics.js";

const navy = "#1e3a47",
  red = "#e75830",
  paper = "#fff9dd";
function surface(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return { ctx: canvas.getContext("2d"), map };
}
function fill(c, color, ...args) {
  c.fillStyle = color;
  c.fillRect(...args);
}
function text(c, color, font, str, x, y) {
  c.fillStyle = color;
  c.font = font;
  c.fillText(str, x, y);
}
function postcard(c, i) {
  fill(c, ["#ffce82", "#ffd7b0", "#a3d7dd", "#92c1b9", "#fb9b82"][i], 0, 0, 512, 512);
  c.beginPath();
  c.arc(95 + i * 77, 105 + (i % 2) * 61, 66, 0, 7);
  c.fillStyle = i % 2 ? paper : red;
  c.fill();
  for (let j = 0; j < 4; j++) {
    c.fillStyle = ["#d08858", "#bd5242", "#336767", navy][j];
    c.beginPath();
    c.moveTo(0, 512);
    for (let x = 0; x <= 512; x += 4)
      c.lineTo(x, 213 + j * 54 - 58 * Math.sin(i + j + x / 66) - 7 * Math.cos(j + x * 0.098) - 4 * Math.sin(x * 0.6));
    c.lineTo(512, 512);
    c.fill();
  }
  fill(c, paper, 0, 435, 512, 77);
  text(
    c,
    navy,
    "bold 28px monospace",
    ["DAWN  /  早朝", "RIDGE  /  尾根", "VALLEY  /  谷", "MIST  /  霧", "DUSK  /  夕暮れ"][i],
    27,
    485,
  );
  text(c, red, "bold 28px monospace", "0" + (i + 1), 425, 485);
}
function label(c, i) {
  const [title, copy, bg, fg] = [
    ["ATELIER", "アトリエ    /    STUDIO", navy, paper],
    ["PRINT", "作業票    /    WORK SLIPS", red, paper],
    ["POST", "受信箱    /    MAIL", paper, navy],
    ["PIN", "掲示板    /    NOTES", navy, paper],
  ][i];
  fill(c, bg, 0, 0, 512, 512);
  fill(c, fg, 26, 324, 460, 7);
  text(c, fg, "bold 100px sans-serif", title, 20, 259);
  text(c, fg, "bold 34px monospace", copy, 26, 411);
}
export function workshopArt() {
  const { ctx, map } = surface(1536, 1536);
  for (let i = 0; i < 9; i++) {
    ctx.save();
    ctx.translate((i % 3) * 512, Math.floor(i / 3) * 512);
    ctx.beginPath();
    ctx.rect(0, 0, 512, 512);
    ctx.clip();
    if (i < 5) postcard(ctx, i);
    else label(ctx, i - 5);
    ctx.restore();
  }
  function card(i, w, h) {
    const geo = new T.PlaneGeometry(w, h),
      uv = geo.attributes.uv;
    for (let j = 0; j < uv.count; j++)
      uv.setXY(j, ((i % 3) + 0.012 + uv.getX(j) * 0.976) / 3, (2 - Math.floor(i / 3) + 0.012 + uv.getY(j) * 0.976) / 3);
    return geo;
  }
  return { card, material: new T.MeshLambertMaterial({ map }) };
}
function lines(c, str, start, count) {
  let row = "";
  c.fillStyle = navy;
  for (const ch of str.slice(0, 900)) {
    if (ch === "\n" || c.measureText(row + ch).width > 440) {
      c.fillText(row, 36, start);
      row = "";
      start += 37;
      if (!--count) return;
    }
    if (ch !== "\n") row += ch;
  }
  c.fillText(row, 36, start);
}
function slip(c, card) {
  fill(c, paper, 0, 0, 512, 720);
  fill(c, red, 0, 0, 512, 85);
  text(c, paper, "bold 31px monospace", "ATELIER   /   WORK SLIP", 32, 56);
  c.font = "bold 30px sans-serif";
  lines(c, card.title, 142, 4);
  fill(c, navy, 36, 279, 440, 3);
  c.font = "24px sans-serif";
  lines(c, card.subtitle + "\n" + card.body, 323, 8);
  c.font = "bold 21px monospace";
  lines(c, card.ref, 658, 2);
}
// A completed slip stays the same document, even if the source list reorders
// while the page is feeding. Taking it uses the ordinary carry path.
export function printTray(kit, x, z) {
  const { ctx, map } = surface(512, 720);
  const sheet = new T.Mesh(new T.PlaneGeometry(0.235, 0.331), new T.MeshLambertMaterial({ map, side: T.DoubleSide }));
  kit.group.add(sheet);
  sheet.rotation.y = Math.PI;
  sheet.visible = false;
  let failed,
    pending,
    selected,
    feed = 0,
    stack = [];
  function label() {
    if (pending) return feed < 1 ? "Printing…" : "Take slip · " + pending.title.slice(0, 86);
    if (failed) return "Work slips unavailable";
    return selected ? "Print work slip · " + selected.title.slice(0, 86) : "No work slips";
  }
  function run() {
    if (pending) {
      if (feed < 1) return;
      kit.carry(pending);
      pending = null;
      sheet.visible = false;
      selected = next();
    } else if (selected) {
      pending = selected;
      slip(ctx, pending);
      map.needsUpdate = true;
      feed = 0;
      kit.sound("print");
    } else return label();
  }
  function next() {
    const index = stack.findIndex((card) => card.ref === selected?.ref);
    return stack[(index + 1) % Math.max(1, stack.length)];
  }
  function turn() {
    if (pending) {
      pending = undefined;
      sheet.visible = false;
      return "Slip recycled.";
    }
    selected = next();
    return label();
  }
  function folderLabel() {
    if (pending) return "Recycle printed slip";
    if (stack.length === 1) return "Only one slip in the folder";
    return stack.length ? "Select next · " + next().title.slice(0, 86) : label();
  }
  kit.action({
    id: "folders",
    kind: "print",
    x: x + 0.64,
    y: 1.002,
    z,
    w: 0.43,
    h: 0.18,
    d: 0.34,
    label: folderLabel,
    run: turn,
  });
  kit.action({ id: "printer", kind: "print", x, y: 1.32, z, w: 0.76, h: 0.91, d: 0.58, label, run });
  return ({ data, dt, reduced }) => {
    failed = data.errors?.work;
    const list = data.work;
    if (failed || !list) {
      stack = [];
      selected = undefined;
    } else if (stack !== list) {
      stack = list;
      selected = stack.find((c) => c.ref === selected?.ref) ?? stack[0];
    }
    if (!pending) return;
    feed = reduced ? 1 : Math.min(1, feed + dt * 1.15);
    sheet.visible = true;
    sheet.position.set(x, 1.19 + 0.32 * feed, z);
  };
}

export function surfaceGrain(weave) {
  const { ctx, map } = surface(512, 512);
  let seed = 317;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  fill(ctx, "#fcf9f4", 0, 0, 512, 512);
  if (weave) {
    for (let i = 0; i < 512; i += 4) {
      fill(ctx, "#3e354c36", i, 0, 1, 512);
      fill(ctx, "#6a434e31", 0, i, 512, 1);
    }
  }
  for (let i = 0; i < 8500; i++) {
    const w = weave ? 2 + rand() * 4 : 6 + rand() * 96;
    fill(ctx, rand() < 0.47 ? "#6842381b" : "#ffffff60", rand() * (512 + w) - w, rand() * 512, w, 1 + rand());
  }
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.setScalar(weave ? 1.8 : 1.12);
  return new T.MeshLambertMaterial({ map, vertexColors: true, color: new T.Color().setRGB(1.135, 1.136, 1.189) });
}
