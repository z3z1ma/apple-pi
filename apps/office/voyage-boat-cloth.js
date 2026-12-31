import { paint } from "./garden-art.js";
import * as T from "./graphics.js";

const ink = "#12334a",
  white = "#fff6d8";
function bird(c, x, y, k, angle) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(k, k);
  c.fillStyle = ink;
  c.fill(new Path2D("M-212 -37 Q-52 -49 -5 16 Q32 -46 194 -104 Q53 -21 23 46 L-1 64 Q-80 -4 -212 -37"));
  c.restore();
}
function disc(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
}
function swell(c, y, color) {
  c.beginPath();
  c.moveTo(0, y);
  c.bezierCurveTo(445, y + 172, 654, y - 109, 1024, y - 272);
  c.lineTo(1024, 2048);
  c.lineTo(0, 2048);
  c.fillStyle = color;
  c.fill();
}
function sunset(c) {
  c.fillStyle = white;
  c.fillRect(0, 0, 1024, 2048);
  // A bank of vermilion and saffron with a cut-paper petrel over the disc.
  const sun = c.createLinearGradient(0, 796, 0, 1232);
  sun.addColorStop(0, "#ffb728");
  sun.addColorStop(1, "#e54420");
  disc(c, 319, 1010, 198, sun);
  for (let j = 0; j < 6; j++) {
    c.fillStyle = white;
    c.fillRect(81, 1084 + 23 * j, 443, 3 + 2 * j);
  }
  bird(c, 309, 953, 1.23, -0.075);
  bird(c, 193, 747, 0.45, 0.26);
  bird(c, 327, 630, 0.28, -0.28);
  for (const [y, color] of [
    [1406, "#ffa42a"],
    [1460, white],
    [1481, "#ef4623"],
    [1697, "#bd332a"],
    [1740, white],
    [1768, "#167083"],
    [1817, white],
    [1843, ink],
  ])
    swell(c, y, color);
  c.fillStyle = "#df4122";
  c.fillRect(0, 0, 1024, 286);
  c.fillRect(0, 314, 1024, 36);
}
function jib(c) {
  const sea = c.createLinearGradient(0, 0, 0, 1950);
  sea.addColorStop(0, "#072748");
  sea.addColorStop(0.62, "#006d84");
  sea.addColorStop(1, "#1eb4a5");
  c.fillStyle = sea;
  c.fillRect(0, 0, 1024, 2048);
  c.fillStyle = white;
  for (const y of [328, 397, 466]) c.fillRect(0, y, 1024, 33);
  for (const [y, color] of [
    [1577, white],
    [1615, "#fba934"],
    [1723, white],
    [1882, "#df472a"],
  ])
    swell(c, y, color);
  c.translate(644, 1097);
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 103 : 179;
    c.fillStyle = i % 2 ? white : "#ffcb53";
    c.fill(new Path2D(`M-29 -16 L0 -${r} L29 -16 L0 0Z`));
    c.fillStyle = "#ffeacb";
    c.fill(new Path2D(`M0 0 L0 -${r} L29 -16Z`));
    c.rotate(Math.PI / 4);
  }
  disc(c, 0, 0, 31, ink);
  disc(c, 0, 0, 19, "#ffc447");
}
function fabric(c, fore) {
  c.save();
  if (fore) jib(c);
  else sunset(c);
  c.restore();
  for (let y = 0; y < 2048; y += 168) {
    c.fillStyle = "#472d2642";
    c.fillRect(0, y, 1024, 5);
    c.fillStyle = "#fff8df85";
    c.fillRect(0, y + 5, 1024, 3);
    // Staggered double stitching picks up the light at close range.
    for (let x = 0; x < 1024; x += 12) c.fillRect(x, y - 5, 7, 2);
  }
  c.strokeStyle = "#66453945";
  c.lineWidth = 5;
  for (let x = -1600; x <= 2600; x += 315) {
    c.beginPath();
    c.moveTo(1000, 2048);
    c.lineTo(x, 0);
    c.stroke();
  }
  for (let x = 0; x < 1024; x += 4) {
    c.fillStyle = "#69361a0c";
    c.fillRect(x, 0, 1, 2048);
  }
}
// In the flat sailmaker's pattern U runs aft from the luff and V up
// from the foot. The UVs retain their proportions in the narrowing head.
function cloth(parent, fore) {
  const map = paint(768, 1536, (c) => {
    c.scale(0.75, 0.75);
    fabric(c, fore);
  });
  map.wrapS = map.wrapT = T.ClampToEdgeWrapping;
  const geo = new T.PlaneGeometry(1, 1, 18, 32),
    { position, uv } = geo.attributes;
  const m = new T.Mesh(
    geo,
    new T.MeshLambertMaterial({
      map,
      emissiveMap: map,
      emissive: 0xb0bed3,
      emissiveIntensity: 0.22,
      side: T.DoubleSide,
    }),
  );
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  const cut = [];
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i),
      span = 1 - v + (fore ? 0 : 0.23) * v * (1 - v) + 0.027 * v;
    uv.setXY(i, (fore ? 0.844 * v : 0) + u * span, v);
    cut.push({ u, v, span, camber: Math.sin(Math.PI * u) * (1.22 - 0.53 * u) * span });
  }
  // Moving seams can exceed the initial (close-hauled) bounds on a run.
  geo.boundingSphere = new T.Sphere(new T.Vector3(0, 5, 0), 5.6);
  return { geo, position, cut };
}
function draft(p, time, load) {
  // Pressure rounds out the belly. A slack leech flaps instead of standing full.
  const phase = 11 * p.u - 7.9 * time + 4 * p.v;
  const ripple = 0.012 * Math.sin(phase) + (0.017 + 0.127 * (1 - load)) * Math.sin(phase * 1.66) * p.u * p.u;
  return ripple * p.span * p.u + p.camber * (0.145 + 0.39 * load);
}
function mainSail(boom) {
  const { geo, position, cut } = cloth(boom, false);
  return (boat, time) => {
    const side = Math.tanh(boat.sail * 8);
    for (let i = 0; i < cut.length; i++) {
      const p = cut[i],
        { u, v, span } = p;
      const full = draft(p, time, boat.power) * side;
      const twist = 0.14 * side * v * boat.power;
      const reach = u * span * 3.1;
      position.setXYZ(i, full * (0.52 + 0.48 * v) + reach * twist, 2.594 + 6.4 * v + 0.107 * u * span, 0.089 + reach);
    }
    position.needsUpdate = true;
    geo.computeVertexNormals();
  };
}
function headsail(root) {
  const { geo, position, cut } = cloth(root, true);
  const clew = new T.Vector3();
  return (boat, time) => {
    // Rotate around the sloping forestay, not the mast, so the tack and
    // head remain shackled in place as the sheet is paid out.
    const a = boat.sail * 0.61,
      s = Math.sin(a),
      c = Math.cos(a),
      side = Math.tanh(boat.sail * 8);
    for (let i = 0; i < cut.length; i++) {
      const p = cut[i],
        { u, v, span } = p;
      const full = draft(p, time, boat.power) * side;
      const reach = span * u * 1.89,
        across = reach * c - full * s,
        along = span * u * 1.43;
      position.setXYZ(
        i,
        reach * s + full * c,
        1.205 + 7.03 * v + 0.933 * along - 0.36 * across,
        -3.357 + 2.697 * v + 0.36 * along + 0.933 * across,
      );
    }
    position.needsUpdate = true;
    geo.computeVertexNormals();
    return clew.fromBufferAttribute(position, position.count - 1);
  };
}
function burgee(root) {
  const map = paint(256, 96, (c) => {
    c.fillStyle = "#ff4426";
    c.fillRect(0, 0, 256, 96);
    c.fillStyle = white;
    c.fillRect(21, 0, 18, 96);
    disc(c, 84, 48, 19, "#ffdf76");
  });
  const geo = new T.PlaneGeometry(1, 1, 16, 2),
    { position, uv } = geo.attributes;
  const flag = new T.Mesh(geo, new T.MeshBasicMaterial({ map, side: T.DoubleSide }));
  flag.position.set(0, 9.34, -0.62);
  root.add(flag);
  geo.boundingSphere = new T.Sphere(new T.Vector3(), 1.6);
  return (boat, time) => {
    const angle = boat.wind - boat.yaw;
    // The pennant feels apparent wind, including the boat's own speed.
    flag.rotation.y = Math.atan2(boat.windSpeed * Math.sin(angle), boat.windSpeed * Math.cos(angle) + boat.speed);
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i),
        v = uv.getY(i) - 0.5,
        f = u * 12 - time * 8;
      position.setXYZ(
        i,
        0.115 * u * Math.sin(f),
        0.38 * v * (1 - u * 0.68) + u * (0.054 * Math.cos(f) - 0.083),
        1.26 * u + 0.036,
      );
    }
    position.needsUpdate = true;
  };
}
export function canvas(root, boom) {
  const main = mainSail(boom),
    jib = headsail(root),
    flag = burgee(root);
  return (boat, time) => {
    main(boat, time);
    flag(boat, time);
    return jib(boat, time);
  };
}
