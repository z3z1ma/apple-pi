import * as T from "./graphics.js";
import { canvas } from "./library-craft.js";
import { jacket, palette } from "./bindery-press-art.js";
import { batch } from "./batch.js";

// Drag a comb through six floating inks. The same marbled sheet can be
// followed from the flat stock on the bench to the boards under the press.
function marble(c) {
  c.beginPath();
  c.rect(0, 0, 768, 408);
  c.clip();
  const colors = ["#933624", "#f5be66", "#ffefb3", "#388c81", "#183f45", "#c75939"];
  for (let k = -7; k < 61; k++) {
    c.beginPath();
    c.moveTo(0, 408);
    for (let x = 0; x <= 768; x += 2) {
      const a = x * 0.071 + k * 0.086;
      c.lineTo(x, 8 * k + Math.sin(a) * 26 + Math.sin(2 * a + k * 0.11) * 11 + Math.sin(x * 0.018 - k * 0.155) * 18);
    }
    c.lineTo(768, 408);
    c.fillStyle = colors[(k + 12) % 6];
    c.fill();
  }
}
function die(c) {
  c.fillStyle = "#093c38";
  c.fillRect(0, 0, 1440, 256);
  c.strokeStyle = "#eabe76";
  c.lineWidth = 6;
  c.strokeRect(12, 12, 1416, 232);
  c.font = "bold 163px Georgia,serif";
  c.textAlign = "center";
  c.fillStyle = "#fff2d5";
  c.fillText("The Bindery", 720, 178, 996);
  for (const side of [-1, 1]) {
    c.save();
    c.translate(123 + (1194 * (side + 1)) / 2, 128);
    c.rotate(0.46 * side);
    c.strokeStyle = "#efbc6d";
    c.lineWidth = 8;
    c.beginPath();
    c.moveTo(0, 79);
    c.lineTo(0, -39);
    c.stroke();
    c.fillStyle = "#eabe76";
    c.beginPath();
    c.roundRect(-16, -85, 32, 84, 15);
    c.fill();
    c.stroke(new Path2D("M-46 13C18 -52 112 18 1 38Q-83 54 -26 85"));
    c.restore();
  }
}
export function proofs(f) {
  const { ctx: c, material } = canvas(1440, 1648),
    layer = f.place(new T.Group(), 0, 0, 0);
  // Print the very same cloth and lighthouse die as the binding room.
  jacket(c, palette({ cover: "pine" }), ["Light on", "the Water"], 79, 4);
  c.save();
  c.translate(720, 0);
  jacket(c, palette({ cover: "clay" }), ["Woodland", "Walks"], 83, 3);
  c.restore();
  c.save();
  c.translate(0, 969);
  die(c);
  c.restore();
  c.save();
  c.translate(0, 1232);
  marble(c);
  c.restore();
  const cuts = {
    sign: [0, 969, 1440, 256],
    pine: [0, 0, 720, 960],
    clay: [720, 0, 720, 960],
    paper: [0, 1232, 768, 408],
  };
  function paste(frame, kind, x, y, z, w, h, rx = 0) {
    const [u, v, width, height] = cuts[kind];
    const geo = new T.PlaneGeometry(w, h),
      uv = geo.attributes.uv;
    for (let j = 0; j < 4; j++)
      uv.setXY(j, (u + 3 + uv.getX(j) * (width - 6)) / 1440, 1 - (v + 3 + (1 - uv.getY(j)) * (height - 6)) / 1648);
    const sheet = frame.place(new T.Mesh(geo, material), x, y, z, rx);
    layer.attach(sheet);
  }
  return { paste, finish: () => batch(layer) };
}
