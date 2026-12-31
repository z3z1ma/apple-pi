import {
  bean,
  chrome,
  box,
  oval,
  paint,
  gradient,
  ink,
  jade,
  paper,
  shadow,
  walnut,
  spoon,
  linen,
} from "./coffee-art-paint.js";
import { counter, controls } from "./coffee-art-machine.js";
import { pastry } from "./coffee-pastry.js";

function steam(c, x, y, time) {
  c.save();
  c.translate(x, y);
  const mist = gradient(c, 0, -102, 0, 0, ["#fff4cf00", "#fffbe69a", "#fffbd649"]);
  for (let i = -1; i <= 1; i++) {
    const u = i * 38,
      a = Math.sin(2.8 * time + i) * 16;
    paint(c, `M${u} -3 C${u + a + 8} -34 ${u - a - 24} -51 ${u + a} -113 Q${u - a - 9} -69 ${u + a + 11} -38 Z`, mist);
  }
  c.restore();
}
function streams(c, state, level) {
  if (!state.flow || state.stage !== "brew") return;
  const t = state.reduced ? 0 : state.time;
  for (const x of [484, 519]) {
    const w = 3 + state.flow * 6;
    const u = x + Math.sin(t * 5 + x) * 2;
    oval(c, u, level, 14 + Math.sin(9 * t) * 4, 4, null, "#fff4b6a9", 1.5);
    oval(c, u, level, 9, 3, "#401210");
    paint(
      c,
      `M${x - w} 294Q${x - 2} 321 ${u - 4} ${level}L${u + 3} ${level}Q${x + 4} 311 ${x + w} 294Z`,
      gradient(c, x - 5, 0, x + 5, 0, ["#672416", "#ffbc55", "#a04312", "#642115", "#310d08"]),
    );
    for (let i = 0; i < 4; i++) {
      const a = (i * 0.23 + t * 2.2) % 1;
      oval(c, u + (i - 1.5) * 12 * a, level + 3 - 10 * Math.sin(a * Math.PI), 1.8, 2, "#ffc470");
    }
  }
}
function frontCup(c, state) {
  c.save();
  // Swap to a demitasse for straight espresso. The foot stays on the
  // tray, so its rim (and the landing point of both streams) must drop.
  const small = state.dairy === "black";
  const rim = small ? 385 : 373;
  c.translate(501, rim);
  if (small) c.scale(0.78, 0.85);
  const color = state.cup;
  const cream = gradient(c, -107, 78, 107, 112, ["#e1af77", paper, "#ffeaaf", "#976346"]);
  shadow(c, 12, 89, 144, 18, 0.95);
  oval(c, 0, 81, 117, 15, cream, ink);
  oval(c, 0, 76, 117, 13, paper, "#613829");
  oval(c, 0, 76, 102, 9, null, color, 3);
  shadow(c, 10, 77, 85, 12, 0.95);
  paint(c, "M70 6Q139 -17 118 30Q108 54 60 53", null, ink, 18);
  paint(c, "M70 6Q139 -17 118 30Q108 54 60 53", null, color, 14);
  paint(c, "M87 0Q125 -6 117 21", null, "#fff9d5bf", 4);
  box(c, -47, 61, 94, 17, 8, color, ink);
  box(c, -43, 69, 85, 4, 2, "#f0bb67");
  const bowl = "M-84 0Q-81 69 -27 71H27Q81 69 84 0Z";
  paint(c, bowl, color, ink, 3);
  paint(
    c,
    bowl,
    gradient(c, -84, 0, 85, 0, ["#39202991", "#fff5c581", "#fffdd420", "#26080d4a", "#2912217a", "#fff8ab4d"]),
  );
  paint(c, "M-80 14Q0 36 80 14M-76 24Q0 46 76 24", null, paper, 2);
  paint(c, "M-62 16 Q-58 36 -46 47L-39 49Q-53 32 -52 17Z", "#fffbd3af");
  oval(c, 0, 0, 84, 19, paper, ink, 2.4);
  oval(c, 0, 0, 76, 14, gradient(c, -80, -3, 64, 8, ["#bc8f63", "#d0ae7b", "#fce8bf", "#fffdec"]));
  if (state.coffee > 0) {
    const roast = { house: "#a64217", dark: "#5b2312", bright: "#c96024" }[state.roast];
    oval(
      c,
      0,
      5 - state.coffee * 4,
      71,
      9 + state.coffee * 3,
      gradient(c, -74, 0, 77, 0, ["#ec9a43", roast, "#481312", roast]),
      "#fbb667",
      2,
    );
    for (let i = 0; i < 39; i++) {
      const a = 2.4 * i,
        radius = 48 + (i % 21);
      oval(
        c,
        radius * Math.cos(a),
        2 + radius * 0.12 * Math.sin(a),
        1.6 - (i % 3) * 0.36,
        0.91,
        i % 2 ? "#ffd99d" : "#ae5224",
      );
    }
    paint(c, "M-56 6Q-35 11 -6 10", null, "#fff3ae", 2.8);
  }
  c.restore();
  if (state.coffee > 0) steam(c, 501, rim - 10, state.reduced ? 0 : state.time);
  streams(c, state, rim + 5 - state.coffee * 4);
}
function table(c) {
  walnut(c, 0);
  linen(c, 84, -121, 487, 913, 0.19);
  spoon(c, 695, 390, 1.1, 0.16);
  for (const [x, y, a] of [
    [609, 59, 2],
    [58, 424, 0.71],
    [587, 557, 0.3],
    [721, 239, -0.8],
    [702, 219, 0.25],
    [631, 76, 1.7],
  ])
    bean(c, x, y, 1.05, a);
  shadow(c, 392, 330, 374, 303, 0.89);
  oval(c, 369, 311, 283, 283, "#3f183085");
  oval(c, 360, 300, 284, 284, gradient(c, 195, 88, 424, 588, ["#fffeed", "#fff0cb", "#f7e1ad", "#d2a16c"]), ink, 4);
  oval(c, 360, 300, 275, 275, null, jade, 6);
  oval(c, 360, 300, 266, 266, null, "#c28b51", 3);
  oval(c, 360, 300, 249, 249, gradient(c, 140, 130, 450, 532, ["#c8966b", "#fff4d5", paper, "#fffaf0"]));
  shadow(c, 378, 330, 258, 253, 0.96);
}
function overheadCup(c, { cup }) {
  c.save();
  c.translate(360, 300);
  c.rotate(0.49);
  oval(c, 243, 10, 74, 50, null, "#4b271ba5", 37);
  oval(c, 243, 0, 71, 50, null, ink, 38);
  oval(c, 243, 0, 71, 50, null, cup, 33);
  oval(c, 243, -2, 73, 53, null, gradient(c, 240, -61, 240, 61, ["#fffbd895", "#fffbd834", "#45191274"]), 15);
  paint(c, "M246 -58Q289 -58 311 -26", null, "#fffbce", 5);
  c.restore();
  oval(c, 360, 300, 224, 224, cup, ink, 3);
  oval(c, 360, 300, 220, 220, null, gradient(c, 260, 78, 436, 529, ["#fffce5be", "#fffadd22", "#300b14a0"]), 7);
  oval(c, 360, 300, 213, 213, gradient(c, 143, 300, 568, 264, ["#dda263", "#fffcd8", "#fffdf4", "#ffde97", "#f7c589"]));
  oval(c, 360, 300, 204, 204, gradient(c, 188, 88, 531, 509, ["#82532e", "#572a19", "#fff3d3"]));
}
function refreshment(c, kind) {
  if (kind === "none") return;
  c.save();
  c.translate(688, 113);
  shadow(c, 9, 15, 122, 105, 0.9);
  oval(c, 0, 0, 96, 96, paper, ink, 3);
  oval(c, 0, 0, 89, 89, null, jade, 4);
  oval(c, 0, 0, 79, 79, "#ffe5b2");
  pastry(c, kind);
  c.restore();
}
function milk(c, { flow, point, reduced, time }) {
  if (!flow) return;
  const x = 360 + point.x * 198,
    y = 300 + point.y * 198,
    r = 6 + flow * 8;
  // Reach in from the corner, keeping both the pitcher and its landing
  // point on the canvas even when tracing the far edge of the cup.
  const dx = 734 - x,
    dy = 64 - y,
    d = Math.hypot(dx, dy);
  const spoutX = x + (115 * dx) / d,
    spoutY = y + (115 * dy) / d;
  const w = reduced ? 0 : Math.sin(14 * time) * 3;
  const stream = `M${spoutX} ${spoutY} Q${x + 17 + w} ${spoutY + 3} ${x} ${y}`;
  paint(c, stream, null, "#64301868", r + 3);
  paint(c, stream, null, paper, r);
  paint(c, stream, null, "#fffdea", r * 0.38);
  oval(c, x, y, r * 0.76, r * 0.76, "#fffbe8");
  c.save();
  c.translate(spoutX, spoutY);
  const scale = Math.min(0.74, (d - 115) / 314);
  c.rotate(Math.atan2(dy, dx) + Math.PI / 4);
  c.scale(scale, scale);
  pitcher(c);
  c.restore();
}
function pitcher(c) {
  const metal = gradient(c, 0, -154, 148, -28, chrome);
  const grip = "M97 -149Q184 -224 213 -197Q236 -153 137 -107";
  paint(c, grip, null, ink, 28);
  paint(c, grip, null, metal, 22);
  paint(c, grip, null, "#fff7db99", 5);
  const pot = "M-5 8 Q-8 -55 -5 -76 A80 80 0 1 1 67 -3Q38 -9 -5 8Z";
  paint(c, pot, metal, ink, 3);
  paint(
    c,
    "M-2 4 Q-3 -65 0 -76 A75 75 0 1 1 70 -8Q38 -14 -2 4Z",
    gradient(c, 10, -129, 146, -35, [ink, "#ad9679", paper, "#b2a690", ink]),
    paper,
    2,
  );
  paint(
    c,
    "M0 3 Q6 -47 8 -71 A67 61 0 1 1 65 -15 Q32 -17 0 3Z",
    gradient(c, 0, 0, 89, -104, [paper, "#fffdef", "#e4b780"]),
  );
  for (let i = 0; i < 46; i++) {
    const a = i * 2.4;
    oval(
      c,
      75 + (54 + (i % 10)) * Math.cos(a),
      -75 + (52 + (i % 6)) * Math.sin(a),
      1 + (i % 3),
      1 + (i % 3),
      "#fffdeb",
      "#dfbb89a1",
      0.8,
    );
  }
  paint(c, "M30 -82Q49 -114 79 -114 M84 -114L96 -112", null, "#fffce688", 4);
}
function cupSurface(c, state) {
  c.save();
  c.beginPath();
  c.arc(360, 300, 198, 0, Math.PI * 2);
  c.clip();
  c.drawImage(state.surface, 162, 102, 396, 396);
  const edge = c.createRadialGradient(360, 300, 168, 360, 300, 199);
  edge.addColorStop(0, "#833e1000");
  edge.addColorStop(1, "#5c270b60");
  oval(c, 360, 300, 198, 198, edge);
  paint(c, "M184 247 Q204 176 269 143 M176 274L179 262 M406 477 Q482 456 512 394", null, "#fff4c583", 5);
  c.restore();
  if (state.stage === "milk") milk(c, state);
}
export function coffeeArt(canvas) {
  const backing = document.createElement("canvas");
  canvas.width = backing.width = 1600;
  canvas.height = backing.height = 1200;
  const c = canvas.getContext("2d"),
    base = backing.getContext("2d");
  for (const ctx of [c, base]) {
    ctx.scale(2, 2);
    ctx.lineCap = ctx.lineJoin = "round";
  }
  let view;
  return (state) => {
    const top = state.stage === "milk" || state.stage === "served";
    const scene = top ? `cup:${state.cup}:${state.pastry}` : `mill:${state.roast}:${state.pastry}`;
    if (view !== scene) {
      view = scene;
      if (top) {
        table(base);
        overheadCup(base, state);
        refreshment(base, state.pastry);
      } else {
        counter(base, state.roast);
        base.save();
        base.translate(151, 551);
        base.scale(0.31, 0.31);
        if (state.pastry !== "none") pastry(base, state.pastry);
        else bean(base, 0, 0, 3, -0.6);
        base.restore();
      }
    }
    c.drawImage(backing, 0, 0, 800, 600);
    if (top) {
      cupSurface(c, state);
    } else {
      controls(c, state);
      frontCup(c, state);
    }
  };
}
