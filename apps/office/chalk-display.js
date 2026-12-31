import * as T from "./graphics.js";
import { createChalkStore } from "./chalk-store.js";
import { frame } from "./chalk-space.js";
import { arc } from "./chalk-ink.js";

function card(ctx, v) {
  ctx.fillStyle = "#45311f24";
  ctx.fillRect(v.x + 3, v.y + 6, v.w, v.h);
  ctx.fillStyle = v.color;
  ctx.fillRect(v.x, v.y, v.w, v.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(v.x, v.y, v.w, v.h);
  ctx.clip();
  const text = [v.source?.title, v.text].filter(Boolean).join(" · ");
  ctx.fillStyle = "#193b37";
  ctx.font = "600 22px system-ui";
  let row = "",
    y = v.y + 34;
  for (const word of text.split(/\s+/)) {
    if (row && ctx.measureText(row + word).width > v.w - 24) {
      ctx.fillText(row, v.x + 14, y);
      row = "";
      y += 28;
    }
    if (y > v.y + 14 + v.h) break;
    row += word + " ";
  }
  ctx.fillText(row, v.x + 14, y);
  ctx.restore();
}
function ink(ctx, v) {
  ctx.beginPath();
  ctx.strokeStyle = v.color;
  ctx.globalAlpha = v.marker ? 0.32 : 1;
  ctx.lineWidth = v.marker ? 19 : 4;
  ctx.moveTo(v.x, v.y);
  ctx.lineTo(v.x + 0.1, v.y);
  for (const [x, y] of v.points) ctx.lineTo(v.x + x, v.y + y);
  ctx.stroke();
  ctx.globalAlpha = 1;
}
function content(ctx, items, area) {
  const byId = new Map(items.map((v) => [v.id, v]));
  const scale = Math.min(1.8, 1410 / area.w, 714 / area.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 94, 1500, 806);
  ctx.clip();
  ctx.translate(750, 497);
  ctx.scale(scale, scale);
  ctx.translate(-area.x - area.w / 2, -area.y - area.h / 2);
  ctx.lineCap = "round";
  for (const v of items) {
    if (v.type !== "link") continue;
    const { d, end, angle } = arc(byId.get(v.from), byId.get(v.to));
    ctx.strokeStyle = v.relation === "disputes" ? "#af4229" : "#246c62";
    ctx.lineWidth = 4;
    ctx.stroke(new Path2D(d));
    ctx.save();
    ctx.translate(...end);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.stroke(new Path2D("M-12 -7L0 0L-12 7"));
    ctx.restore();
  }
  for (const v of items) if (v.type === "card") card(ctx, v);
  for (const v of items) if (v.type === "stroke") ink(ctx, v);
  ctx.restore();
}
function paint(ctx, store) {
  ctx.fillStyle = "#f8f5ea";
  ctx.fillRect(0, 0, 1500, 900);
  ctx.fillStyle = "#becac2";
  for (let y = 120; y < 900; y += 36) for (let x = 16; x < 1500; x += 36) ctx.fillRect(x, y, 3, 3);
  ctx.fillStyle = "#153f39";
  ctx.fillRect(0, 0, 1500, 94);
  ctx.fillStyle = "#fffdf4";
  ctx.font = "bold 55px Georgia";
  ctx.fillText("Whiteboard", 34, 65);
  ctx.font = "600 34px system-ui";
  ctx.textAlign = "right";
  ctx.fillText("DRAW   /   CONNECT      [ K ]", 1460, 61);
  ctx.textAlign = "left";
  const items = store.base,
    b = frame(items);
  if (b) return content(ctx, items, b);
  ctx.save();
  ctx.translate(750, 420);
  ctx.rotate(-0.085);
  ctx.fillStyle = "#f9da78";
  ctx.fillRect(-140, -126, 280, 252);
  ctx.fillStyle = "#b0472f";
  ctx.font = "italic 210px Georgia";
  ctx.fillText("?", -51, 69);
  ctx.restore();
  ctx.font = "bold 64px Georgia";
  ctx.textAlign = "center";
  ctx.fillStyle = "#153f39";
  ctx.fillText(store.ready ? "Start with a question." : "Open the whiteboard", 750, 707);
  ctx.textAlign = "left";
}
// The reverse of the Atelier project board shares its existing frame and collision hull.
export function chalkDisplay(kit) {
  const x = -6.91,
    y = 1.55,
    z = -3.25,
    yaw = -Math.PI / 2;
  const canvas = document.createElement("canvas");
  canvas.width = 1500;
  canvas.height = 900;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const face = new T.Mesh(new T.PlaneGeometry(3, 1.8), new T.MeshBasicMaterial({ map }));
  face.position.set(x, y, z);
  face.rotation.y = yaw;
  kit.group.add(face);
  kit.action({
    id: "whiteboard",
    kind: "chalk",
    label: "Whiteboard",
    x,
    y,
    z,
    yaw,
    w: 3,
    h: 1.8,
    d: 0.028,
    frontOnly: true,
    point: { width: 3, height: 1.8, index: -1 },
  });
  // A read-only subscription, independent of any unpublished draft in the editor.
  const store = createChalkStore(redraw);
  function redraw() {
    paint(canvas.getContext("2d"), store);
    map.needsUpdate = true;
  }
  redraw();
  store.show();
}
