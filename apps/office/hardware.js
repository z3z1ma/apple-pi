import * as T from "./graphics.js";
import { batch } from "./batch.js";
import { peripherals } from "./hardware-input.js";

// Dimensions here are millimetres. The active panel lives one millimetre
// forward of the cover glass; nothing reflective overlays the live picture.
const silver = 0xf8fcff,
  bevel = 0xf7faff,
  pewter = 0xb7c2d1,
  gap = 0x212630,
  graphite = 0x11141a;
const quarter = Math.PI / 2;

function outline(w, h, r, bottom = r) {
  const x = w / 2,
    y = h / 2;
  const s = new T.Shape();
  s.moveTo(-x + bottom, -y);
  s.lineTo(x - bottom, -y);
  s.quadraticCurveTo(x, -y, x, -y + bottom);
  s.lineTo(x, y - r);
  s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y);
  s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + bottom);
  s.quadraticCurveTo(-x, -y, -x + bottom, -y);
  return s;
}
function mill(s, depth, b = 1, detail = 2) {
  return new T.ExtrudeGeometry(s, {
    curveSegments: detail * 2,
    depth: depth - 2 * b,
    bevelEnabled: b > 0,
    bevelSegments: detail,
    bevelSize: b,
    bevelThickness: b,
  }).translate(0, 0, b - depth / 2);
}

// A dark enamel inlay, cut from one stroke with an upturned foot.
function mark(g, { mesh }, y, z, size) {
  const s = new T.Shape();
  s.moveTo(-16, 6);
  s.quadraticCurveTo(-14, 12, -9, 12);
  s.lineTo(16, 12);
  s.quadraticCurveTo(15, 7, 10, 7);
  s.lineTo(7, 7);
  s.lineTo(7, -4);
  s.quadraticCurveTo(7, -10, 14, -6);
  s.quadraticCurveTo(14, -13, 7, -13);
  s.quadraticCurveTo(1, -13, 1, -6);
  s.lineTo(1, 7);
  s.lineTo(-4, 7);
  s.quadraticCurveTo(-4, -8, -9, -13);
  s.lineTo(-15, -13);
  s.quadraticCurveTo(-10, -6, -10, 7);
  s.quadraticCurveTo(-12, 7, -16, 6);
  const m = mesh(g, graphite, mill(s, 1, 0.2), 0, y, z);
  m.scale.set(size, size, 1);
  if (z < -300) m.rotation.y = Math.PI;
}
function cover(g, { mesh, rod, box }) {
  const glass = mesh(g, graphite, mill(outline(829, 486, 21, 1), 5, 1), 0, 1189, -233.5);
  // A reflected bank of clerestory windows moves across the black mask
  // with the viewer. Model the bright strips in reflected direction space.
  glass.material = new T.ShaderMaterial({
    vertexShader: `varying vec3 eye,n;
 void main(){vec4 p=modelViewMatrix*vec4(position,1.);eye=-p.xyz;n=normalMatrix*normal;
 gl_Position=projectionMatrix*p;}`,
    fragmentShader: `varying vec3 eye,n;
 void main(){
 vec3 v=normalize(eye),dir=normalize(n);
 vec3 r=(vec4(reflect(-v,dir),0.)*viewMatrix).xyz;
 float grazing=pow(1.-max(0.,dot(v,dir)),3.);
 float sky=smoothstep(-.16,.65,r.y);
 float mullion=smoothstep(.02,.055,abs(fract(3.*(r.x+r.z))-.5));
 float window=mullion*smoothstep(.1,.135,r.y)*(1.-smoothstep(.46,.48,r.y));
 vec3 ink=mix(vec3(.004,.004,.008),vec3(.022,.033,.05),sky);
 gl_FragColor=vec4(ink+vec3(.65,.83,1.)*(.056*window+.18*grazing),1.);
 #include <colorspace_fragment>
 }`,
  });
  box(g, gap, 0, 1190, -230.6, 786, 444.75, 0.45);
  for (const [z, r, c] of [
    [-230.8, 5.2, 0x404555],
    [-230.3, 4.2, 0x06090e],
    [-229.8, 2.8, 0x2a455c],
    [-229.3, 1.7, graphite],
  ])
    rod(g, c, [0, 1421, z - 0.35], [0, 1421, z + 0.35], r);
  rod(g, 0xaec5da, [-1, 1422, -229.4], [-1, 1422, -228.8], 0.75);
  rod(g, 0x566467, [13, 1421, -231], [13, 1421, -230.3], 1.2);
}
function shell(g, t) {
  const { mesh, box, rod } = t;
  // Rolled back, perimeter reveal, precision chamfer and a deep metal chin.
  mesh(g, pewter, mill(outline(770, 498, 38), 58, 19), 0, 1154, -291);
  mesh(g, silver, mill(outline(810, 540, 19), 43, 9), 0, 1154, -263);
  mesh(g, gap, mill(outline(827, 557, 23), 3, 0.5), 0, 1154, -243);
  mesh(g, silver, mill(outline(829, 559, 21), 10, 2), 0, 1154, -238);
  box(g, bevel, 0, 945, -232.7, 828, 1, 0.9);
  mark(g, t, 909, -232.6, 1.15);
  cover(g, t);
  // Right edge slot-loading optical drive and card reader.
  for (const [y, h] of [
    [1212, 153],
    [1083, 32],
  ]) {
    box(g, pewter, 414.2, y, -261, 1, h + 3, 7);
    box(g, graphite, 414.8, y, -261, 1, h, 4);
  }
  for (const side of [-1, 1]) for (let i = 0; i < 23; i++) box(g, gap, side * (160 + i * 8), 875, -263, 4, 1, 16);
  rod(g, gap, [356, 900, -233.2], [356, 900, -232.4], 2.5);
  rod(g, bevel, [356, 900, -232.5], [356, 900, -232], 1.55);
}
function connectors(g, t) {
  const { box, rod } = t;
  mark(g, t, 1261, -320.3, 2.85);
  box(g, gap, 0, 1388, -320, 635, 7, 2);
  for (let i = 0; i < 39; i++) box(g, pewter, (i - 19) * 16, 1388, -321, 1.6, 7, 1);
  for (const x of [283, 310]) {
    rod(g, bevel, [x, 942, -319], [x, 942, -321], 6);
    rod(g, graphite, [x, 942, -320], [x, 942, -322], 4);
  }
  // Ethernet, FireWire, video out and four USB-A with their inset tongues.
  for (const [x, w, h] of [
    [129, 19, 16],
    [158, 14, 10],
    [181, 13, 8],
    [203, 8, 16],
    [223, 8, 16],
    [243, 8, 16],
    [263, 8, 16],
  ]) {
    box(g, pewter, x, 942, -320, w + 4, h + 4, 1);
    box(g, graphite, x, 942, -321, w, h, 1.4);
    box(g, x === 129 ? 0xd8a052 : silver, x + w * 0.25, 942, -322, 2, h - 3, 1);
  }
  rod(g, gap, [-341, 937, -319], [-341, 937, -321], 12);
  rod(g, silver, [-341, 937, -320], [-341, 937, -322], 10.5);
}
function stand(g, t) {
  const { mesh, rod, box } = t;
  // Fold a broad foot into the tapered neck. The bend is a circular
  // section tangent to both sheet faces, not a post resting on a plate.
  const bend = new T.Shape();
  bend.moveTo(-284, 0);
  bend.lineTo(0, 0);
  bend.absarc(0, 40, 40, -quarter, 0, false);
  bend.lineTo(31, 40);
  bend.absarc(0, 40, 31, 0, -quarter, true);
  bend.lineTo(-284, 9);
  mesh(g, silver, mill(bend, 200, 1), 0, 744, -337).rotation.y = quarter;
  box(g, pewter, 0, 742, -200, 196, 4, 282, 2);
  const neck = new T.Shape(
    [
      [-99, 0],
      [99, 0],
      [65, 350],
      [-65, 350],
    ].map(([x, y]) => new T.Vector2(x, y)),
  );
  const hole = new T.Path();
  hole.absarc(0, 74, 31, 0, Math.PI * 2);
  neck.holes.push(hole);
  const plate = mill(neck, 9, 1, 5);
  // Lean the upper edge toward the hinge without opening a seam at the foot.
  plate.applyMatrix4(new T.Matrix4().makeShear(0, 0, 0, 0.08, 0, 0));
  mesh(g, silver, plate, 0, 784, -372.5);
  box(g, pewter, 0, 1121, -332, 129, 52, 32, 8);
  rod(g, silver, [-69, 1122, -345], [69, 1122, -345], 19);
  for (const side of [-1, 1]) rod(g, gap, [side * 66, 1122, -345], [side * 70, 1122, -345], 12);
}
function lead(g, { mesh, drum, rod }) {
  drum(g, gap, -233, 741, -357, 30, 3);
  drum(g, pewter, -233, 743, -357, 26, 2);
  drum(g, graphite, -223, 744, -357, 12, 2);
  rod(g, gap, [0, 935, -316], [0, 935, -323], 20);
  rod(g, bevel, [0, 935, -322], [0, 935, -342], 15);
  const path = new T.CatmullRomCurve3(
    [
      [0, 935, -342],
      [0, 874, -327],
      [0, 858, -366],
      [-17, 847, -403],
      [-88, 825, -404],
      [-200, 757, -379],
      [-223, 741, -357],
    ].map((p) => new T.Vector3(...p)),
  );
  mesh(g, 0xf1eee6, new T.TubeGeometry(path, 40, 5, 8), 0, 0, 0);
}

// Project a single sheet of rolled stock across the casting. Subtle grain
// along the rolling direction, broad bands of cool reflected light across it.
function brushed(m) {
  const { position, uv, color } = m.geometry.attributes;
  const tint = new T.Color();
  const metal = new Set([silver, pewter, 0xd5d9de]);
  for (let i = 0; i < position.count; i++) {
    const coated = metal.has(tint.fromBufferAttribute(color, i).getHex());
    if (coated) uv.setXY(i, 0.5 + position.getX(i) / 870, (position.getY(i) - 730 + 0.3 * position.getZ(i)) / 770);
    else uv.setXY(i, 0, 0);
  }
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 1024;
  const p = c.getContext("2d");
  const sky = p.createLinearGradient(0, 260, 512, 370);
  for (const [offset, tint] of [
    [0, "#dfebff"],
    [0.18, "#ffffff"],
    [0.42, "#c4cddd"],
    [0.7, "#eef4ff"],
    [0.83, "#ffffff"],
    [1, "#c8d0d8"],
  ])
    sky.addColorStop(offset, tint);
  p.fillStyle = sky;
  p.fillRect(0, 0, 512, 1024);
  p.fillStyle = "#384a63";
  for (let i = 0; i < 1024; i++) {
    p.globalAlpha = 0.035 * (1 + Math.sin(i * i));
    p.fillRect(0, i, 512, 1);
  }
  p.globalAlpha = 1;
  p.fillStyle = "#fff";
  p.fillRect(0, 1000, 24, 24);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  m.material = new T.MeshPhongMaterial({ map, vertexColors: true, specular: 0x525760, shininess: 43 });
}
// Small contact patches below the three feet. These are too fine for the
// campus-wide shadow map to resolve even when the sun is overhead.
function contacts(g) {
  const material = new T.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    color: 0x291d2c,
  });
  for (const [x, y, z, w, d, r] of [
    [0, 740.6, -206, 201, 318, 8],
    [0, 743.9, 273, 394, 174, 10],
    [301, 743.9, 265, 74, 116, 36],
  ]) {
    const geo = new T.PlaneGeometry(w + 54, d + 54, 16, 14),
      pos = geo.attributes.position,
      colors = [];
    for (let i = 0; i < pos.count; i++) {
      const dx = Math.abs(pos.getX(i)) - w / 2 + r,
        dz = Math.abs(pos.getY(i)) - d / 2 + r;
      const distance = Math.hypot(Math.max(0, dx), Math.max(0, dz)) - r;
      colors.push(1, 1, 1, 0.43 * Math.exp(-Math.max(0, distance) * 0.14));
    }
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 4));
    const patch = new T.Mesh(geo, material);
    patch.rotation.x = -quarter;
    patch.position.set(x, y, z);
    g.add(patch);
  }
}

// All seats use the same tooling. Mill and batch it once rather than
// rebuilding dozens of bevels and drawing every key legend per agent.
let model;
export function hardware(t) {
  if (!model) {
    const g = new T.Group();
    shell(g, t);
    connectors(g, t);
    stand(g, t);
    lead(g, t);
    peripherals(g, t, outline, mill);
    contacts(g);
    batch(g);
    for (const m of g.children) if (m.isMesh && m.material.isMeshLambertMaterial && m.material.vertexColors) brushed(m);
    g.traverse((m) => {
      if (m.isMesh) m.userData.shared = true;
    });
    model = g;
    model.scale.setScalar(0.001);
  }
  return model.clone();
}
